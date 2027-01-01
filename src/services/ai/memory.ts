import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { redis } from "../../config/redis";

export interface ChatTurn {
  role: "human" | "ai";
  content: string;
}

const MAX_HISTORY_MESSAGES = 6; // Last 3 user+AI turns
const MEMORY_TTL_SECONDS = 7200; // 2 hours

/**
 * Builds a tenant-safe Redis key so users cannot access another user's
 * sessionId and Course A history never leaks into Course B.
 */
export function buildMemoryKey(params: {
  ownerId: string;
  mode: string;
  courseId?: string;
  sessionId: string;
}): string {
  const scope = params.mode === "course" && params.courseId ? params.courseId : "public";
  return `ai_mem:${params.ownerId}:${params.mode}:${scope}:${params.sessionId}`;
}

export async function getChatHistory(key: string): Promise<ChatTurn[]> {
  try {
    const raw = await redis.get(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("Failed to read AI chat history:", err);
    return [];
  }
}

export async function appendChatHistory(
  key: string,
  question: string,
  answer: string
): Promise<void> {
  try {
    const existing = await getChatHistory(key);
    const updated: ChatTurn[] = [
      ...existing,
      { role: "human" as const, content: question },
      { role: "ai" as const, content: answer },
    ].slice(-MAX_HISTORY_MESSAGES);

    await redis.set(key, JSON.stringify(updated), { EX: MEMORY_TTL_SECONDS });
  } catch (err) {
    console.error("Failed to save AI chat history:", err);
  }
}

/**
 * Hydrates Redis sliding-window cache from MongoDB when a user reopens an older thread.
 */
export async function seedChatHistoryIfEmpty(
  key: string,
  turns: ChatTurn[]
): Promise<void> {
  try {
    const existing = await getChatHistory(key);
    if (existing.length > 0 || turns.length === 0) return;

    const recent = turns.slice(-MAX_HISTORY_MESSAGES).map((t) => ({
      role: t.role,
      content: t.content,
    }));
    await redis.set(key, JSON.stringify(recent), { EX: MEMORY_TTL_SECONDS });
  } catch (err) {
    console.error("Failed to hydrate AI chat history:", err);
  }
}

export function toLangChainMessages(turns: ChatTurn[]): BaseMessage[] {
  return turns.map((t) =>
    t.role === "human" ? new HumanMessage(t.content) : new AIMessage(t.content)
  );
}
