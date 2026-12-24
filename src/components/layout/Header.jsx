/**
 * Header — Top bar with title, company profile and theme toggle.
 */
import { SunIcon, MoonIcon, MonitorIcon, FileDocIcon, BackupIcon } from '../icons/Icons';

/* ── Theme Toggle sub-component ── */
const ThemeToggle = ({ mode, setTheme }) => {
  const options = [
    { key: 'light', icon: <SunIcon />, label: 'Light' },
    { key: 'system', icon: <MonitorIcon />, label: 'System' },
    { key: 'dark', icon: <MoonIcon />, label: 'Dark' },
  ];

  return (
    <div
      id="theme-toggle"
      className="flex items-center bg-surface-100 dark:bg-surface-800 rounded-lg p-0.5 gap-0.5 border border-surface-200 dark:border-surface-700"
      role="group"
      aria-label="Theme selection"
    >
      {options.map((o) => (
        <button
          key={o.key}
          id={`theme-${o.key}`}
          onClick={() => setTheme(o.key)}
          title={o.label}
          aria-pressed={mode === o.key}
          className={`relative flex items-center justify-center w-7 sm:w-8 h-7 rounded-md text-xs font-medium transition-all duration-200 ease-out
            ${
              mode === o.key
                ? 'bg-white dark:bg-surface-700 text-accent-600 dark:text-accent-300 shadow-panel'
                : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200'
            }`}
        >
          {o.icon}
        </button>
      ))}
    </div>
  );
};

/* ── Basic / Advanced ── */
const ModeToggle = ({ appMode, setAppMode }) => (
  <div
    id="app-mode-toggle"
    role="group"
    aria-label="Basic or Advanced"
    className="order-last lg:order-none w-full lg:w-auto lg:ml-auto flex p-0.5 gap-0.5 rounded-lg bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700"
  >
    {[
      ['basic', 'Basic', 'The simple calculator'],
      ['advanced', 'Advanced', 'Every feature: documents, labels, email, costs and carrier rules'],
    ].map(([key, label, title]) => (
      <button
        key={key}
        id={`mode-${key}`}
        type="button"
        title={title}
        aria-pressed={appMode === key}
        onClick={() => appMode !== key && setAppMode(key)}
        className={`flex-1 lg:flex-none px-4 h-8 lg:h-7 rounded-md text-xs font-bold ${
          appMode === key
            ? 'bg-accent-600 text-white shadow-panel'
            : 'text-surface-600 dark:text-surface-300 hover:text-surface-800 dark:hover:text-surface-50'
        }`}
      >
        {label}
      </button>
    ))}
  </div>
);

/* ── Header component ── */
const Header = ({ mode, setTheme, onOpenProfile, onOpenBackup, onOpenShortcuts, appMode, setAppMode }) => (
  <header className="mb-6 sm:mb-8">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3 sm:gap-x-4">
      <div className="flex-1 lg:flex-none flex items-center gap-2 sm:gap-3 min-w-0">
        <img
          src="/favicon.svg"
          alt="CBM Calculator logo"
          width="40"
          height="40"
          className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg flex-shrink-0"
        />
        <div className="min-w-0">
          <h1 className="text-lg leading-tight sm:leading-normal sm:text-2xl lg:text-[1.7rem] font-bold text-surface-900 dark:text-surface-50 tracking-tight sm:truncate">
            CBM Calculator
          </h1>
          <p className="text-surface-600 dark:text-surface-300 text-xs sm:text-sm mt-0.5 hidden sm:block">
            Shipping volume &amp; weight management dashboard
          </p>
        </div>
      </div>
      <ModeToggle appMode={appMode} setAppMode={setAppMode} />
      <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
        {appMode !== 'basic' && <>
        {/* The letterhead behind every exported document. Reachable from the header
            because it is set once and then wanted from anywhere, not owned by any
            one panel. */}
        <button
          type="button"
          id="company-profile-btn"
          onClick={onOpenProfile}
          title="Company profile"
          aria-label="Edit company profile"
          className="flex items-center gap-1.5 px-2.5 h-7 rounded-lg text-xs font-medium
                     text-surface-500 dark:text-surface-400 bg-surface-100 dark:bg-surface-800
                     border border-surface-200 dark:border-surface-700
                     hover:text-accent-600 dark:hover:text-accent-300
                     hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors"
        >
          <FileDocIcon />
          <span className="hidden sm:inline">Profile</span>
        </button>
        <button
          type="button"
          id="backup-btn"
          onClick={onOpenBackup}
          title="Back up or restore your data"
          aria-label="Back up or restore your data"
          className="flex items-center gap-1.5 px-2.5 h-7 rounded-lg text-xs font-medium
                     text-surface-500 dark:text-surface-400 bg-surface-100 dark:bg-surface-800
                     border border-surface-200 dark:border-surface-700
                     hover:text-accent-600 dark:hover:text-accent-300
                     hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors"
        >
          <BackupIcon />
          <span className="hidden sm:inline">Backup</span>
        </button>
        {/* Hidden on phones, where there is no keyboard to use them with. */}
        <button
          type="button"
          id="shortcuts-btn"
          onClick={onOpenShortcuts}
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard shortcuts"
          className="hidden sm:flex items-center justify-center w-7 h-7 rounded-lg text-xs font-bold
                     text-surface-500 dark:text-surface-400 bg-surface-100 dark:bg-surface-800
                     border border-surface-200 dark:border-surface-700
                     hover:text-accent-600 dark:hover:text-accent-300
                     hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors"
        >
          ?
        </button>
        </>}
        <ThemeToggle mode={mode} setTheme={setTheme} />
      </div>
    </div>
  </header>
);

export default Header;
