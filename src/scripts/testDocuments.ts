import dotenv from "dotenv";
import mongoose from "mongoose";
import connectDB from "../config/db";
import { buildAllDocuments } from "../services/ai/documentBuilder";

dotenv.config();

async function main() {
  await connectDB();

  const docs = await buildAllDocuments();
  console.log(`\nTotal Documents built: ${docs.length}`);

  // Count how many Documents we got for each type
  const counts: Record<string, number> = {};
  for (const doc of docs) {
    const t = String(doc.metadata.type || "unknown");
    counts[t] = (counts[t] || 0) + 1;
  }
  console.log("Breakdown by type:", counts);

  // Print 1 sample of each type so we can inspect the formatting
  for (const type of ["course_overview", "faq", "lesson", "qa"]) {
    const sample = docs.find((d) => d.metadata.type === type);
    console.log(`\n=== SAMPLE: ${type.toUpperCase()} ===`);
    if (sample) {
      console.log("METADATA:", sample.metadata);
      console.log("CONTENT:\n" + sample.pageContent);
    } else {
      console.log("(No records found in DB for this type yet)");
    }
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("Document test failed:", err);
  await mongoose.disconnect();
  process.exit(1);
});
