/**
 * ShipmentSwitcher — which saved shipment is open, and the list to change it.
 *
 * The bar is always visible, so it is never in doubt which shipment the panel below is
 * showing. The list opens in the shared `Modal` rather than a dropdown: it has four
 * actions per row and has to work with a thumb on a phone.
 */
import { useRef, useState } from 'react';
import Modal from '../ui/Modal';
import { ChevronIcon, CopyIcon, EditIcon, PlusIcon, TrashIcon, TruckIcon } from '../icons/Icons';
import { fmtCBM } from '../../utils/calculations';
import { computeTotals } from '../../utils/shipmentItems';

const summary = (items, cbm) =>
  `${items.length} item${items.length === 1 ? '' : 's'}` +
  (items.length > 0 ? ` · ${fmtCBM(cbm)} m³` : '');

const iconButton =
  'p-2 rounded-lg text-surface-500 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700';

/**
 * The name as a text box. Enter or leaving it saves; Escape keeps the old name.
 * `onDone(name|null, byKey)` — `byKey` means focus has nowhere to go and must be placed.
 */
const RenameInput = ({ name, onDone }) => {
  const [draft, setDraft] = useState(name);
  // Removing a focused input fires blur, which after Escape would save the draft.
  const finished = useRef(false);
  const finish = (value, byKey) => {
    if (finished.current) return;
    finished.current = true;
    onDone(value, byKey);
  };
  return (
    <input
      type="text"
      value={draft}
      maxLength={80}
      autoFocus
      aria-label={`New name for ${name}`}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(draft, false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(draft, true);
        if (e.key === 'Escape') {
          e.stopPropagation(); // or the dialog closes with it
          finish(null, true);
        }
      }}
      className="flex-1 min-w-0 mx-3 my-2 bg-white dark:bg-surface-800 border border-accent-300 dark:border-accent-700 rounded-lg px-2 py-1.5 text-sm font-bold text-surface-800 dark:text-surface-50 focus:outline-none focus:ring-2 focus:ring-accent-500/40"
    />
  );
};

const ShipmentRow = ({ shipment, isActive, actions, onSelect, keepFocus, basic }) => {
  const [renaming, setRenaming] = useState(false);
  const { id, name, items, meta, updatedAt } = shipment;

  return (
    <li
      className={`flex items-center gap-1 pr-2 rounded-xl border ${
        isActive
          ? 'bg-accent-50 dark:bg-accent-900/25 border-accent-300 dark:border-accent-700'
          : 'border-surface-200 dark:border-surface-700'
      }`}
    >
      {renaming ? (
        <RenameInput
          name={name}
          onDone={(next, byKey) => {
            setRenaming(false);
            if (byKey) keepFocus();
            if (next !== null) actions.rename(id, next);
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => onSelect(id)}
          aria-current={isActive ? 'true' : undefined}
          className="flex-1 min-w-0 text-left px-3 py-2.5 rounded-xl"
        >
          <span className="block text-sm font-bold text-surface-800 dark:text-surface-50 truncate">
            {name}
            {isActive && (
              <span className="ml-2 text-[10px] font-bold text-accent-600 dark:text-accent-300">
                Open
              </span>
            )}
          </span>
          <span className="block text-[11px] text-surface-500 dark:text-surface-300 truncate">
            {summary(items, computeTotals(items).cbm)}
            {!basic && meta.poNumber ? ` · ${meta.poNumber}` : ''}
            {` · ${new Date(updatedAt).toLocaleDateString()}`}
          </span>
        </button>
      )}
      <button type="button" className={iconButton} title="Rename" aria-label={`Rename ${name}`} onClick={() => setRenaming(true)}>
        <EditIcon />
      </button>
      {!basic && (
        <button type="button" className={iconButton} title="Duplicate" aria-label={`Duplicate ${name}`} onClick={() => actions.duplicate(id)}>
          <CopyIcon />
        </button>
      )}
      <button type="button" className={`${iconButton} hover:text-rose-500`} title="Delete" aria-label={`Delete ${name}`} onClick={() => { actions.remove(id); keepFocus(); }}>
        <TrashIcon />
      </button>
    </li>
  );
};

const ShipmentSwitcher = ({ shipments, activeId, totalCbm, actions, basic = false }) => {
  const [open, setOpen] = useState(false);
  /* Renaming and deleting remove the element that had focus. Left to fall to the page,
     Escape and Tab would stop working in the dialog. */
  const listRef = useRef(null);
  const active = shipments.find((s) => s.id === activeId) || shipments[0];

  return (
    <div className="flex items-stretch gap-2 mb-3">
      <button
        id="shipment-switcher-btn"
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left bg-surface-50 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700 hover:border-accent-300 dark:hover:border-accent-700"
      >
        <span className="min-w-0">
          <span className="block text-sm font-bold text-surface-800 dark:text-surface-50 truncate">
            {active.name}
          </span>
          <span className="block text-[11px] text-surface-500 dark:text-surface-300 truncate">
            {summary(active.items, totalCbm)}
          </span>
        </span>
        <span className="flex items-center gap-1 flex-shrink-0 text-[11px] font-bold text-accent-600 dark:text-accent-300">
          {shipments.length} saved <ChevronIcon />
        </span>
      </button>
      <button
        id="new-shipment-btn"
        type="button"
        onClick={actions.create}
        title="Start a new shipment"
        className="flex items-center gap-1 px-3 rounded-xl text-xs font-bold text-accent-700 dark:text-accent-300 bg-accent-50 dark:bg-accent-900/40 border border-accent-200 dark:border-accent-800 hover:bg-accent-100 dark:hover:bg-accent-900/60"
      >
        <PlusIcon /> New
      </button>

      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Saved shipments"
        subtitle={`${shipments.length} saved in this browser`}
        icon={<TruckIcon />}
        size="md"
        sheetOnMobile
      >
        <ul ref={listRef} tabIndex={-1} className="space-y-2 pt-4 focus:outline-none">
          {shipments.map((s) => (
            <ShipmentRow
              key={s.id}
              shipment={s}
              isActive={s.id === active.id}
              actions={actions}
              basic={basic}
              keepFocus={() => listRef.current?.focus({ preventScroll: true })}
              onSelect={(id) => {
                actions.select(id);
                setOpen(false);
              }}
            />
          ))}
        </ul>
        <button
          type="button"
          onClick={() => {
            actions.create();
            setOpen(false);
          }}
          className="w-full mt-3 py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 bg-accent-600 text-white hover:bg-accent-700"
        >
          <PlusIcon /> New shipment
        </button>
      </Modal>
    </div>
  );
};

export default ShipmentSwitcher;
