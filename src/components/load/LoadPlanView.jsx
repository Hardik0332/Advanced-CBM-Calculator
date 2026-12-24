/**
 * LoadPlanView — does the shipment really fit, and how is it loaded?
 *
 * The volume bars on the main screen compare totals. This shows every carton in its place,
 * lets the rules for each product be set, and walks through the loading order step by step.
 *
 * Shown in `LoadPlanModal`, and with `readOnly` on the page a shared link opens: there the
 * reader sees what the sender set, and nothing that looks like it could be changed.
 * `basic` leaves out pallets, custom sizes, the loading steps and the balance figures.
 */
import { useMemo, useRef, useState } from 'react';
import LoadCanvas from './LoadCanvas';
import { WarningIcon } from '../icons/Icons';
import { CONTAINERS, CUSTOM_CONTAINER } from '../../utils/calculations';
import { BASIC_CONTAINERS } from '../../utils/basicMode';
import { PALLETS, buildLoadPlan, containerContents } from '../../utils/loadPlan';
import { downloadBlob, exportFileName } from '../../utils/export/files';

/* Eight colours that stay apart for colour-blind readers too. Products past the eighth
   share a grey rather than repeat one: two products in the same blue would be read as
   one. Any product can be singled out by choosing it in the list. */
const COLORS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
const OTHER = '#9a928a';

const REASONS = {
  dims: 'no dimensions entered, only a CBM',
  size: 'does not fit inside or through the doors',
  weight: 'one carton is over the weight limit',
  pallet: 'larger than the pallet',
  limit: 'more than 50 containers',
};

const fieldClass =
  'w-full bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-700 rounded-lg px-2 py-1.5 text-xs font-medium text-surface-800 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-accent-500/40';
const labelClass = 'block text-[11px] font-bold text-surface-600 dark:text-surface-300 mb-1';
const chip =
  'px-2.5 py-1 rounded-lg text-xs font-bold border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 bg-white/90 dark:bg-surface-800/90 hover:bg-surface-100 dark:hover:bg-surface-700';

const n = (v) => Math.round(v).toLocaleString();
const metres = (cm) => `${(cm / 100).toFixed(2)} m`;
const many = (count, word) => `${n(count)} ${word}${count === 1 ? '' : 's'}`;

const NumberField = ({ id, label, value, onChange }) => (
  <div>
    <label htmlFor={id} className={labelClass}>{label}</label>
    <input id={id} type="number" min="0" step="any" value={value || ''} onChange={(e) => onChange(e.target.value)} className={fieldClass} />
  </div>
);

const Toggle = ({ id, checked, onChange, children }) => (
  <label htmlFor={id} className="flex items-center gap-1.5 text-[11px] text-surface-700 dark:text-surface-200 cursor-pointer">
    <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="w-3.5 h-3.5 accent-accent-600" />
    {children}
  </label>
);

/** The answer, in one sentence. */
const Verdict = ({ plan, estimate, label }) => {
  // Cartons without a size are listed below; they say nothing about whether the rest fit.
  const missing = plan.leftOut.filter((l) => l.reason !== 'dims').reduce((sum, l) => sum + l.qty, 0);
  const unsized = plan.leftOut.some((l) => l.reason === 'dims');
  const boxes = plan.containers.length;
  if (boxes === 0) {
    return <p className="text-base font-bold text-rose-600 dark:text-rose-400">Nothing could be placed in a {label}.</p>;
  }
  return (
    <div>
      <p className="text-base font-bold text-surface-900 dark:text-surface-50">
        {missing > 0
          ? `${n(plan.cartons)} of ${n(plan.cartons + missing)} cartons placed in ${boxes} × ${label}`
          : `All ${n(plan.cartons)} cartons${unsized ? ' with sizes' : ''} fit in ${boxes} × ${label}`}
        {plan.palletCount > 0 && `, on ${many(plan.palletCount, 'pallet')}`}
      </p>
      {boxes > estimate && estimate > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
          By total volume and weight it looked like {estimate}.{' '}
          {plan.palletCount > 0
            ? 'Pallets leave more space unused than loose cartons.'
            : 'The carton sizes need more space than that.'}
        </p>
      )}
    </div>
  );
};

const LoadPlanView = ({
  shipment, container, containerType, setContainerType, customContainer,
  updateCustomContainer, payloadKg, estimate, loading, updateLoading, setItemLoading, poNumber,
  readOnly = false, basic = false, budgetMs,
}) => {
  const sceneRef = useRef(null);
  const [index, setIndex] = useState(0);
  const [stepChoice, setStepChoice] = useState(null); // null: everything loaded
  const [picked, setPicked] = useState(null);
  const [dark] = useState(() => document.documentElement.classList.contains('dark'));

  const plan = useMemo(
    () => buildLoadPlan({ items: shipment, container, payloadKg, loading, budgetMs }),
    [shipment, container, payloadKg, loading, budgetMs]
  );

  /* A new plan makes the old step and container meaningless. */
  const [seenPlan, setSeenPlan] = useState(plan);
  if (seenPlan !== plan) {
    setSeenPlan(plan);
    setStepChoice(null);
    if (index >= (plan?.containers.length || 1)) setIndex(0);
  }

  const colors = useMemo(() => {
    const set = dark ? COLORS.dark : COLORS.light;
    return new Map((plan?.types || []).map((t, i) => [t.key, set[i] ?? OTHER]));
  }, [plan, dark]);

  const shown = plan?.containers[index] ? index : 0;
  const current = plan?.containers[shown];
  const contents = useMemo(
    () => (plan?.containers[shown] ? containerContents(plan, shown) : null),
    [plan, shown]
  );

  const steps = current?.blocks.length || 0;
  const step = Math.min(stepChoice ?? steps, steps);
  const block = step > 0 && step <= steps ? current.blocks[step - 1] : null;
  const nameOf = new Map((plan?.types || []).map((t) => [t.key, t.name]));
  const names = new Set(shipment.map((i) => i.id));
  const highlighted = picked && names.has(picked) ? picked : null;
  const label = container?.short || 'container';
  const custom = containerType === CUSTOM_CONTAINER;

  const describe = (b) => {
    const pallet = plan.palletTypes.get(b.key);
    if (!pallet) return `${n(b.count)} × ${nameOf.get(b.key)}`;
    const inside = [...new Set(pallet.contents.blocks.map((c) => nameOf.get(c.key)))];
    return `${many(b.count, 'pallet')} of ${inside.slice(0, 2).join(', ')}${inside.length > 2 ? ` +${inside.length - 2} more` : ''}`;
  };

  const savePicture = async () => {
    const blob = await sceneRef.current?.picture();
    if (blob) downloadBlob(blob, exportFileName(`load-plan-${shown + 1}`, poNumber, 'png'));
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* ── Picture ── */}
      <div className="space-y-3 min-w-0">
        {plan && <Verdict plan={plan} estimate={readOnly ? 0 : estimate} label={label} />}

        {plan?.containers.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Containers">
            {plan.containers.map((c, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={i === shown}
                onClick={() => { setIndex(i); setStepChoice(null); }}
                className={`${chip} ${i === shown ? 'border-accent-500 text-accent-700 dark:text-accent-300' : ''}`}
              >
                {i + 1} <span className="font-medium">({Math.round(c.fillPct)}%)</span>
              </button>
            ))}
          </div>
        )}

        <div className="relative h-[300px] sm:h-[400px] rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 overflow-hidden">
          {contents ? (
            <>
              <LoadCanvas
                ref={sceneRef}
                plan={plan}
                contents={contents}
                colors={colors}
                step={step}
                highlighted={highlighted}
                onPick={(c) => setPicked(c?.key ?? null)}
                label={`${label} ${shown + 1}, ${Math.round(current.fillPct)}% full`}
              />
              <div className="absolute top-2 left-2 flex gap-1.5">
                {[['corner', '3D'], ['side', 'Side'], ['top', 'Top'], ['doors', 'Doors']].map(([key, text]) => (
                  <button key={key} type="button" onClick={() => sceneRef.current?.view(key)} className={chip}>{text}</button>
                ))}
              </div>
              {!basic && <button type="button" onClick={savePicture} className={`${chip} absolute top-2 right-2`}>Save picture</button>}
            </>
          ) : (
            <p className="h-full flex items-center justify-center p-6 text-center text-sm text-surface-500 dark:text-surface-300">
              {plan ? 'Nothing to show.' : custom ? 'Enter the inside length, width and height to see the load.' : 'Choose a container to see the load.'}
            </p>
          )}
        </div>

        {current && (
          <>
            {!basic && <div>
              <label htmlFor="load-step" className="flex justify-between gap-3 text-xs text-surface-600 dark:text-surface-300">
                <span className="font-bold flex-shrink-0">
                  {step === 0 ? 'Empty' : `Step ${step} of ${steps}`}
                </span>
                <span className="truncate">{block ? `Load ${describe(block)}` : 'Move the slider to load the container'}</span>
              </label>
              <input
                id="load-step"
                type="range"
                min="0"
                max={steps}
                value={step}
                onChange={(e) => setStepChoice(Number(e.target.value))}
                className="w-full accent-accent-600"
              />
            </div>}

            <dl className={`grid grid-cols-2 ${basic ? '' : 'sm:grid-cols-4'} gap-2 text-center`}>
              {[
                ['Filled', `${Math.round(current.fillPct)}%`],
                ['Weight', current.weight > 0 ? `${n(current.weight)} kg${payloadKg > 0 ? ` (${Math.round((current.weight / payloadKg) * 100)}%)` : ''}` : 'Not entered'],
                !basic && ['Free at doors', metres(current.freeLength)],
                !basic && ['Weight balance', current.backShare === null ? 'No weights' : `${Math.round(current.backShare * 100)} back / ${Math.round((1 - current.backShare) * 100)} doors`],
              ].filter(Boolean).map(([term, value]) => (
                <div key={term} className="p-2 rounded-lg bg-surface-50 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
                  <dt className="text-[11px] text-surface-500 dark:text-surface-300">{term}</dt>
                  <dd className="text-sm font-bold text-surface-800 dark:text-surface-50">{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}

        {plan?.leftOut.length > 0 && (
          <div className="flex items-start gap-2 p-3 rounded-xl text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
            <span className="flex-shrink-0"><WarningIcon /></span>
            <ul className="space-y-0.5 min-w-0">
              {plan.leftOut.map((l, i) => (
                <li key={i}><strong>{n(l.qty)} × {l.name}</strong> left out: {REASONS[l.reason]}</li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-[11px] text-surface-500 dark:text-surface-400">
          Drag to turn, scroll or pinch to zoom, tap a carton to find its product. Heavier cartons are
          never placed on lighter ones. Sizes are taken as exact, so leave a little spare for bulging.
        </p>
      </div>

      {/* ── Settings ── */}
      <div className="space-y-4 min-w-0">
        {!readOnly && <>
        <div>
          <label htmlFor="load-container" className={labelClass}>Container</label>
          <select id="load-container" value={containerType} onChange={(e) => setContainerType(e.target.value)} className={fieldClass}>
            {!CONTAINERS[containerType] && !custom && <option value={containerType}>Choose…</option>}
            {Object.entries(CONTAINERS).filter(([key]) => !basic || key === containerType || BASIC_CONTAINERS.includes(key)).map(([key, c]) => (
              <option key={key} value={key}>{c.label.replace(' (Usable)', '')}</option>
            ))}
            {(!basic || custom) && <option value={CUSTOM_CONTAINER}>Custom container or truck…</option>}
          </select>
        </div>
        {custom && !basic && (
          <div className="grid grid-cols-3 gap-2">
            {[['lengthCm', 'Length, cm'], ['widthCm', 'Width, cm'], ['heightCm', 'Height, cm']].map(([field, text]) => (
              <NumberField key={field} id={`load-${field}`} label={text} value={customContainer?.[field]} onChange={(v) => updateCustomContainer(field, v)} />
            ))}
          </div>
        )}

        {basic && loading.pallet && (
          <p className="text-xs text-surface-600 dark:text-surface-300">Loaded on pallets, as set in Advanced.</p>
        )}
        {!basic && <div>
          <label htmlFor="load-pallet" className={labelClass}>Load as</label>
          <select id="load-pallet" value={loading.pallet} onChange={(e) => updateLoading('pallet', e.target.value)} className={fieldClass}>
            <option value="">Loose cartons</option>
            {Object.entries(PALLETS).map(([key, p]) => (
              <option key={key} value={key}>Pallets: {p.label}</option>
            ))}
          </select>
        </div>}
        {!basic && loading.pallet && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <NumberField id="load-pallet-height" label="Max height, cm" value={loading.palletHeightCm} onChange={(v) => updateLoading('palletHeightCm', v)} />
              <NumberField id="load-pallet-weight" label="Max load, kg" value={loading.palletMaxKg} onChange={(v) => updateLoading('palletMaxKg', v)} />
            </div>
            <Toggle id="load-stack-pallets" checked={loading.stackPallets} onChange={(v) => updateLoading('stackPallets', v)}>
              Pallets may be stacked
            </Toggle>
            {plan?.palletRoom > 0 && (
              <p className="text-[11px] text-surface-600 dark:text-surface-300">
                Room for {many(plan.palletRoom, 'more pallet')}{plan.containers.length > 1 ? ' in the last container' : ''}.
              </p>
            )}
          </div>
        )}
        </>}

        <div>
          <p className={labelClass}>Products</p>
          <ul className="space-y-2 lg:max-h-[420px] overflow-y-auto pr-1">
            {shipment.map((item) => {
              const here = current?.counts.get(item.id) || 0;
              // Worked out for the last container, the only one with room by design.
              const more = shown === plan?.containers.length - 1 ? plan.room.get(item.id) : 0;
              const active = highlighted === item.id;
              return (
                <li key={item.id} className={`p-2 rounded-lg border ${active ? 'border-accent-500 bg-accent-50 dark:bg-accent-900/25' : 'border-surface-200 dark:border-surface-700'}`}>
                  <button type="button" aria-pressed={active} onClick={() => setPicked(active ? null : item.id)} className="w-full flex items-start gap-2 text-left">
                    <span className="mt-0.5 w-3.5 h-3.5 rounded flex-shrink-0 border border-black/20" style={{ background: colors.get(item.id) || 'transparent' }} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-surface-800 dark:text-surface-50 truncate">{item.name}</span>
                      <span className="block text-[11px] text-surface-500 dark:text-surface-300">
                        {n(here)} of {n(item.quantity)} {plan?.containers.length > 1 ? 'in this container' : 'loaded'}
                        {more > 0 && `, room for ${n(more)} more`}
                      </span>
                    </span>
                  </button>
                  {readOnly && (item.canTilt || item.noStack) && (
                    <p className="mt-1 pl-[22px] text-[11px] text-surface-600 dark:text-surface-300">
                      {[item.canTilt && 'May be turned on its side', item.noStack && 'Nothing on top'].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {!readOnly && colors.has(item.id) && <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5 pl-[22px]">
                    <Toggle id={`upright-${item.id}`} checked={item.canTilt !== true} onChange={(v) => setItemLoading(item.id, 'canTilt', !v)}>
                      This side up
                    </Toggle>
                    <Toggle id={`nostack-${item.id}`} checked={item.noStack === true} onChange={(v) => setItemLoading(item.id, 'noStack', v)}>
                      Nothing on top
                    </Toggle>
                  </div>}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
};

export default LoadPlanView;
