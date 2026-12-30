/**
 * Request validation with zod.
 *
 * Every schema should be `.strict()` - unknown fields are REJECTED. This blocks
 * mass-assignment (e.g. sending `"role":"admin"` on register) and makes
 * automated fuzzing noisy and unproductive.
 */
import { badRequest } from './errors.js';

/**
 * @param {{ body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny }} schemas
 */
export function validate(schemas) {
  return (req, _res, next) => {
    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        // Return only path + message: never echo the submitted value back.
        const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
        return next(badRequest('Validation failed', details));
      }
      // Express 5 makes req.query a getter, so store parsed values separately.
      req.valid = { ...(req.valid ?? {}), [part]: result.data };
    }
    next();
  };
}
