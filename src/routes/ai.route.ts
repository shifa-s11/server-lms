import express, { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { CatchAsyncError } from "../middleware/catchAsyncError";
import {
  requireCourseAccess,
  requireEnrolledCourseParam,
} from "../middleware/aiAuth";
import { aiRateLimiter } from "../middleware/aiRateLimit";
import ErrorHandler from "../utils/ErrorHandler";
import ChatSessionModel, {
  MAX_MESSAGES_PER_THREAD,
} from "../models/chatSession.model";
import { redis } from "../config/redis";
import { searchKnowledge, type SearchMode } from "../services/ai/retriever";
import {
  askKnowledgeBase,
  streamKnowledgeBase,
} from "../services/ai/ragChain";
import {
  buildMemoryKey,
  seedChatHistoryIfEmpty,
} from "../services/ai/memory";

const aiRouter = express.Router();

/**
 * Shared validation + ChatSession/Redis setup for both /ai/chat and /ai/chat/stream.
 */
async function prepareChatContext(req: Request) {
  const { question, mode = "public", courseId, sessionId } = req.body;

  if (!question || typeof question !== "string" || !question.trim()) {
    throw new ErrorHandler("Question is required", 400);
  }

  const cleanQuestion = question.trim();
  if (cleanQuestion.length > 1000) {
    throw new ErrorHandler("Question is too long (max 1000 characters)", 400);
  }

  if (mode !== "public" && mode !== "course") {
    throw new ErrorHandler("mode must be 'public' or 'course'", 400);
  }

  if (mode === "course" && !courseId) {
    throw new ErrorHandler("courseId is required for mode 'course'", 400);
  }

  // In public mode, key memory by the random client sessionId (not req.ip),
  // because cloud proxies/load balancers can change req.ip between requests.
  // In enrolled course mode, always scope strictly to the authenticated userId.
  const ownerId =
    mode === "course" && req.user?._id
      ? `user:${req.user._id}`
      : "public_visitor";

  let activeSession: InstanceType<typeof ChatSessionModel> | null = null;
  let effectiveSessionId =
    typeof sessionId === "string" && sessionId.trim()
      ? sessionId.trim().slice(0, 64)
      : undefined;

  if (mode === "course" && req.user?._id) {
    if (effectiveSessionId && mongoose.isValidObjectId(effectiveSessionId)) {
      activeSession = await ChatSessionModel.findOne({
        _id: effectiveSessionId,
        userId: req.user._id,
        courseId,
      });
      if (!activeSession) {
        throw new ErrorHandler("Chat session not found", 404);
      }
      if (activeSession.messages.length >= MAX_MESSAGES_PER_THREAD) {
        throw new ErrorHandler(
          `This chat reached the ${MAX_MESSAGES_PER_THREAD}-message limit. Please start a new chat.`,
          400
        );
      }
    } else {
      activeSession = new ChatSessionModel({
        userId: req.user._id,
        courseId,
        title: cleanQuestion.slice(0, 60),
        messages: [],
      });
    }
    effectiveSessionId = String(activeSession._id);
  }

  const memoryKey = effectiveSessionId
    ? buildMemoryKey({
        ownerId,
        mode,
        courseId,
        sessionId: effectiveSessionId,
      })
    : undefined;

  if (memoryKey && activeSession && activeSession.messages.length > 0) {
    await seedChatHistoryIfEmpty(memoryKey, activeSession.messages);
  }

  return {
    cleanQuestion,
    mode: mode as SearchMode,
    courseId,
    activeSession,
    effectiveSessionId,
    memoryKey,
  };
}

/**
 * Part 4 Debug/Learning Endpoint: Raw Vector Search (No LLM)
 * POST /api/v1/ai/search
 */
aiRouter.post(
  "/ai/search",
  requireCourseAccess,
  aiRateLimiter,
  CatchAsyncError(async (req: Request, res: Response, next: NextFunction) => {
    const { query, mode = "public", courseId, topK = 4, minScore = 0 } = req.body;

    if (!query || typeof query !== "string" || !query.trim()) {
      return next(new ErrorHandler("Query text is required", 400));
    }

    if (mode !== "public" && mode !== "course") {
      return next(new ErrorHandler("mode must be 'public' or 'course'", 400));
    }

    if (mode === "course" && !courseId) {
      return next(new ErrorHandler("courseId is required for mode 'course'", 400));
    }

    const results = await searchKnowledge({
      query: query.trim(),
      mode: mode as SearchMode,
      courseId,
      topK: Math.min(Number(topK) || 4, 10),
      minScore: Number(minScore) || 0,
    });

    res.status(200).json({
      success: true,
      mode,
      count: results.length,
      results,
    });
  })
);

/**
 * Part 5 & 6 RAG Chat Endpoint (Non-streaming JSON)
 * POST /api/v1/ai/chat
 */
aiRouter.post(
  "/ai/chat",
  requireCourseAccess,
  aiRateLimiter,
  CatchAsyncError(async (req: Request, res: Response) => {
    const {
      cleanQuestion,
      mode,
      courseId,
      activeSession,
      effectiveSessionId,
      memoryKey,
    } = await prepareChatContext(req);

    const result = await askKnowledgeBase({
      question: cleanQuestion,
      mode,
      courseId,
      memoryKey,
    });

    if (activeSession) {
      activeSession.messages.push(
        { role: "human", content: cleanQuestion },
        { role: "ai", content: result.answer, sources: result.sources }
      );
      await activeSession.save();
    }

    res.status(200).json({
      success: true,
      mode,
      sessionId: effectiveSessionId,
      ...result,
    });
  })
);

/**
 * Part 7A SSE Streaming RAG Chat Endpoint
 * POST /api/v1/ai/chat/stream
 */
aiRouter.post(
  "/ai/chat/stream",
  requireCourseAccess,
  aiRateLimiter,
  CatchAsyncError(async (req: Request, res: Response) => {
    // Validate and prepare BEFORE switching to text/event-stream so 400/404 errors return normal JSON
    const {
      cleanQuestion,
      mode,
      courseId,
      activeSession,
      effectiveSessionId,
      memoryKey,
    } = await prepareChatContext(req);

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let clientDisconnected = false;
    req.on("close", () => {
      clientDisconnected = true;
    });

    const sendEvent = (payload: Record<string, any>) => {
      if (!clientDisconnected && !res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const result = await streamKnowledgeBase({
        question: cleanQuestion,
        mode,
        courseId,
        memoryKey,
        onToken: (token) => {
          sendEvent({ type: "token", token });
        },
      });

      if (activeSession) {
        activeSession.messages.push(
          { role: "human", content: cleanQuestion },
          { role: "ai", content: result.answer, sources: result.sources }
        );
        await activeSession.save();
      }

      sendEvent({
        type: "done",
        sessionId: effectiveSessionId,
        sources: result.sources,
      });
    } catch (err: any) {
      console.error("SSE stream error:", err);
      sendEvent({
        type: "error",
        message: "Something went wrong while generating the response.",
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  })
);

/**
 * List all chat threads for the logged-in enrolled user in a specific course
 * GET /api/v1/ai/sessions/:courseId
 */
aiRouter.get(
  "/ai/sessions/:courseId",
  requireEnrolledCourseParam,
  CatchAsyncError(async (req: Request, res: Response) => {
    const sessions = await ChatSessionModel.find({
      userId: req.user!._id,
      courseId: req.params.courseId,
    })
      .select("title updatedAt createdAt messages")
      .sort({ updatedAt: -1 })
      .lean();

    const formatted = sessions.map((s) => ({
      _id: s._id,
      title: s.title,
      messageCount: s.messages?.length || 0,
      maxMessages: MAX_MESSAGES_PER_THREAD,
      updatedAt: s.updatedAt,
    }));

    res.status(200).json({
      success: true,
      sessions: formatted,
    });
  })
);

/**
 * Get full message history for one thread
 * GET /api/v1/ai/sessions/:courseId/:sessionId
 */
aiRouter.get(
  "/ai/sessions/:courseId/:sessionId",
  requireEnrolledCourseParam,
  CatchAsyncError(async (req: Request, res: Response, next: NextFunction) => {
    const { courseId, sessionId } = req.params;
    if (!mongoose.isValidObjectId(sessionId)) {
      return next(new ErrorHandler("Invalid sessionId", 400));
    }

    const session = await ChatSessionModel.findOne({
      _id: sessionId,
      userId: req.user!._id,
      courseId,
    }).lean();

    if (!session) {
      return next(new ErrorHandler("Chat session not found", 404));
    }

    res.status(200).json({
      success: true,
      session,
    });
  })
);

/**
 * Delete a chat thread (removes from MongoDB + clears Redis cache)
 * DELETE /api/v1/ai/sessions/:courseId/:sessionId
 */
aiRouter.delete(
  "/ai/sessions/:courseId/:sessionId",
  requireEnrolledCourseParam,
  CatchAsyncError(async (req: Request, res: Response, next: NextFunction) => {
    const { courseId, sessionId } = req.params;
    if (!mongoose.isValidObjectId(sessionId)) {
      return next(new ErrorHandler("Invalid sessionId", 400));
    }

    const deleted = await ChatSessionModel.findOneAndDelete({
      _id: sessionId,
      userId: req.user!._id,
      courseId,
    });

    if (!deleted) {
      return next(new ErrorHandler("Chat session not found", 404));
    }

    const memoryKey = buildMemoryKey({
      ownerId: `user:${req.user!._id}`,
      mode: "course",
      courseId,
      sessionId,
    });
    await redis.del(memoryKey).catch(() => {});

    res.status(200).json({
      success: true,
      message: "Chat session deleted",
    });
  })
);

export default aiRouter;
