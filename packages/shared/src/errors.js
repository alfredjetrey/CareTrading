/**
 * Uniform error model.
 *
 * Every error leaves the service as:
 *   { "error": { "code": "SOME_CODE", "message": "Human readable", "requestId": "..." } }
 * Internal details (stack traces, SQL errors, library messages) are logged but
 * NEVER returned to the client - this denies attackers (human or AI-driven
 * scanners) the reconnaissance data they rely on.
 */

export class AppError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code stable machine-readable code
   * @param {string} message safe, client-facing message
   * @param {unknown} [details] optional safe details (e.g. validation issues)
   */
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg = 'Invalid request', details) => new AppError(400, 'BAD_REQUEST', msg, details);
export const unauthorized = (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg);
export const forbidden = (msg = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', msg);
export const notFound = (msg = 'Resource not found') => new AppError(404, 'NOT_FOUND', msg);
export const conflict = (msg = 'Conflict') => new AppError(409, 'CONFLICT', msg);
export const tooMany = (msg = 'Too many requests, please slow down') => new AppError(429, 'RATE_LIMITED', msg);

/** Fallback for unknown routes. */
export function notFoundHandler(_req, _res, next) {
  next(notFound());
}

/**
 * Final Express error handler.
 * @param {import('pino').Logger} logger
 */
export function errorHandler(logger) {
  return (err, req, res, _next) => {
    // Body-parser errors (malformed JSON / payload too large) are client errors.
    if (err?.type === 'entity.too.large') err = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
    else if (err?.type === 'entity.parse.failed') err = badRequest('Malformed JSON body');

    const isApp = err instanceof AppError;
    const status = isApp ? err.status : 500;
    if (status >= 500) (req.log ?? logger).error({ err }, 'Unhandled error');

    res.status(status).json({
      error: {
        code: isApp ? err.code : 'INTERNAL_ERROR',
        message: isApp ? err.message : 'An unexpected error occurred',
        ...(isApp && err.details ? { details: err.details } : {}),
        requestId: req.id,
      },
    });
  };
}
