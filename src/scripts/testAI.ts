import { chatModel, embeddingModel } from "../config/ai";

async function main() {
  // Test 1: Embedding Model
  console.log("--- Testing Embedding Model ---");
  const sampleText = "How do JWT refresh tokens work in Node.js?";
  const vector = await embeddingModel.embedQuery(sampleText);

  console.log("Vector length (dimensions):", vector.length);
  console.log("First 5 numbers:", vector.slice(0, 5));

  // Test 2: Chat Model (LLM)
  console.log("\n--- Testing Chat Model ---");
  const response = await chatModel.invoke(
    "In one short sentence, what is a Learning Management System?"
  );

  console.log("LLM Answer:", response.content);
  process.exit(0);
}

main().catch((err) => {
  console.error("AI test failed:", err);
  process.exit(1);
});
