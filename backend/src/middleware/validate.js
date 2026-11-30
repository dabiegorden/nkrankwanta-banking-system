import { AppError } from "../libs/api-response.js";

/**
 * Validates `req[source]` against a Zod schema and replaces it with the parsed
 * value. Field errors are returned in the standard `fields` envelope.
 */
export const validate = (schema, source = "query") =>
  function validateRequest(req, _res, next) {
    const result = schema.safeParse(req[source] ?? {});
    if (!result.success) {
      const fields = Object.fromEntries(result.error.issues.map((issue) => [issue.path.join(".") || source, issue.message]));
      return next(new AppError(400, "VALIDATION_ERROR", "The request is invalid.", fields));
    }
    // Express 5 exposes req.query as a getter, so store parsed values separately.
    req.valid = { ...req.valid, [source]: result.data };
    next();
  };
