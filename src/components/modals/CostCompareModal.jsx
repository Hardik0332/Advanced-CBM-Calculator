/**
 * CostCompareModal — what this shipment costs by full container, LCL, air and courier.
 *
 * The rates are the user's own and are saved with the shipment, because a quote belongs to
 * a route. `utils/costCompare.js` does the sums.
 */
import { useMemo, useState } from 'react';
import Modal from '../ui/Modal';
import { CheckCircleIcon, ClipboardIcon, ScaleIcon, WarningIcon } from '../icons/Icons';
import { CONTAINERS, CUSTOM_CONTAINER, resolveContainer } from '../../utils/calculations';
import {
  COST_MODES, comparisonText, compareCosts, costPerProduct, formatMoney, formatUnitMoney,
  hasRates, measureForCosts,
} from '../../utils/costCompare';
import { fmtNum } from '../../utils/freight';
import { CURRENCY_OPTIONS } from '../../utils/numberToWords';

const fieldClass =
  'w-full bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-700 rounded-lg px-2 py-1.5 text-xs font-medium text-surface-800 dark:text-surface-100 placeholder-surface-400 focus:outline-none focus:ring-2 focus:ring-accent-500/40';
const labelClass = 'block text-[11px] font-semibold text-surface-600 dark:text-surface-300 mb-1';
const cardClass = 'rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800/60';
const buttonClass =
  'inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 bg-white dark:bg-surface-800 hover:bg-surface-100 dark:hover:bg-surface-700';

const Field = ({ id, label, value, onChange, placeholder = '' }) => (
  <div className="min-w-0 flex flex-col justify-end">
    <label htmlFor={id} className={labelClass}>{label}</label>
    <input
      id={id} type="number" min="0" step="any" inputMode="decimal"
      value={value} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)} className={fieldClass}
    />
  </div>
);

/** One way of shipping: what it is billed on, and the rates for it. */
const RateCard = ({ mode, billed, fields, costs, set, children }) => (
  <fieldset className={`${cardClass} p-3 min-w-0`}>
    <legend className="sr-only">{COST_MODES[mode].label}</legend>
    <div className="flex items-baseline justify-between gap-2 mb-2" aria-hidden="true">
      <span className="text-xs font-bold text-surface-800 dark:text-surface-50">{COST_MODES[mode].label}</span>
      <span className="text-[11px] text-surface-500 dark:text-surface-300 text-right">{billed}</span>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {fields.map(([field, label, placeholder]) => (
        <Field
          key={field} id={`cost-${mode}-${field}`} label={label} placeholder={placeholder}
          value={costs[mode][field]} onChange={(v) => set(mode, field, v)}
        />
      ))}
    </div>
    {children}
  </fieldset>
);

/** One priced way of shipping. Choosing it shows how the price is made up. */
const OptionRow = ({ option, currency, dearest, cheapest, alone, isFastest, active, inUse, onPick }) => {
  const extra = option.total - cheapest.total;
  return (
    <li>
      <button
        type="button"
        aria-pressed={active}
        onClick={onPick}
        className={`w-full text-left p-3 rounded-xl border ${active
          ? 'border-accent-500 bg-accent-50 dark:bg-accent-900/25'
          : 'border-surface-200 dark:border-surface-700 hover:border-surface-300 dark:hover:border-surface-600'}`}
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-sm font-bold text-surface-900 dark:text-surface-50">{option.title}</span>
            <span className="block text-[11px] text-surface-500 dark:text-surface-300">
              Billed: {option.billed}
              {option.days > 0 && ` · ${fmtNum(option.days, 0)} days`}
            </span>
          </span>
          <span className="text-right flex-shrink-0">
            <span className="block text-sm font-bold text-surface-900 dark:text-surface-50 tabular-nums">{formatMoney(option.total, currency)}</span>
            <span className="block text-[11px] text-surface-500 dark:text-surface-300 tabular-nums">
              {formatUnitMoney(option.perPiece, currency)} per piece
            </span>
          </span>
        </span>
        {!alone && <span className="block h-1.5 mt-2 rounded-full bg-surface-200 dark:bg-surface-700 overflow-hidden" aria-hidden="true">
          <span className="block h-full rounded-full bg-accent-600" style={{ width: `${dearest > 0 ? Math.max(1, (option.total / dearest) * 100) : 0}%` }} />
        </span>}
        <span className="flex flex-wrap gap-x-3 mt-1.5 text-[11px] font-semibold">
          {alone ? null : option === cheapest
            ? <span className="text-accent-700 dark:text-accent-300">Cheapest</span>
            : <span className="text-surface-600 dark:text-surface-300">{formatMoney(extra, currency)} more</span>}
          {isFastest && <span className="text-surface-700 dark:text-surface-200">Fastest</span>}
          {inUse && <span className="text-surface-700 dark:text-surface-200">Chosen for this shipment</span>}
        </span>
      </button>
    </li>
  );
};

/** How the chosen price is made up, and what it adds to each product. */
const Breakdown = ({ measured, option, currency, inUse, onUse }) => (
  <div className={`${cardClass} p-3 space-y-3`}>
    <div className="flex items-center justify-between gap-3">
      <h4 className="text-xs font-bold text-surface-800 dark:text-surface-50">{option.title}</h4>
      {/* A shipment has one container size, so a mix of two cannot be set on it. */}
      {!inUse && !(option.boxes?.length > 1) && <button type="button" onClick={() => onUse(option)} className={buttonClass}>Use for this shipment</button>}
    </div>
    <dl className="text-xs space-y-1">
      {option.parts.map((p) => (
        <div key={p.label} className="flex justify-between gap-3">
          <dt className="text-surface-600 dark:text-surface-300">{p.label}</dt>
          <dd className="tabular-nums text-surface-800 dark:text-surface-100">{formatMoney(p.amount, currency)}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 pt-1 border-t border-surface-200 dark:border-surface-700 font-bold text-surface-900 dark:text-surface-50">
        <dt>Total</dt>
        <dd className="tabular-nums">{formatMoney(option.total, currency)}</dd>
      </div>
    </dl>
    <div className="overflow-auto max-h-60">
      <table className="w-full text-xs">
        <caption className="text-left text-[11px] text-surface-500 dark:text-surface-300 pb-1">
          Shared between products by {option.basis === 'gross' ? 'weight' : 'volume'}
        </caption>
        <thead>
          <tr className="text-[11px] text-surface-500 dark:text-surface-300">
            <th scope="col" className="text-left font-semibold py-1">Product</th>
            <th scope="col" className="text-right font-semibold py-1 pl-3">Cost</th>
            <th scope="col" className="text-right font-semibold py-1 pl-3">Per piece</th>
          </tr>
        </thead>
        <tbody className="text-surface-800 dark:text-surface-100">
          {costPerProduct(measured, option).map((l) => (
            <tr key={l.id} className="border-t border-surface-200 dark:border-surface-700">
              <th scope="row" className="text-left font-medium py-1 break-words">{l.name}</th>
              <td className="text-right py-1 pl-3 tabular-nums whitespace-nowrap">{formatMoney(l.cost, currency)}</td>
              <td className="text-right py-1 pl-3 tabular-nums whitespace-nowrap font-bold">{formatUnitMoney(l.perPiece, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);

const CostCompareForm = ({
  onClose, shipment, totals, rules, loading, costs, setCosts, defaultCurrency, otherShipments, poNumber, onUse,
}) => {
  const [picked, setPicked] = useState(null);
  const [copied, setCopied] = useState(''); // '' | 'yes' | 'no'
  /* On a phone the two halves stack. Someone coming back wants the answer first; someone
     starting wants the rates. Settled on opening, so a field never moves while typing. */
  const [answerFirst] = useState(() => hasRates(costs));
  const currency = costs.currency || defaultCurrency;

  const { freightMode, containerType, customContainer, country, carrier, overrides } = rules;
  const measured = useMemo(
    () => measureForCosts({
      items: shipment, totals, loading,
      rules: { freightMode, containerType, customContainer, country, carrier, overrides },
    }),
    [shipment, totals, loading, freightMode, containerType, customContainer, country, carrier, overrides]
  );
  const result = useMemo(() => compareCosts(measured, costs, currency), [measured, costs, currency]);

  const set = (mode, field, value) => {
    setCopied('');
    setCosts((c) => ({ ...c, [mode]: { ...c[mode], [field]: value } }));
  };

  /* Rates entered before, on whichever shipment was changed last. */
  const previous = hasRates(costs)
    ? null
    : otherShipments.filter((s) => hasRates(s.meta?.costs)).sort((a, b) => b.updatedAt - a.updatedAt)[0];

  const { options, cheapest, fastest } = result;
  const option = options.find((o) => o.id === picked) || cheapest;
  const isInUse = (o) => o.mode === freightMode && (!o.container || (o.boxes.length === 1 && o.container === containerType));
  const next = options[1];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(comparisonText(measured, result, currency, poNumber));
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };

  const custom = resolveContainer(CUSTOM_CONTAINER, customContainer);
  const { ocean_lcl: lcl, air, courier } = measured.billed;
  const kg = (f) => `Bills ${fmtNum(f.chargeableBilled, f.chargeableBilled % 1 ? 1 : 0)} kg${f.basis === 'volumetric' ? ' (by volume)' : ''}`;
  const weightFields = [
    ['rate', 'Rate per kg'], ['min', 'Minimum or fixed price'], ['fuel', 'Fuel surcharge, %'],
    ['other', 'Other charges'], ['days', 'Days'],
  ];

  return (
    <Modal isOpen onClose={onClose} title="Compare shipping costs" icon={<ScaleIcon />} size="4xl" maxHeight="max-h-[95vh]" sheetOnMobile>
      <div className="pt-4 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-base font-bold text-surface-900 dark:text-surface-50">
              {!cheapest && 'Enter the rates you were quoted'}
              {cheapest && !next && `${cheapest.title} costs ${formatMoney(cheapest.total, currency)}`}
              {next && `${cheapest.title} is cheapest, by ${formatMoney(next.total - cheapest.total, currency)}`}
            </p>
            <p className="text-xs text-surface-600 dark:text-surface-300">
              {fmtNum(measured.cartons, 0)} cartons · {fmtNum(measured.cbm, 3)} m³ · {fmtNum(measured.grossKg)} kg.
              {' '}Fill in only the ways you want to compare.
            </p>
          </div>
          <div className="w-28">
            <label htmlFor="cost-currency" className={labelClass}>Currency</label>
            <select id="cost-currency" value={currency} onChange={(e) => setCosts((c) => ({ ...c, currency: e.target.value }))} className={fieldClass}>
              {[...new Set([currency, ...CURRENCY_OPTIONS])].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>

        {previous && (
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-accent-200 dark:border-accent-800 bg-accent-50 dark:bg-accent-900/30">
            <p className="text-xs text-surface-700 dark:text-surface-200 min-w-0 break-words">
              You entered rates on <strong>{previous.name}</strong>.
            </p>
            <button type="button" onClick={() => setCosts({ ...previous.meta.costs, currency: previous.meta.costs.currency || previous.meta.trade?.currency || currency })} className={buttonClass}>Use those rates</button>
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-[340px_minmax(0,1fr)] items-start">
          {/* ── Rates ── */}
          <div className="space-y-3 min-w-0">
            <RateCard
              mode="ocean_fcl" billed="Price per container" costs={costs} set={set}
              fields={[
                ...Object.entries(CONTAINERS).map(([key, c]) => [key, c.label.replace(' (Usable)', '')]),
                ...(custom || costs.ocean_fcl.custom ? [[CUSTOM_CONTAINER, custom?.label || 'Custom container']] : []),
                ['other', 'Other charges, in total'], ['days', 'Days'],
              ]}
            />
            <RateCard
              mode="ocean_lcl" billed={`Bills ${fmtNum(lcl.revenueTonsBilled)} W/M`} costs={costs} set={set}
              fields={[['rate', 'Rate per W/M (CBM or ton)'], ['min', 'Minimum W/M', '1'], ['other', 'Other charges'], ['days', 'Days']]}
            />
            <RateCard mode="air" billed={kg(air)} costs={costs} set={set} fields={weightFields} />
            <RateCard mode="courier" billed={kg(courier)} costs={costs} set={set} fields={weightFields} />
          </div>

          {/* ── Results ── */}
          <div className={`space-y-3 min-w-0 ${answerFirst ? 'order-first lg:order-none' : ''}`}>
            {options.length > 0 ? (
              <>
                <ul className="space-y-2" aria-label="Ways to ship, cheapest first">
                  {options.map((o) => (
                    <OptionRow
                      key={o.id} option={o} currency={currency} cheapest={cheapest} alone={options.length === 1}
                      dearest={options.at(-1).total} isFastest={o === fastest}
                      active={o === option} inUse={isInUse(o)} onPick={() => setPicked(o.id)}
                    />
                  ))}
                </ul>
                {result.breakEven && (
                  <p className="text-xs text-surface-700 dark:text-surface-200">
                    {result.breakEven.container} costs the same as LCL at about <strong>{fmtNum(result.breakEven.tons, 1)} W/M</strong>.
                    {' '}Below that LCL is cheaper, above it the full container is. This shipment is {fmtNum(lcl.revenueTonsBilled, 1)}.
                  </p>
                )}
                <Breakdown measured={measured} option={option} currency={currency} inUse={isInUse(option)} onUse={onUse} />
              </>
            ) : (
              <div className={`${cardClass} p-6 text-center text-sm text-surface-600 dark:text-surface-300`}>
                The comparison appears here, cheapest first, with the shipping cost per piece of each product.
              </div>
            )}

            {(result.refused.length > 0 || (options.length > 0 && result.warnings.length > 0)) && (
              <div className="flex items-start gap-2 p-3 rounded-xl text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                <span className="flex-shrink-0"><WarningIcon /></span>
                <ul className="space-y-0.5 min-w-0">
                  {result.refused.map((r) => <li key={r.id}><strong>{r.title}</strong> is left out: {r.reason}.</li>)}
                  {options.length > 0 && result.warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
              </div>
            )}

            {options.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={copy} className={buttonClass}>
                  {copied === 'yes' ? <CheckCircleIcon /> : <ClipboardIcon />} Copy as text
                </button>
                <span role="status" className="text-xs text-surface-600 dark:text-surface-300">
                  {copied === 'yes' && 'Copied'}
                  {copied === 'no' && 'Your browser blocked copying'}
                </span>
              </div>
            )}

            <p className="text-[11px] text-surface-500 dark:text-surface-400">
              Enter everything in one currency. To compare fairly, cover the same journey each time: a
              courier price is usually door to door, while sea and air rates often stop at the port, so add
              pickup, customs and delivery under “Other charges”. Containers are counted by placing your cartons.
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
};

/** Mounted only while open, so nothing is worked out until it is asked for. */
const CostCompareModal = ({ isOpen, ...rest }) => (isOpen ? <CostCompareForm {...rest} /> : null);

export default CostCompareModal;
