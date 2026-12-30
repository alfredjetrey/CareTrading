import { ApiError, friendlyMessage } from '../api/client';

/** Renders API errors safely (React escapes all text - no HTML injection). */
export function ErrorMessage({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof ApiError ? error.message : friendlyMessage(500);
  const details = error instanceof ApiError ? error.details : undefined;
  return (
    <div className="alert alert--error" role="alert">
      {message}
      {details && (
        <ul>
          {details.map((d) => (
            <li key={d.path + d.message}>
              {d.path ? `${d.path}: ` : ''}
              {d.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
