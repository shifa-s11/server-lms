import { redis } from "../config/redis";
import { createAiRateLimiter } from "../middleware/aiRateLimit";

async function runHit(limiter: any, userId: string) {
  return new Promise<{ err?: any; headers: Record<string, string> }>((resolve) => {
    const headers: Record<string, string> = {};
    const req: any = { user: { _id: userId }, ip: "127.0.0.1" };
    const res: any = {
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
    };
    limiter(req, res, (err?: any) => resolve({ err, headers }));
  });
}

async function main() {
  const testUserId = "test-ratelimit-user";
  const key = `ai_ratelimit:user:${testUserId}`;

  // Clean up before starting
  await redis.del(key);

  const limiter = createAiRateLimiter({ windowSeconds: 60, maxRequests: 3 });

  console.log("=== RATE LIMITER TEST (maxRequests = 3) ===");
  for (let i = 1; i <= 4; i++) {
    const { err, headers } = await runHit(limiter, testUserId);
    if (err) {
      console.log(`Request ${i}: BLOCKED -> ${err.statusCode} ${err.message}`);
    } else {
      console.log(
        `Request ${i}: ALLOWED -> Remaining: ${headers["X-RateLimit-Remaining"]}/${headers["X-RateLimit-Limit"]}`
      );
    }
  }

  await redis.del(key);
  await redis.quit();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("Rate limit test failed:", err);
  try {
    await redis.quit();
  } catch {}
  process.exit(1);
});
