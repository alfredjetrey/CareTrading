import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { RequireAuth } from './RequireAuth';

const mockAuth = vi.hoisted(() => ({ value: { status: 'authenticated', hasRole: () => false } as Record<string, unknown> }));
vi.mock('./AuthContext', () => ({ useAuth: () => mockAuth.value }));

const renderAt = (roles?: ('admin' | 'trader' | 'auditor')[]) =>
  render(
    <MemoryRouter initialEntries={['/secret']}>
      <Routes>
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/secret" element={<RequireAuth roles={roles}><p>secret content</p></RequireAuth>} />
      </Routes>
    </MemoryRouter>,
  );

describe('RequireAuth', () => {
  it('redirects anonymous users to login', () => {
    mockAuth.value = { status: 'anonymous', hasRole: () => false };
    renderAt();
    expect(screen.getByText('login page')).toBeInTheDocument();
  });

  it('denies users without the required role', () => {
    mockAuth.value = { status: 'authenticated', hasRole: () => false };
    renderAt(['admin']);
    expect(screen.getByRole('alert')).toHaveTextContent('Access denied');
    expect(screen.queryByText('secret content')).not.toBeInTheDocument();
  });

  it('renders content for permitted roles', () => {
    mockAuth.value = { status: 'authenticated', hasRole: (...r: string[]) => r.includes('admin') };
    renderAt(['admin']);
    expect(screen.getByText('secret content')).toBeInTheDocument();
  });
});
