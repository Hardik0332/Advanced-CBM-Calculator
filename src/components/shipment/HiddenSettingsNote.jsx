/** Basic hides some settings. When one is in use, say so instead of leaving an odd number. */
import { hiddenSettings } from '../../utils/basicMode';

const HiddenSettingsNote = ({ onOpenAdvanced, ...settings }) => {
  const used = hiddenSettings(settings);
  if (used.length === 0) return null;
  return (
    <div id="hidden-settings" className="p-3 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
      <p className="min-w-0">
        This shipment also uses settings from Advanced: <strong>{used.join(', ')}</strong>.
      </p>
      <button type="button" onClick={onOpenAdvanced} className="font-bold underline underline-offset-2 flex-shrink-0">
        Open Advanced
      </button>
    </div>
  );
};

export default HiddenSettingsNote;
