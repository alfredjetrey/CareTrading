import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi, tradingApi } from '../api/endpoints';
import { licenceName } from '../components/catalog';
import type { Role } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ErrorMessage } from '../components/ErrorMessage';
import { Spinner } from '../components/Spinner';
import { fmtDate } from '../components/format';
import { ResponsiveTable } from '../components/ResponsiveTable';

const ROLES: Role[] = ['trader', 'auditor', 'admin'];

export default function AdminUsersPage() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: authApi.listUsers });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; role?: Role; status?: 'active' | 'disabled' }) => authApi.updateUser(id, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });

  // Regulated-goods licences (e.g. the SFC food-import licence) live in trading-service.
  const licences = useQuery({ queryKey: ['licences'], queryFn: tradingApi.allLicences });
  const setLicence = useMutation({
    mutationFn: ({ userId, licence, grant }: { userId: string; licence: string; grant: boolean }) => tradingApi.setLicence(userId, licence, grant),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['licences'] }),
  });
  const holds = (userId: string, licence: string) => !!licences.data?.licences.some((l) => l.userId === userId && l.licence === licence);

  return (
    <>
      <h1>User administration</h1>
      <p className="muted">
        Role and status changes take effect immediately: the user's sessions are revoked and every change is written to the audit trail.
        Grant a licence only after verifying the trader's credentials; regulated products (such as food imported into Canada) are rejected without it.
      </p>
      <ErrorMessage error={update.error ?? setLicence.error ?? licences.error} />
      {users.isPending ? (
        <Spinner />
      ) : users.error ? (
        <ErrorMessage error={users.error} />
      ) : (
        <ResponsiveTable>
            <thead>
              <tr>
                <th>Username</th>
                <th>Display name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Licences</th>
                <th>Last sign-in</th>
              </tr>
            </thead>
            <tbody>
              {users.data.users.map((u) => {
                const self = u.id === me?.id;
                return (
                  <tr key={u.id}>
                    <td>
                      <code>{u.username}</code>
                      {u.identityProvider === 'oidc' && <span className="licence-tag">SSO</span>}
                    </td>
                    <td>{u.displayName}</td>
                    <td>
                      <select
                        aria-label={`Role for ${u.username}`}
                        value={u.role}
                        disabled={self || update.isPending || u.identityProvider === 'oidc'}
                        title={u.identityProvider === 'oidc' ? 'Managed by the identity provider' : undefined}
                        onChange={(e) => update.mutate({ id: u.id, role: e.target.value as Role })}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        className={`btn btn--small ${u.status === 'active' ? 'btn--danger' : ''}`}
                        disabled={self || update.isPending}
                        onClick={() => update.mutate({ id: u.id, status: u.status === 'active' ? 'disabled' : 'active' })}
                      >
                        {u.status === 'active' ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                    <td>
                      {u.role !== 'trader'
                        ? '-'
                        : (licences.data?.available ?? []).map((lic) => (
                            <label key={lic} className="small">
                              <input
                                type="checkbox"
                                checked={holds(u.id, lic)}
                                disabled={self || setLicence.isPending}
                                onChange={(e) => setLicence.mutate({ userId: u.id, licence: lic, grant: e.target.checked })}
                              />{' '}
                              {licenceName(lic)}
                            </label>
                          ))}
                    </td>
                    <td>{u.lastLoginAt ? fmtDate(u.lastLoginAt) : '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </ResponsiveTable>
      )}
    </>
  );
}
