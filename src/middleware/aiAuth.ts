import { NextFunction, Request, Response } from "express";
import { isAuth } from "./auth";
import ErrorHandler from "../utils/ErrorHandler";

function checkUserEnrollment(
  req: Request,
  courseId: string,
  next: NextFunction
) {
  const user = req.user;
  if (!user) {
    return next(new ErrorHandler("Not authenticated", 401));
  }

  const isAdmin = user.role === "admin";
  const isEnrolled = user.courses?.some(
    (c: any) => String(c?.courseId || c?._id || c) === String(courseId)
  );

  if (!isAdmin && !isEnrolled) {
    return next(
      new ErrorHandler(
        "Access denied: you are not enrolled in this course",
        403
      )
    );
  }

  return next();
}

/**
 * Tenant Isolation & Course Access Guard for AI chat/search endpoints.
 * - mode === "public" (default): open to all visitors (Qdrant filters to access: "public" only).
 * - mode === "course": requires valid JWT + Redis session (401) AND active enrollment
 *   in the requested courseId or admin role (403) before touching Qdrant or the LLM.
 */
export const requireCourseAccess = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const mode = req.body?.mode || "public";
  const courseId = req.body?.courseId;

  if (mode !== "course") {
    return next();
  }

  if (!courseId || typeof courseId !== "string") {
    return next(new ErrorHandler("courseId is required for mode 'course'", 400));
  }

  isAuth(req, res, (authErr?: any) => {
    if (authErr) return next(authErr);
    return checkUserEnrollment(req, courseId, next);
  });
};

/**
 * Guard for GET/DELETE /api/v1/ai/sessions/:courseId routes.
 */
export const requireEnrolledCourseParam = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const courseId = req.params?.courseId;
  if (!courseId) {
    return next(new ErrorHandler("courseId param is required", 400));
  }

  isAuth(req, res, (authErr?: any) => {
    if (authErr) return next(authErr);
    return checkUserEnrollment(req, courseId, next);
  });
};
