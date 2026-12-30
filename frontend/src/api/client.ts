/**
 * Framework-agnostic HTTP client (no React imports) - can be reused unchanged
 * by an Angular or Vue front end.
 *
 * Security model
 *  - Access token lives ONLY in memory (never localStorage/sessionStorage, which
 *    any XSS could read). A page reload restores the session through the
 *    HttpOnly refresh cookie that JavaScript cannot read.
 *  - Every request sends X-Requested-With (anti-CSRF header required by the API).
 *  - On a 401 the client performs ONE single-flight refresh and retries once.
 */
import type { Session } from './types';

const API_BASE = import.meta.env.VITE_API_BASE ?? '/api';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

/**
 * Plain-language messages for failures where the server sent no readable error
 * body (e.g. a proxy 502 because the API is down, or no network at all).
 * Status 0 is used for "the request never reached the server".
 */
const FRIENDLY_MESSAGES: Record<number, string> = {
  0: "Can't reach CareTrading right now. Check your internet connection and try again.",
  400: 'Some of the information you entered is not valid. Please check it and try again.',
  401: 'Your session has ended. Please sign in again.',
  403: "You don't have permission to do that.",
  404: "We couldn't find what you were looking for.",
  408: 'The request took too long. Please try again.',
  413: 'That request is too large.',
  429: 'Too many attempts. Please wait a minute and try again.',
  500: 'Something went wrong on our side. Please try again shortly.',
  502: 'CareTrading is temporarily unavailable. Please try again in a few minutes.',
  503: 'CareTrading is temporarily unavailable. Please try again in a few minutes.',
  504: 'The server took too long to respond. Please try again in a few minutes.',
};

/** Best plain-language message for an HTTP status with no usable error body. */
export function friendlyMessage(status: number): string {
  const known = FRIENDLY_MESSAGES[status];
  if (known) return known;
  return status >= 500
    ? 'Something went wrong on our side. Please try again shortly.'
    : 'Something went wrong. Please try again.';
}

// ----------------------------------------------------------- token store
let accessToken: string | null = null;
type Listener = (session: Session | null) => void;
const listeners = new Set<Listener>();

export const session = {
  getToken: () => accessToken,
  set(s: Session | null) {
    accessToken = s?.accessToken ?? null;
    listeners.forEach((l) => l(s));
  },
  /** Subscribe to session changes (login, refresh, logout, expiry). */
  subscribe(l: Listener) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

// --------------------------------------------------------------- request
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  /** false for public endpoints (login/register) - no token, no auto-refresh. */
  auth?: boolean;
  signal?: AbortSignal;
}

async function raw<T>(path: string, opts: RequestOptions): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'caretrading', ...opts.headers };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: opts.signal,
    });
  } catch (err) {
    // Aborts are intentional (component unmounted) - let callers ignore them.
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', friendlyMessage(0));
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data?.error ?? {};
    // Gateway/proxy failures (502/503/504) usually come from nginx or a load
    // balancer, not our API, so always show the friendly text for those.
    const unavailable = res.status === 502 || res.status === 503 || res.status === 504;
    const message = !unavailable && typeof e.message === 'string' && e.message ? e.message : friendlyMessage(res.status);
    throw new ApiError(res.status, e.code ?? 'HTTP_ERROR', message, e.details);
  }
  return data as T;
}

let refreshInFlight: Promise<Session | null> | null = null;

/** Exchange the HttpOnly refresh cookie for a new access token (single-flight). */
export function refreshSession(): Promise<Session | null> {
  refreshInFlight ??= raw<Session>('/auth/refresh', { method: 'POST', auth: false })
    .then((s) => {
      session.set(s);
      return s;
    })
    .catch(() => {
      session.set(null);
      return null;
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

/** Main entry point used by the app. */
export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  try {
    return await raw<T>(path, opts);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && opts.auth !== false) {
      const s = await refreshSession();
      if (s) return raw<T>(path, opts);
    }
    throw err;
  }
}
