import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../shared/app-error.js";
import { logger } from "../config/logger.js";
import multer from "multer";

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  if (res.headersSent) return;
  if (error instanceof ZodError) {
    res.status(400).json({ success: false, message: "Validation failed", issues: error.issues });
    return;
  }

  if (error instanceof multer.MulterError) {
    const statusCode =
      error.code === "LIMIT_FILE_SIZE" ? 413 : 400;

    const message =
      error.code === "LIMIT_FILE_SIZE"
        ? "The uploaded file exceeds the 250 MB limit."
        : error.message;

    res.status(statusCode).json({
      success: false,
      message,
      code: error.code,
    });

    return;
  }
  if (AppError && error instanceof AppError) {
    res.status(error.statusCode).json({ success: false, message: error.message, code: error.code });
    return;
  }
  logger.error({ err: error, method: req.method, path: req.originalUrl }, "Unhandled request error");
  res.status(500).json({ success: false, message: "Internal server error" });
};
