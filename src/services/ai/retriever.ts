import { getVectorStore } from "../../config/qdrant";

export type SearchMode = "public" | "course";

export interface SearchOptions {
  query: string;
  mode?: SearchMode;
  courseId?: string;
  topK?: number;
  minScore?: number;
}

export interface RetrievedChunk {
  score: number;
  content: string;
  metadata: Record<string, any>;
}

/**
 * Builds the Qdrant payload filter for Mode A (public) or Mode B (enrolled course).
 * Note: Qdrant nested metadata keys must be prefixed with "metadata.".
 */
function buildQdrantFilter(mode: SearchMode, courseId?: string) {
  if (mode === "course") {
    if (!courseId) {
      throw new Error("courseId is required when mode is 'course'");
    }
    return {
      must: [{ key: "metadata.courseId", match: { value: courseId } }],
    };
  }

  // Default: public mode (only course_overview & faq; never leaks paid lessons)
  return {
    must: [{ key: "metadata.access", match: { value: "public" } }],
  };
}

/**
 * Embeds the user query and retrieves the top-K most similar chunks from Qdrant
 * with metadata filtering and an optional minimum cosine similarity threshold.
 */
export async function searchKnowledge({
  query,
  mode = "public",
  courseId,
  topK = 4,
  minScore = 0,
}: SearchOptions): Promise<RetrievedChunk[]> {
  const vectorStore = await getVectorStore();
  const filter = buildQdrantFilter(mode, courseId);

  const results = await vectorStore.similaritySearchWithScore(query, topK, filter);

  return results
    .filter(([, score]) => score >= minScore)
    .map(([doc, score]) => ({
      score: Number(score.toFixed(4)),
      content: doc.pageContent,
      metadata: doc.metadata,
    }));
}
