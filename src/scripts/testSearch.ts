import { searchKnowledge } from "../services/ai/retriever";

async function main() {
  console.log("=== TEST 1: Mode A (Public) — Course Recommendation ===");
  const res1 = await searchKnowledge({
    query: "I am a beginner in frontend, which course should I take?",
    mode: "public",
    topK: 3,
  });
  console.log(JSON.stringify(res1, null, 2));

  console.log("\n=== TEST 2: Mode A (Public) — FAQ ===");
  const res2 = await searchKnowledge({
    query: "What is X?",
    mode: "public",
    topK: 2,
  });
  console.log(JSON.stringify(res2, null, 2));

  console.log("\n=== TEST 3: Mode B (Course-Scoped) — Lesson Search ===");
  const res3 = await searchKnowledge({
    query: "Where is the GitHub repo link for MERN?",
    mode: "course",
    courseId: "68c17c0583d302267239b404",
    topK: 3,
  });
  console.log(JSON.stringify(res3, null, 2));

  process.exit(0);
}

main().catch((err) => {
  console.error("Search test failed:", err);
  process.exit(1);
});
