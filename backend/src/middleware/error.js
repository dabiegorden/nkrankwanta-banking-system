import { AppError, sendError } from "../libs/api-response.js";

export function notFound(req, res) {
  sendError(res, 404, "NOT_FOUND", "The requested resource was not found.");
}

/** Central error handler: safe messages only, no stack traces or raw DB errors. */
// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, _next) {
  if (error instanceof AppError) {
    return sendError(res, error.status, error.code, error.message, error.fields);
  }
  if (error?.type === "entity.parse.failed") {
    return sendError(res, 400, "INVALID_JSON", "The request body is not valid JSON.");
  }
  if (error?.type === "entity.too.large") {
    return sendError(res, 413, "PAYLOAD_TOO_LARGE", "The request body is too large.");
  }
  // Lost or refused database connections (e.g. a transient Neon interruption).
  // Nothing is retried automatically: the outcome of a write may be unknown,
  // and financial requests are idempotent, so the client re-checks or repeats
  // the same request instead of the server guessing.
  const code = error?.code ?? error?.cause?.code;
  if (["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "57P01", "57P03", "08000", "08001", "08003", "08006"].includes(code)) {
    console.error(`[error] ${req.method} ${req.originalUrl.split("?")[0]} request=${req.id ?? "-"} database unavailable: ${code}`);
    return sendError(res, 503, "DATABASE_UNAVAILABLE", "The service is temporarily unavailable. Check whether your last change was saved before repeating it; repeating the same request is safe.");
  }
  console.error(`[error] ${req.method} ${req.originalUrl.split("?")[0]} request=${req.id ?? "-"} ${error?.name ?? "Error"}: ${error?.code ?? ""}`);
  return sendError(res, 500, "INTERNAL_ERROR", "An unexpected error occurred. Please try again later.");
}
