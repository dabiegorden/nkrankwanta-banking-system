/** Application error carrying a safe, client-facing code and message. */
export class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const sendOk = (res, data, status = 200) => res.status(status).json({ ok: true, data });

export const sendError = (res, status, code, message, fields) =>
  res.status(status).json({ ok: false, error: { code, message, ...(fields ? { fields } : {}) } });
