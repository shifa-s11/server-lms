import { Document } from "@langchain/core/documents";
import CourseModel, { type Course } from "../../models/course.model";
import LayoutModel from "../../models/layout.model";

/**
 * Helper: joins non-empty lines into one clean block of text.
 * Prevents "undefined" or blank gaps from polluting embeddings.
 */
function joinLines(lines: (string | undefined | null | false)[]): string {
  return lines.filter((line): line is string => Boolean(line && line.trim())).join("\n");
}

/**
 * Builds 1 public "course_overview" Document for a course.
 * Used by Mode A (Public Course Advisor) on Home / Courses pages.
 */
export function buildCourseOverviewDoc(course: Course): Document {
  const courseId = String(course._id);

  const benefitsText = course.benefits?.length
    ? `What you will learn:\n${course.benefits.map((b) => `- ${b.title}`).join("\n")}`
    : "";

  const prereqText = course.prerequisites?.length
    ? `Prerequisites:\n${course.prerequisites.map((p) => `- ${p.title}`).join("\n")}`
    : "";

  const pageContent = joinLines([
    `Course: ${course.name}`,
    course.category && `Category: ${course.category}`,
    `Level: ${course.level}`,
    `Price: ${course.price}${course.estimatedPrice ? ` (Original price: ${course.estimatedPrice})` : ""}`,
    `Tags: ${course.tags}`,
    course.ratings !== undefined && `Average Rating: ${course.ratings}`,
    course.purchased !== undefined && `Total Students Enrolled: ${course.purchased}`,
    `Description: ${course.description}`,
    benefitsText,
    prereqText,
  ]);

  return new Document({
    pageContent,
    metadata: {
      type: "course_overview",
      access: "public",
      sourceId: courseId,
      courseId,
      courseName: course.name,
      category: course.category || "General",
      level: course.level,
    },
  });
}

/**
 * Builds 1 "lesson" Document + N "qa" Documents for every lesson in a course.
 * Both are marked access: "enrolled" so public visitors never see paid content.
 */
export function buildCourseLessonAndQaDocs(course: Course): Document[] {
  const docs: Document[] = [];
  const courseId = String(course._id);

  for (const lesson of course.courseData || []) {
    const lessonId = String(lesson._id);

    const linksText = lesson.links?.length
      ? `Resource Links:\n${lesson.links.map((l) => `- ${l.title}: ${l.url}`).join("\n")}`
      : "";

    const lessonContent = joinLines([
      `Course: ${course.name}`,
      lesson.videoSection && `Module / Section: ${lesson.videoSection}`,
      `Lesson Title: ${lesson.title}`,
      lesson.videoLength ? `Duration: ${lesson.videoLength} minutes` : "",
      lesson.description && `Lesson Description: ${lesson.description}`,
      lesson.suggestion && `Instructor Note / Suggestion: ${lesson.suggestion}`,
      linksText,
    ]);

    docs.push(
      new Document({
        pageContent: lessonContent,
        metadata: {
          type: "lesson",
          access: "enrolled",
          sourceId: lessonId,
          courseId,
          courseName: course.name,
          lessonId,
          lessonTitle: lesson.title,
          videoSection: lesson.videoSection || "",
        },
      })
    );

    // Only index Q&A threads that actually have at least one reply
    for (const q of lesson.questions || []) {
      if (!q.question || !q.questionReplies?.length) continue;

      // Put the most helpful replies first so the LLM sees the best answers at the top
      const sortedReplies = [...q.questionReplies].sort(
        (a: any, b: any) => (b.helpful?.length || 0) - (a.helpful?.length || 0)
      );

      const repliesText = sortedReplies
        .map((r: any, idx: number) => {
          const votes = r.helpful?.length ? ` (${r.helpful.length} helpful votes)` : "";
          return `Reply ${idx + 1}${votes}: ${r.answer}`;
        })
        .join("\n");

      const qaContent = joinLines([
        `Course: ${course.name}`,
        `Lesson: ${lesson.title} (${lesson.videoSection || "General"})`,
        `Student Question: ${q.question}`,
        repliesText,
      ]);

      docs.push(
        new Document({
          pageContent: qaContent,
          metadata: {
            type: "qa",
            access: "enrolled",
            sourceId: String(q._id),
            courseId,
            courseName: course.name,
            lessonId,
            lessonTitle: lesson.title,
            videoSection: lesson.videoSection || "",
          },
        })
      );
    }
  }

  return docs;
}

/**
 * Loads all FAQ items from LayoutModel and converts each into a public Document.
 */
export async function buildFaqDocs(): Promise<Document[]> {
  const faqLayout = await LayoutModel.findOne({ type: "FAQ" }).lean();
  if (!faqLayout?.faq?.length) return [];

  return faqLayout.faq
    .filter((item) => item.question && item.answer)
    .map(
      (item: any) =>
        new Document({
          pageContent: `FAQ Question: ${item.question}\nFAQ Answer: ${item.answer}`,
          metadata: {
            type: "faq",
            access: "public",
            sourceId: String(item._id),
          },
        })
    );
}

/**
 * Loads all courses + FAQs from MongoDB and returns every Document ready for chunking.
 */
export async function buildAllDocuments(): Promise<Document[]> {
  const [courses, faqDocs] = await Promise.all([
    CourseModel.find().lean<Course[]>(),
    buildFaqDocs(),
  ]);

  const courseDocs: Document[] = [];
  for (const course of courses) {
    courseDocs.push(buildCourseOverviewDoc(course));
    courseDocs.push(...buildCourseLessonAndQaDocs(course));
  }

  return [...courseDocs, ...faqDocs];
}
