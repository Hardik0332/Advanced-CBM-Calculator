/**
 * LabelsModal — print a label for every carton of the open shipment.
 *
 * Paper, fields and barcode are remembered in this browser, since they follow the printer.
 * Handling marks are saved with the shipment, since they follow the goods.
 */
import { useMemo, useState } from 'react';
import Modal from '../ui/Modal';
import LabelPreview from './LabelPreview';
import { ArrowLeftIcon, ArrowRightIcon, TagIcon, WarningIcon } from '../icons/Icons';
import {
  FIELDS, HANDLING, LABEL_SIZES, MAX_LABELS, labelFor, labelNotes, normalizeLabels, numberCartons, perSheet,
} from '../../utils/labels/labels';
import { prepareExport } from '../../utils/exporting';
import { downloadBlob } from '../../utils/export/files';
import { readJSON, writeJSON } from '../../utils/storage';

const SETTINGS_KEY = 'cbm-labels';

const fieldClass =
  'w-full bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-700 rounded-lg px-2 py-1.5 text-xs font-medium text-surface-800 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-accent-500/40';
const labelClass = 'block text-[11px] font-bold text-surface-600 dark:text-surface-300 mb-1';
const stepClass =
  'p-2 rounded-lg border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-700 disabled:opacity-40';

const GROUPS = [...new Set(Object.values(LABEL_SIZES).map((s) => s.group))];
const many = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

const Check = ({ id, checked, onChange, children }) => (
  <label htmlFor={id} className="flex items-center gap-1.5 text-xs text-surface-700 dark:text-surface-200 cursor-pointer">
    <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="w-3.5 h-3.5 accent-accent-600" />
    {children}
  </label>
);

const LabelsForm = ({ onClose, exportArgs, handling, setHandling }) => {
  const [settings, setSettings] = useState(() => normalizeLabels(readJSON(SETTINGS_KEY)));
  const [which, setWhich] = useState('all'); // 'all', 'some', or a product's id
  const [range, setRange] = useState({ from: '1', to: '' });
  const [startAt, setStartAt] = useState(1);
  const [shown, setShown] = useState(0);
  const [state, setState] = useState({ busy: false, done: null, error: '' });

  const ctx = useMemo(() => prepareExport(exportArgs), [exportArgs]);
  const numbered = useMemo(() => numberCartons(ctx.records), [ctx]);
  const { total, runs } = numbered;

  const change = (patch) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    writeJSON(SETTINGS_KEY, next);
    setState({ busy: false, done: null, error: '' });
  };
  const clearResult = () => setState({ busy: false, done: null, error: '' });

  const run = runs.find((r) => r.record.id === which);
  const clamp = (v, fallback) => Math.min(total, Math.max(1, Math.floor(Number(v)) || fallback));
  let [from, to] = run ? [run.first, run.last] : [1, total];
  if (which === 'some') [from, to] = [clamp(range.from, 1), clamp(range.to, total)];
  const cartons = Math.max(0, to - from + 1);
  const count = cartons * settings.copies;

  const size = LABEL_SIZES[settings.size];
  const places = perSheet(size);
  const first = places > 1 && !size.cut ? Math.min(startAt, places) : 1;
  const sheets = Math.ceil((count + first - 1) / places);

  const current = Math.min(Math.max(from, from + shown), Math.max(from, to));
  const data = useMemo(
    () => (total > 0 ? labelFor(ctx, numbered, Math.min(current, total), settings, handling) : null),
    [ctx, numbered, current, total, settings, handling]
  );
  const notes = labelNotes(ctx, numbered, settings);
  const tooMany = count > MAX_LABELS;

  const download = async () => {
    setState({ busy: true, done: null, error: '' });
    try {
      const { makeLabels } = await import('../../utils/export/pdf/labels');
      const result = await makeLabels(ctx, { settings, handling, from, to, startAt: first });
      downloadBlob(result.blob, result.filename);
      setState({ busy: false, done: result, error: '' });
    } catch (err) {
      setState({ busy: false, done: null, error: err instanceof Error ? err.message : 'The labels could not be made.' });
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Carton labels" icon={<TagIcon />} size="4xl" maxHeight="max-h-[95vh]" sheetOnMobile>
      <div className="pt-4 grid gap-5 md:grid-cols-[minmax(0,1fr)_320px]">
        {/* ── Preview ── */}
        <div className="min-w-0 space-y-3">
          <div className="p-4 rounded-xl bg-surface-100 dark:bg-surface-900 border border-surface-200 dark:border-surface-700">
            {data && <LabelPreview size={size} data={data} />}
          </div>
          <div className="flex items-center justify-center gap-3">
            <button type="button" aria-label="Previous carton" disabled={current <= from} onClick={() => setShown(current - from - 1)} className={stepClass}><ArrowLeftIcon /></button>
            <span className="text-xs font-bold text-surface-700 dark:text-surface-200 tabular-nums" aria-live="polite">
              Carton {current.toLocaleString()} of {total.toLocaleString()}
            </span>
            <button type="button" aria-label="Next carton" disabled={current >= to} onClick={() => setShown(current - from + 1)} className={stepClass}><ArrowRightIcon /></button>
          </div>
          {notes.length > 0 && (
            <div className="flex items-start gap-2 p-3 rounded-xl text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
              <span className="flex-shrink-0"><WarningIcon /></span>
              <ul className="space-y-1 min-w-0">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}
        </div>

        {/* ── Settings ── */}
        <div className="min-w-0 space-y-4">
          <div>
            <label htmlFor="label-size" className={labelClass}>Print on</label>
            <select id="label-size" value={settings.size} onChange={(e) => change({ size: e.target.value })} className={fieldClass}>
              {GROUPS.map((g) => (
                <optgroup key={g} label={g}>
                  {Object.entries(LABEL_SIZES).filter(([, s]) => s.group === g).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
                </optgroup>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="label-which" className={labelClass}>Cartons</label>
            <select id="label-which" value={run ? which : which === 'some' ? 'some' : 'all'} onChange={(e) => { setWhich(e.target.value); setShown(0); clearResult(); }} className={fieldClass}>
              <option value="all">All {total.toLocaleString()} cartons</option>
              <option value="some">Choose numbers…</option>
              {runs.length > 1 && (
                <optgroup label="One product">
                  {runs.map((r) => <option key={r.record.id} value={r.record.id}>{r.record.name} ({r.first}–{r.last})</option>)}
                </optgroup>
              )}
            </select>
            {which === 'some' && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                {[['from', 'From carton', '1'], ['to', 'To carton', String(total)]].map(([key, text, hint]) => (
                  <div key={key}>
                    <label htmlFor={`label-${key}`} className={labelClass}>{text}</label>
                    <input id={`label-${key}`} type="number" min="1" max={total} value={range[key]} placeholder={hint}
                      onChange={(e) => { setRange({ ...range, [key]: e.target.value }); setShown(0); clearResult(); }} className={fieldClass} />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="label-copies" className={labelClass}>Labels per carton</label>
              <select id="label-copies" value={settings.copies} onChange={(e) => change({ copies: Number(e.target.value) })} className={fieldClass}>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            {places > 1 && !size.cut && (
              <div>
                <label htmlFor="label-start" className={labelClass}>Start at sticker</label>
                <select id="label-start" value={first} onChange={(e) => { setStartAt(Number(e.target.value)); clearResult(); }} className={fieldClass}>
                  {Array.from({ length: places }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
              </div>
            )}
          </div>

          {runs.length > 1 && (
            <div>
              <label htmlFor="label-numbering" className={labelClass}>Numbering</label>
              <select id="label-numbering" value={settings.numbering} onChange={(e) => change({ numbering: e.target.value })} className={fieldClass}>
                <option value="shipment">Through the whole shipment, 1 / {total.toLocaleString()}</option>
                <option value="product">Start again for each product</option>
              </select>
            </div>
          )}

          <div>
            <label htmlFor="label-barcode" className={labelClass}>Barcode (Code 128)</label>
            <select id="label-barcode" value={settings.barcode} onChange={(e) => change({ barcode: e.target.value })} className={fieldClass}>
              <option value="carton">PO and carton number, different on each</option>
              <option value="sku">Product SKU</option>
              <option value="none">None</option>
            </select>
          </div>

          <fieldset>
            <legend className={labelClass}>Handling marks</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(HANDLING).map(([key, text]) => (
                <Check key={key} id={`label-mark-${key}`} checked={handling.includes(key)}
                  onChange={(on) => { setHandling(Object.keys(HANDLING).filter((h) => (h === key ? on : handling.includes(h)))); clearResult(); }}>
                  {text}
                </Check>
              ))}
            </div>
            {ctx.records.some((r) => r.noStack) && !handling.includes('nostack') && (
              <p className="mt-1 text-[11px] text-surface-500 dark:text-surface-300">
                Products set to “Nothing on top” in the 3D loading view get Do not stack anyway.
              </p>
            )}
          </fieldset>

          <fieldset>
            <legend className={labelClass}>Show</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(FIELDS).map(([key, text]) => (
                <Check key={key} id={`label-show-${key}`} checked={settings.show[key]}
                  onChange={(on) => change({ show: { ...settings.show, [key]: on } })}>
                  {text}
                </Check>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2 pt-1">
            <button
              id="labels-download" type="button" onClick={download} disabled={state.busy || count === 0 || tooMany}
              className="w-full px-4 py-2 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {state.busy ? 'Making labels…' : `Download ${many(count, 'label')}`}
            </button>
            <p className="text-[11px] text-surface-600 dark:text-surface-300" role="status">
              {tooMany && `At most ${MAX_LABELS.toLocaleString()} labels fit in one file. Choose fewer cartons and print in parts.`}
              {!tooMany && cartons === 0 && 'The first carton number is after the last one.'}
              {!tooMany && cartons > 0 && !state.done && !state.error && places > 1 && `${many(sheets, 'sheet')} of paper.`}
              {state.done && `Saved as ${state.done.filename}. `}
              {state.error}
            </p>
            {state.done?.warnings.map((w) => <p key={w} className="text-[11px] text-amber-700 dark:text-amber-400">{w}</p>)}
            <p className="text-[11px] text-surface-500 dark:text-surface-400">
              Print at <strong>100% or “Actual size”</strong>, not “Fit to page”, or the labels will not line up. Try one sheet and scan it first.
            </p>
          </div>
        </div>
      </div>
    </Modal>
  );
};

/** Mounted only while open. */
const LabelsModal = ({ isOpen, ...rest }) => (isOpen ? <LabelsForm {...rest} /> : null);

export default LabelsModal;
