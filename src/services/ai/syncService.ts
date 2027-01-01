import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import CourseModel, { type Course } from "../../models/course.model";
import {
  QDRANT_COLLECTION,
  ensureQdrantCollection,
  getVectorStore,
  qdrantClient,
} from "../../config/qdrant";
import {
  buildCourseLessonAndQaDocs,
  buildCourseOverviewDoc,
  buildFaqDocs,
} from "./documentBuilder";

const splitter = new RecursiveCharacterTextSplitter({
  chunkSize: 800,
  chunkOverlap: 150,
});

async function deleteByPayloadFilter(key: string, value: string): Promise<void> {
  await qdrantClient.delete(QDRANT_COLLECTION, {
    wait: true,
    filter: {
      must: [{ key, match: { value } }],
    },
  });
}

/**
 * Deletes all Qdrant vectors for a single course and re-ingests only that course.
 * Safe to call fire-and-forget (never throws into HTTP handlers).
 */
export async function syncCourseToVectorDB(courseId: string): Promise<void> {
  try {
    await ensureQdrantCollection(384);
    await deleteByPayloadFilter("metadata.courseId", courseId);

    const course = await CourseModel.findById(courseId).lean<Course | null>();
    if (!course) return;

    const docs = [
      buildCourseOverviewDoc(course),
      ...buildCourseLessonAndQaDocs(course),
    ];
    if (docs.length === 0) return;

    const chunks = await splitter.splitDocuments(docs);
    const vectorStore = await getVectorStore();
    await vectorStore.addDocuments(chunks);

    console.log(`[AI Sync] Synced ${chunks.length} chunks for course ${courseId}`);
  } catch (err) {
    console.error(`[AI Sync] Failed to sync course ${courseId}:`, err);
  }
}

/**
 * Removes all Qdrant vectors belonging to a deleted course.
 */
export async function deleteCourseFromVectorDB(courseId: string): Promise<void> {
  try {
    await ensureQdrantCollection(384);
    await deleteByPayloadFilter("metadata.courseId", courseId);
    console.log(`[AI Sync] Deleted vectors for course ${courseId}`);
  } catch (err) {
    console.error(`[AI Sync] Failed to delete course ${courseId}:`, err);
  }
}

/**
 * Deletes all FAQ vectors and re-ingests the latest FAQs from LayoutModel.
 */
export async function syncFaqsToVectorDB(): Promise<void> {
  try {
    await ensureQdrantCollection(384);
    await deleteByPayloadFilter("metadata.type", "faq");

    const faqDocs = await buildFaqDocs();
    if (faqDocs.length === 0) return;

    const chunks = await splitter.splitDocuments(faqDocs);
    const vectorStore = await getVectorStore();
    await vectorStore.addDocuments(chunks);

    console.log(`[AI Sync] Synced ${chunks.length} FAQ chunks`);
  } catch (err) {
    console.error("[AI Sync] Failed to sync FAQs:", err);
  }
}
