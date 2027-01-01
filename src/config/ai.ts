import dotenv from "dotenv";
import { ChatGroq } from "@langchain/groq";
import { Embeddings } from "@langchain/core/embeddings";

dotenv.config();

const groqApiKey = process.env.GROQ_API_KEY;
if (!groqApiKey) {
  throw new Error("Missing GROQ_API_KEY in server/.env");
}

// 1. Chat Model (LLM) — Groq (fast & free tier)
export const chatModel = new ChatGroq({
  apiKey: groqApiKey,
  model: process.env.GROQ_MODEL || "openai/gpt-oss-20b",
  temperature: 0.2,
  streaming: true,
});

/**
 * 2. Local Embedding Model — Xenova/bge-small-en-v1.5 (384 dims)
 * Runs directly in Node.js via @huggingface/transformers (~33MB, zero API cost/limits).
 */
class LocalBgeEmbeddings extends Embeddings {
  private extractorPromise: Promise<any> | null = null;

  constructor() {
    super({});
  }

  private getExtractor() {
    if (!this.extractorPromise) {
      // Dynamic import avoids CJS/ESM interop issues in TypeScript
      this.extractorPromise = import("@huggingface/transformers").then(({ pipeline }) =>
        pipeline("feature-extraction", "Xenova/bge-small-en-v1.5", {
          dtype: "q8",
        })
      );
    }
    return this.extractorPromise;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extractor = await this.getExtractor();
    const output = await extractor(texts, { pooling: "mean", normalize: true });
    return output.tolist() as number[][];
  }

  async embedQuery(text: string): Promise<number[]> {
    const extractor = await this.getExtractor();
    // BGE models recommend this prefix on search queries for better retrieval accuracy
    const prefixed = `Represent this sentence for searching relevant passages: ${text}`;
    const output = await extractor([prefixed], { pooling: "mean", normalize: true });
    return (output.tolist() as number[][])[0];
  }
}

export const embeddingModel = new LocalBgeEmbeddings();
