import { getVectorStore } from "../../config/qdrant";

export type SearchMode = "public" | "course";

export interface SearchOptions {
  query: string;
  mode?: SearchMode;
  courseId?: string;
  pinnedCourseId?: string;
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

function mapResults(
  results: [any, number][],
  minScore: number
): RetrievedChunk[] {
  return results
    .filter(([, score]) => score >= minScore)
    .map(([doc, score]) => ({
      score: Number(score.toFixed(4)),
      content: doc.pageContent,
      metadata: doc.metadata,
    }));
}

/**
 * Embeds the user query and retrieves the top-K most similar chunks from Qdrant
 * with metadata filtering and an optional minimum cosine similarity threshold.
 *
 * In public mode, when `pinnedCourseId` is provided, runs two filtered searches
 * in parallel (pinned course overview + public FAQs) so follow-ups are never
 * crowded out by other courses.
 */
export async function searchKnowledge({
  query,
  mode = "public",
  courseId,
  pinnedCourseId,
  topK = 4,
  minScore = 0,
}: SearchOptions): Promise<RetrievedChunk[]> {
  const vectorStore = await getVectorStore();

  if (mode === "public" && pinnedCourseId) {
    const courseTopK = Math.max(4, topK - 2);
    const faqTopK = Math.max(2, topK - courseTopK);

    const courseFilter = {
      must: [
        { key: "metadata.access", match: { value: "public" } },
        { key: "metadata.courseId", match: { value: pinnedCourseId } },
      ],
    };
    const faqFilter = {
      must: [
        { key: "metadata.access", match: { value: "public" } },
        { key: "metadata.type", match: { value: "faq" } },
      ],
    };

    const [courseResults, faqResults] = await Promise.all([
      // Keep score floor open for the pinned course so short follow-ups ("Price?", "Prereqs?") still match it
      vectorStore.similaritySearchWithScore(query, courseTopK, courseFilter),
      vectorStore.similaritySearchWithScore(query, faqTopK, faqFilter),
    ]);

    const merged = [
      ...mapResults(courseResults, 0),
      ...mapResults(faqResults, minScore),
    ];

    const seen = new Set<string>();
    const deduped: RetrievedChunk[] = [];
    for (const chunk of merged) {
      const key = `${chunk.metadata.sourceId || ""}:${chunk.content.slice(0, 40)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(chunk);
    }

    return deduped;
  }

  const filter = buildQdrantFilter(mode, courseId);
  const results = await vectorStore.similaritySearchWithScore(query, topK, filter);

  return mapResults(results, minScore);
}
