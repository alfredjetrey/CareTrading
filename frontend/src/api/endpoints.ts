/** Typed endpoint wrappers - one place that knows the REST paths. */
import { api, session } from './client';
import type { AuditEvent, Instrument, LicenceGrant, Order, Portfolio, Quote, Role, Sector, Session, Side, User } from './types';

export const authApi = {
  ssoConfig: () => api<{ enabled: boolean; label?: string }>('/auth/sso/config', { auth: false }),
  async login(username: string, password: string) {
    const s = await api<Session>('/auth/login', { method: 'POST', body: { username, password }, auth: false });
    session.set(s);
    return s;
  },
  register: (body: { username: string; displayName: string; password: string; website?: string }) =>
    api<{ user: User | null }>('/auth/register', { method: 'POST', body, auth: false }),
  async logout() {
    try {
      await api<void>('/auth/logout', { method: 'POST', auth: false });
    } finally {
      session.set(null);
    }
  },
  me: () => api<{ user: User }>('/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    api<void>('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),
  listUsers: () => api<{ users: User[] }>('/auth/users?limit=100'),
  updateUser: (id: string, body: { role?: Role; status?: 'active' | 'disabled' }) =>
    api<{ user: User }>(`/auth/users/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
};

export const tradingApi = {
  sectors: () => api<{ sectors: Sector[] }>('/trading/sectors'),
  instruments: () => api<{ instruments: Instrument[] }>('/trading/instruments'),
  myLicences: () => api<{ licences: string[] }>('/trading/licences'),
  allLicences: () => api<{ licences: LicenceGrant[]; available: string[] }>('/trading/admin/licences'),
  setLicence: (userId: string, licence: string, grant: boolean) =>
    api<{ userId: string; licence: string; granted: boolean }>(
      `/trading/admin/licences/${encodeURIComponent(userId)}/${encodeURIComponent(licence)}`,
      { method: grant ? 'PUT' : 'DELETE' },
    ),
  quotes: () => api<{ quotes: Quote[] }>('/trading/quotes'),
  history: (symbol: string) => api<{ symbol: string; points: { ts: string; price: number }[] }>(`/trading/quotes/${encodeURIComponent(symbol)}/history?limit=120`),
  portfolio: () => api<Portfolio>('/trading/portfolio'),
  placeOrder: (body: { symbol: string; side: Side; quantity: number }, idempotencyKey: string) =>
    api<{ order: Order; replayed: boolean }>('/trading/orders', { method: 'POST', body, headers: { 'Idempotency-Key': idempotencyKey } }),
  orders: (cursor?: string | null) =>
    api<{ orders: Order[]; nextCursor: string | null }>(`/trading/orders?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  allOrders: (cursor?: string | null) =>
    api<{ orders: Order[]; nextCursor: string | null }>(`/trading/admin/orders?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
};

export const auditApi = {
  events: (filters: { type?: string; outcome?: string }) => {
    const q = new URLSearchParams({ limit: '100' });
    if (filters.type) q.set('type', filters.type);
    if (filters.outcome) q.set('outcome', filters.outcome);
    return api<{ events: AuditEvent[] }>(`/audit/events?${q}`);
  },
};
