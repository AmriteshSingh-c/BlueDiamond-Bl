// Errors the UI can show as-is. `code` lets callers branch without parsing text.
export class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const messageOf = (err) =>
  err && err.message ? err.message : String(err || "Unknown error");
