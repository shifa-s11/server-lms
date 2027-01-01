import dotenv from "dotenv";
import mongoose from "mongoose";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import connectDB from "../config/db";
import { ensureQdrantCollection, getVectorStore } from "../config/qdrant";
import { buildAllDocuments } from "../services/ai/documentBuilder";

dotenv.config();

async function main() {
  await connectDB();

  // 1. Load & format all courses, lessons, Q&As, and FAQs from MongoDB
  const rawDocs = await buildAllDocuments();
  console.log(`Loaded ${rawDocs.length} documents from MongoDB.`);

  if (rawDocs.length === 0) {
    console.log("Nothing to ingest.");
    await mongoose.disconnect();
    process.exit(0);
  }

  // 2. Split longer documents into overlapping chunks (metadata is preserved automatically)
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 800,
    chunkOverlap: 150,
  });
  const chunks = await splitter.splitDocuments(rawDocs);
  console.log(`Split into ${chunks.length} chunks.`);

  // 3. Make sure the Qdrant collection + metadata indexes exist
  await ensureQdrantCollection(384);

  // 4. Embed every chunk with Gemini and upload to Qdrant
  const vectorStore = await getVectorStore();
  await vectorStore.addDocuments(chunks);

  console.log(`Successfully ingested ${chunks.length} chunks into Qdrant!`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("Ingestion failed:", err);
  await mongoose.disconnect();
  process.exit(1);
});
