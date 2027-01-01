import dotenv from "dotenv";
import { QdrantClient } from "@qdrant/js-client-rest";
import { QdrantVectorStore } from "@langchain/qdrant";
import { embeddingModel } from "./ai";

dotenv.config();

const qdrantUrl = process.env.QDRANT_URL;
const qdrantApiKey = process.env.QDRANT_API_KEY;

if (!qdrantUrl) {
  throw new Error("Missing QDRANT_URL in server/.env");
}

export const QDRANT_COLLECTION = process.env.QDRANT_COLLECTION || "lms_knowledge";

export const qdrantClient = new QdrantClient({
  url: qdrantUrl,
  apiKey: qdrantApiKey,
});

/**
 * Creates the Qdrant collection (if missing) with 384-dim Cosine vectors
 * and payload indexes for fast metadata filtering (access, courseId, type, sourceId).
 */
export async function ensureQdrantCollection(vectorSize = 384): Promise<void> {
  const { collections } = await qdrantClient.getCollections();
  const exists = collections.some((c) => c.name === QDRANT_COLLECTION);

  if (!exists) {
    await qdrantClient.createCollection(QDRANT_COLLECTION, {
      vectors: {
        size: vectorSize,
        distance: "Cosine",
      },
    });
    console.log(`Created Qdrant collection "${QDRANT_COLLECTION}" (size=${vectorSize}, Cosine)`);

    // Qdrant Cloud requires payload indexes on metadata fields used in filters
    const keywordFields = [
      "metadata.access",
      "metadata.courseId",
      "metadata.type",
      "metadata.sourceId",
    ];
    for (const field of keywordFields) {
      await qdrantClient.createPayloadIndex(QDRANT_COLLECTION, {
        field_name: field,
        field_schema: "keyword",
      });
    }
    console.log("Created Qdrant payload indexes:", keywordFields.join(", "));
  }
}

/**
 * Returns a LangChain QdrantVectorStore connected to our existing collection.
 */
export async function getVectorStore(): Promise<QdrantVectorStore> {
  return QdrantVectorStore.fromExistingCollection(embeddingModel, {
    client: qdrantClient,
    collectionName: QDRANT_COLLECTION,
  });
}
