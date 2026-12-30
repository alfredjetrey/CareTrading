import { describe, it, expect, vi, beforeEach } from 'vitest';
import { api, ApiError, session } from './client';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sessionBody = { accessToken: 'new-token', tokenType: 'Bearer', expiresIn: 600, user: { id: '1', username: 'u', displayName: 'U', role: 'trader', status: 'active', lastLoginAt: null, createdAt: '' } };

beforeEach(() => {
  session.set(null);
  vi.restoreAllMocks();
});

describe('api client', () => {
  it('sends the anti-CSRF header and bearer token', async () => {
    session.set({ ...sessionBody, accessToken: 'abc' } as never);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { ok: true }));
    await api('/trading/quotes');
    const headers = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers['X-Requested-With']).toBe('caretrading');
    expect(headers.Authorization).toBe('Bearer abc');
  });

  it('refreshes once on 401 and retries the request', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHORIZED', message: 'x' } }))
      .mockResolvedValueOnce(json(200, sessionBody))
      .mockResolvedValueOnce(json(200, { data: 42 }));
    await expect(api('/trading/portfolio')).resolves.toEqual({ data: 42 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(session.getToken()).toBe('new-token');
  });

  it('surfaces API errors with code and details', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(400, { error: { code: 'BAD_REQUEST', message: 'Validation failed', details: [{ path: 'quantity', message: 'too big' }] } }));
    const err = (await api('/x', { auth: false }).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.details?.[0]?.path).toBe('quantity');
  });

  it('shows a friendly message when the API is down (502 from the proxy)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 }));
    const err = (await api('/auth/login', { method: 'POST', auth: false }).catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(502);
    expect(err.message).toMatch(/temporarily unavailable/i);
    expect(err.message).not.toMatch(/502/);
  });

  it('shows a friendly message when the network is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const err = (await api('/auth/login', { method: 'POST', auth: false }).catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('NETWORK_ERROR');
    expect(err.message).toMatch(/can't reach/i);
  });

  it('never stores tokens in web storage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, sessionBody));
    session.set(sessionBody as never);
    expect(JSON.stringify({ ...localStorage })).not.toContain('new-token');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('new-token');
  });
});
