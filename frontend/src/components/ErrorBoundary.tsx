/** Catches render errors so one broken widget never blanks the whole app. */
import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      // Generic message only - no stack traces shown to users.
      return (
        <section className="card" role="alert">
          <h1>Something went wrong</h1>
          <p>Please reload the page. If the problem persists, contact support.</p>
        </section>
      );
    }
    return this.props.children;
  }
}
