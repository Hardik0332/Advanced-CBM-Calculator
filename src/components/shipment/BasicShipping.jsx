/**
 * BasicShipping — how the shipment is charged, as one answer.
 *
 * The detailed version (divisors, round-ups, workings) is Advanced's freight card. Both
 * read the same `freight` result.
 */
import { BASIC_MODES, basicModeOf, pickBasicMode, shippingAnswer } from '../../utils/basicMode';

const BasicShipping = ({ freight, realFit, freightMode, setFreightMode }) => {
  const picked = basicModeOf(freightMode);
  const answer = shippingAnswer(freight, realFit);
  return (
    <div className="p-3 rounded-xl bg-surface-50 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <span id="basic-shipping-label" className="text-[10px] uppercase tracking-widest font-bold text-surface-500 dark:text-surface-300">
          Shipping by
        </span>
        <div role="group" aria-labelledby="basic-shipping-label" className="flex items-center bg-surface-200 dark:bg-surface-700 rounded-lg p-0.5 gap-0.5">
          {BASIC_MODES.map(({ key, label, icon }) => (
            <button
              key={key}
              id={`ship-by-${key}`}
              type="button"
              aria-pressed={picked === key}
              onClick={() => setFreightMode(pickBasicMode(key, freightMode))}
              className={`px-3 py-1.5 rounded-md text-xs font-bold whitespace-nowrap ${picked === key
                ? 'bg-white dark:bg-surface-800 text-accent-600 dark:text-accent-300 shadow-sm'
                : 'text-surface-600 dark:text-surface-300'
                }`}
            >
              <span aria-hidden="true">{icon}</span> {label}
            </button>
          ))}
        </div>
      </div>
      <div className="text-center rounded-lg p-3 bg-accent-50 dark:bg-accent-900/30 border border-accent-200 dark:border-accent-700">
        <p className="text-[11px] font-bold text-accent-700 dark:text-accent-300">You are charged for</p>
        <p id="shipping-answer" className="text-xl font-mono font-bold text-accent-700 dark:text-accent-300 break-words">{answer.headline}</p>
        <p className="text-xs text-surface-600 dark:text-surface-300 mt-1">{answer.why}</p>
      </div>
    </div>
  );
};

export default BasicShipping;
