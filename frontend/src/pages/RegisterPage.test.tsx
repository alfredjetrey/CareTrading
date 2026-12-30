import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import RegisterPage from './RegisterPage';

const register = vi.hoisted(() => vi.fn().mockResolvedValue({ user: null }));
vi.mock('../api/endpoints', () => ({ authApi: { register } }));

describe('RegisterPage', () => {
  it('blocks weak passwords before calling the API', async () => {
    render(<MemoryRouter><RegisterPage /></MemoryRouter>);
    await userEvent.type(screen.getByLabelText(/^Username/), 'new.user');
    await userEvent.type(screen.getByLabelText('Display name'), 'New User');
    await userEvent.type(screen.getByLabelText(/^Password/), 'short');
    expect(screen.getByText(/at least 12 characters/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });

  it('submits a valid registration without the honeypot value', async () => {
    render(<MemoryRouter><RegisterPage /></MemoryRouter>);
    await userEvent.type(screen.getByLabelText(/^Username/), 'new.user');
    await userEvent.type(screen.getByLabelText('Display name'), 'New User');
    await userEvent.type(screen.getByLabelText(/^Password/), 'a-long-secure-passphrase');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'a-long-secure-passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(register).toHaveBeenCalledWith({ username: 'new.user', displayName: 'New User', password: 'a-long-secure-passphrase', website: undefined });
  });
});
