/**
 * ShortcutsModal — the keyboard shortcut cheatsheet, opened with `?`.
 */
import Modal from '../ui/Modal';
import { SHORTCUTS, formatShortcut } from '../../hooks/useKeyboardShortcuts';

const ShortcutsModal = ({ isOpen, onClose }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="Keyboard shortcuts" size="sm">
    <dl className="pt-4 space-y-2.5">
      {SHORTCUTS.map(({ keys, label }) => (
        <div key={label} className="flex items-center justify-between gap-4">
          <dt className="text-sm text-surface-700 dark:text-surface-200">{label}</dt>
          <dd className="flex items-center gap-1.5 flex-shrink-0">
            {keys.map((combo) => (
              <kbd
                key={combo}
                className="px-2 py-1 rounded-md text-[11px] font-mono font-bold text-surface-700 dark:text-surface-200 bg-surface-100 dark:bg-surface-700 border border-surface-200 dark:border-surface-700"
              >
                {formatShortcut(combo)}
              </kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  </Modal>
);

export default ShortcutsModal;
