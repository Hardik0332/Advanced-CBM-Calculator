/** Tells someone who used the app before Basic existed where the other features are. */
const ModeIntro = ({ setAppMode }) => (
  <div
    id="mode-intro"
    role="status"
    className="mb-5 p-3 sm:px-4 rounded-xl flex flex-wrap items-center justify-between gap-3 bg-accent-50 dark:bg-accent-900/30 border border-accent-200 dark:border-accent-800"
  >
    <p className="text-sm text-surface-700 dark:text-surface-200 min-w-0">
      <strong>Looking for labels, invoices, email or costs?</strong> They are in Advanced now. Your
      shipments and products are the same in both.
    </p>
    <div className="flex items-center gap-2 flex-shrink-0">
      <button
        type="button"
        onClick={() => setAppMode('advanced')}
        className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700"
      >
        Switch to Advanced
      </button>
      <button
        type="button"
        onClick={() => setAppMode('basic')}
        className="px-3 py-1.5 rounded-lg text-xs font-bold text-surface-700 dark:text-surface-200 bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 hover:bg-surface-100 dark:hover:bg-surface-700"
      >
        Stay in Basic
      </button>
    </div>
  </div>
);

export default ModeIntro;
