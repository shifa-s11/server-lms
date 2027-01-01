import { askKnowledgeBase } from "../services/ai/ragChain";

async function main() {
  console.log("=== TEST 1: Mode A (Public) — Course Recommendation ===");
  const r1 = await askKnowledgeBase({
    question: "I am a beginner in frontend, which course should I take and what does it cost?",
    mode: "public",
  });
  console.log("ANSWER:\n", r1.answer);
  console.log("SOURCES:", r1.sources);

  console.log("\n=== TEST 2: Mode A (Public) — FAQ ===");
  const r2 = await askKnowledgeBase({
    question: "What is X?",
    mode: "public",
  });
  console.log("ANSWER:\n", r2.answer);
  console.log("SOURCES:", r2.sources);

  console.log("\n=== TEST 3: Mode B (Course Tutor) — Lesson Link ===");
  const r3 = await askKnowledgeBase({
    question: "Where can I find the GitHub repo for MERN?",
    mode: "course",
    courseId: "68c17c0583d302267239b404",
  });
  console.log("ANSWER:\n", r3.answer);
  console.log("SOURCES:", r3.sources);

  console.log("\n=== TEST 4: Off-Topic Guardrail (Should Refuse) ===");
  const r4 = await askKnowledgeBase({
    question: "What is the capital of France?",
    mode: "public",
  });
  console.log("ANSWER:\n", r4.answer);
  console.log("SOURCES:", r4.sources);

  process.exit(0);
}

main().catch((err) => {
  console.error("Chat test failed:", err);
  process.exit(1);
});
