/**
 * Root — the app, or the page for a shared link, depending on the address.
 *
 * Decided once per page load. Going from one to the other reloads, so the two never share
 * memory and anything unsaved in the app is written first, as on any reload.
 */
import { Component, Suspense, lazy, useEffect, useState } from 'react';
import App from './App';
import ErrorBoundary from './components/ui/ErrorBoundary';
import { isShareHash } from './utils/shareLink';

const SharedShipment = lazy(() => import('./components/shared/SharedShipment'));

/** A crash here is the link's fault, not the reader's data, so it must not reach the app's
    recovery screen and its "Reset everything". Plain, as it may be the styling that failed. */
class LinkBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('Shared link failed:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="min-h-screen flex items-center justify-center p-6 bg-surface-50 dark:bg-surface-900">
        <div className="max-w-md space-y-3 text-sm text-surface-700 dark:text-surface-200">
          <h1 className="text-lg font-bold">This link can’t be opened</h1>
          <p>Check your connection and try again, or ask the sender for a new link.</p>
          <a href={window.location.pathname} className="inline-block px-4 py-2 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700">
            Open the calculator
          </a>
        </div>
      </div>
    );
  }
}

const Root = () => {
  const [hash] = useState(() => window.location.hash);
  const shared = isShareHash(hash);

  useEffect(() => {
    const onHash = () => {
      if (shared || isShareHash(window.location.hash)) window.location.reload();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [shared]);

  return shared ? (
    <LinkBoundary>
      <Suspense fallback={null}>
        <SharedShipment hash={hash} />
      </Suspense>
    </LinkBoundary>
  ) : (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
};

export default Root;
