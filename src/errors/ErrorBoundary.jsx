import { Component } from 'react';
import { Button } from '../Button.jsx';
import { EmptyState } from '../States.jsx';
import { reportError } from './report.js';

/**
 * Keeps one broken part from blanking the whole app: shows a message with Try again and Reload, and reports it.
 *   <ErrorBoundary where="Inventory" resetKey={location.pathname}><Inventory /></ErrorBoundary>
 * Put one around the whole app and one around each page. resetKey: when it changes (the person goes to another
 * page) the boundary tries again by itself. fallback: a node, or ({ error, reset }) => node. onError(error, info).
 * It catches what breaks while drawing; clicks and requests are caught by startErrorReports.
 */
export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) { return { error: error ?? new Error('Unknown error') }; }

  componentDidCatch(error, info) {
    reportError(error, { where: this.props.where || 'page' });
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    const { children, fallback, title = 'This part stopped working', body = 'It’s been reported. Try again, or reload the page.', compact } = this.props;
    if (!error) return children ?? null;
    if (typeof fallback === 'function') return fallback({ error, reset: this.reset });
    if (fallback !== undefined) return fallback;
    return (
      <EmptyState variant="error" compact={compact} title={title} body={body} onRetry={this.reset}
        action={<Button variant="ghost" size="sm" onClick={() => window.location.reload()}>Reload</Button>} />
    );
  }
}
