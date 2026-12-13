/**
 * AppUpdate — registers the offline copy of the app and offers new versions.
 *
 * A new version is downloaded in the background and then waits. It is never applied on
 * its own: that means a reload, and nobody wants one halfway through a shipment.
 */
import { useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/** An installed app can stay open for days, so ask for updates without a reload. */
const CHECK_EVERY_MS = 60 * 60 * 1000;

const AppUpdate = () => {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) {
        // Fails harmlessly when offline; the next check tries again.
        setInterval(() => registration.update().catch(() => {}), CHECK_EVERY_MS);
      }
    },
  });

  useEffect(() => {
    if (!offlineReady) return undefined;
    const timer = setTimeout(() => setOfflineReady(false), 5000);
    return () => clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

  if (!offlineReady && !needRefresh) return null;

  return (
    <div className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:right-4 z-40 fade-in">
      <div
        role="status"
        className="flex items-center gap-3 px-4 py-3 rounded-xl bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 shadow-pop dark:shadow-pop-dark"
      >
        <p className="flex-1 text-sm font-bold text-surface-800 dark:text-surface-50">
          {needRefresh ? 'A new version is ready' : 'Ready to work offline'}
        </p>
        {needRefresh && (
          <>
            <button
              type="button"
              onClick={() => setNeedRefresh(false)}
              className="px-2 py-1.5 rounded-lg text-xs font-bold text-surface-500 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700"
            >
              Later
            </button>
            <button
              type="button"
              onClick={() => updateServiceWorker(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700"
            >
              Reload
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default AppUpdate;
