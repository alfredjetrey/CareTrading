/**
 * App shell: header, role-aware navigation, main content area.
 *
 * Responsive: on narrow screens (< 768px) the navigation and user box fold
 * into a menu opened by a button. The button is a real <button> with
 * aria-expanded / aria-controls, the menu closes on navigation or Escape, and
 * focus stays where the user expects it.
 */
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';

export function Layout() {
  const { user, hasRole, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // The menu remembers which page it was opened on, so it closes by itself
  // as soon as the user navigates (no effect or extra render needed).
  const [openOn, setOpenOn] = useState<string | null>(null);
  const menuOpen = openOn === location.pathname;
  const setMenuOpen = (open: boolean) => setOpenOn(open ? location.pathname : null);

  // Escape closes the menu (keyboard and switch-access users).
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenOn(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const onLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className={`topbar ${menuOpen ? 'topbar--open' : ''}`}>
        <div className="brand">
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
            <rect width="32" height="32" rx="7" fill="#0b3d5c" />
            <path d="M7 21l6-6 4 4 8-9" fill="none" stroke="#2dd4bf" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>
            CareTrading <small>Inc</small>
          </span>
        </div>
        {user && (
          <button
            type="button"
            className="menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="main-menu"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <span className="menu-toggle__bar" aria-hidden="true" />
            <span className="menu-toggle__bar" aria-hidden="true" />
            <span className="menu-toggle__bar" aria-hidden="true" />
          </button>
        )}
        {user && (
          <div id="main-menu" className="menu">
            <nav aria-label="Main">
              <NavLink to="/" end>
                Dashboard
              </NavLink>
              {hasRole('trader') && <NavLink to="/trade">Trade</NavLink>}
              {hasRole('trader') && <NavLink to="/orders">My orders</NavLink>}
              {hasRole('admin') && <NavLink to="/admin/users">Users</NavLink>}
              {hasRole('admin', 'auditor') && <NavLink to="/oversight">Oversight</NavLink>}
              <a href="/architecture/index.html" target="_blank" rel="noopener noreferrer">
                Architecture ↗
              </a>
            </nav>
            <div className="userbox">
              <NavLink to="/profile" className="userchip" title="Profile & security">
                {user.displayName} <span className={`role role--${user.role}`}>{user.role}</span>
              </NavLink>
              <button type="button" className="btn btn--ghost" onClick={onLogout}>
                Sign out
              </button>
            </div>
          </div>
        )}
      </header>
      <main id="main" className="content">
        <Outlet />
      </main>
      <footer className="footer">Care Trading Inc. · Toronto, Ontario · Demo environment · Simulated prices and fictional orders</footer>
    </div>
  );
}
