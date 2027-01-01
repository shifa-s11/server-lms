import { NextFunction, Request, Response } from "express";
import { redis } from "../config/redis";
import ErrorHandler from "../utils/ErrorHandler";

interface RateLimitOptions {
  windowSeconds?: number;
  maxRequests?: number;
}

interface TieredLimits {
  burstMax: number;
  burstWindowSec: number;
  hourlyMax: number;
  hourlyWindowSec: number;
}

const PUBLIC_LIMITS: TieredLimits = {
  burstMax: 10,
  burstWindowSec: 60,
  hourlyMax: 20,
  hourlyWindowSec: 3600,
};

const COURSE_LIMITS: TieredLimits = {
  burstMax: 10,
  burstWindowSec: 60,
  hourlyMax: 80,
  hourlyWindowSec: 3600,
};

/**
 * Atomically increments a Redis fixed-window counter and sets TTL on first hit.
 */
async function checkWindow(
  key: string,
  windowSeconds: number,
  maxRequests: number
): Promise<{ allowed: boolean; remaining: number }> {
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, windowSeconds);
  }
  return {
    allowed: count <= maxRequests,
    remaining: Math.max(0, maxRequests - count),
  };
}

/**
 * Single-window rate limiter factory (useful for custom routes or tests).
 */
export const createAiRateLimiter = ({
  windowSeconds = 60,
  maxRequests = 10,
}: RateLimitOptions = {}) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identifier = req.user?._id
        ? `user:${req.user._id}`
        : `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;

      const { allowed, remaining } = await checkWindow(
        `ai_ratelimit:${identifier}`,
        windowSeconds,
        maxRequests
      );

      res.setHeader("X-RateLimit-Limit", String(maxRequests));
      res.setHeader("X-RateLimit-Remaining", String(remaining));

      if (!allowed) {
        return next(
          new ErrorHandler(
            `Too many AI requests. Please wait ${windowSeconds} seconds and try again.`,
            429
          )
        );
      }

      return next();
    } catch (err) {
      console.error("AI rate limiter error:", err);
      return next();
    }
  };
};

/**
 * Two-layer production rate limiter for AI endpoints:
 * 1. Short burst limit: 10 req / 60s
 * 2. Hourly quota: 20 req / hour (public IP) or 80 req / hour (enrolled user)
 */
export const aiRateLimiter = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const isCourseMode = req.body?.mode === "course";
    const limits = isCourseMode ? COURSE_LIMITS : PUBLIC_LIMITS;

    const identifier = req.user?._id
      ? `user:${req.user._id}`
      : `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;

    const burst = await checkWindow(
      `ai_rl:burst:${identifier}`,
      limits.burstWindowSec,
      limits.burstMax
    );
    if (!burst.allowed) {
      res.setHeader("X-RateLimit-Limit", String(limits.burstMax));
      res.setHeader("X-RateLimit-Remaining", "0");
      return next(
        new ErrorHandler(
          "You're sending messages too fast. Please wait a minute and try again.",
          429
        )
      );
    }

    const hourly = await checkWindow(
      `ai_rl:hour:${identifier}`,
      limits.hourlyWindowSec,
      limits.hourlyMax
    );
    res.setHeader("X-RateLimit-Limit", String(limits.hourlyMax));
    res.setHeader("X-RateLimit-Remaining", String(hourly.remaining));

    if (!hourly.allowed) {
      return next(
        new ErrorHandler(
          `Hourly AI limit (${limits.hourlyMax}/hour) reached. Please try again later.`,
          429
        )
      );
    }

    return next();
  } catch (err) {
    // Fail open so a transient Redis error doesn't block chat
    console.error("AI rate limiter error:", err);
    return next();
  }
};
