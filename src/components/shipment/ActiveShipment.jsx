/**
 * ActiveShipment — Middle panel with shipment items, totals, container fill, and freight mode.
 */
import { useState, useMemo, useDeferredValue, memo } from 'react';
import {
  TruckIcon,
  BoxIcon,
  ScaleIcon,
  TrashIcon,
  EditIcon,
  CopyIcon,
  FileDocIcon,
  ShareIcon,
  TagIcon,
} from '../icons/Icons';
import {
  CONTAINERS,
  CUSTOM_CONTAINER,
  NO_CONTAINER,
  FREIGHT_MODES,
  fmtCBM,
  fmtCBMPrecise,
} from '../../utils/calculations';
import { billedFigure } from '../../utils/freight';
import { safeNum } from '../../utils/numbers';
import { ITEM_TRADE_FIELDS } from '../../hooks/useShipment';
import { useShortcut } from '../../hooks/useKeyboardShortcuts';
import QuantityInput from './QuantityInput';
import ShipmentSwitcher from './ShipmentSwitcher';
import FreightWorkings from './FreightWorkings';
import ShipmentRulesPanel from './ShipmentRulesPanel';
import ShipmentDetailsPanel from './ShipmentDetailsPanel';
import BasicShipping from './BasicShipping';
import HiddenSettingsNote from './HiddenSettingsNote';
import QuickPdfButton from './QuickPdfButton';
import { BASIC_CONTAINERS, containersNeeded } from '../../utils/basicMode';
import LoadPlanModal from '../load/LoadPlanModal';
import LabelsModal from '../modals/LabelsModal';
import ShareLinkModal from '../modals/ShareLinkModal';
import CostCompareModal from '../modals/CostCompareModal';
import { EMPTY_COSTS, hasRates } from '../../utils/costCompare';
import { DEFAULT_LOADING, buildLoadPlan } from '../../utils/loadPlan';
import ExportModal from '../modals/ExportModal';
import EmailShareModal from '../modals/EmailShareModal';

const colorStyles = {
  indigo: {
    bg: 'bg-surface-50 dark:bg-surface-800/60',
    border: 'border-surface-200 dark:border-surface-700',
    text: 'text-accent-600 dark:text-accent-300',
    icon: 'text-accent-600 dark:text-accent-300',
  },
  amber: {
    bg: 'bg-surface-50 dark:bg-surface-800/60',
    border: 'border-surface-200 dark:border-surface-700',
    text: 'text-amber-600 dark:text-amber-400',
    icon: 'text-amber-500 dark:text-amber-400',
  },
  cyan: {
    bg: 'bg-surface-50 dark:bg-surface-800/60',
    border: 'border-surface-200 dark:border-surface-700',
    text: 'text-surface-800 dark:text-surface-100',
    icon: 'text-surface-800 dark:text-surface-100',
  },
  emerald: {
    bg: 'bg-surface-50 dark:bg-surface-800/60',
    border: 'border-surface-200 dark:border-surface-700',
    text: 'text-emerald-600 dark:text-emerald-400',
    icon: 'text-emerald-500 dark:text-emerald-400',
  },
  violet: {
    bg: 'bg-surface-50 dark:bg-surface-800/60',
    border: 'border-surface-200 dark:border-surface-700',
    text: 'text-surface-800 dark:text-surface-100',
    icon: 'text-surface-800 dark:text-surface-100',
  },
};

/** Utilization bar with over-limit handling (bar clamps, label doesn't). */
const UtilizationBar = ({ pct, danger }) => (
  <div className="w-full bg-surface-200 dark:bg-surface-700 rounded-full h-4 overflow-hidden">
    <div
      className={`bar-fill h-full rounded-full ${danger || pct > 100
        ? 'bg-rose-500'
        : pct > 75
          ? 'bg-amber-500'
          : 'bg-accent-600'
        }`}
      style={{ width: `${Math.min(100, pct)}%` }}
    />
  </div>
);

const NO_MARKS = [];

const ActiveShipment = memo(({
  basic = false,
  onOpenAdvanced,
  onNotice,
  shipments,
  activeShipmentId,
  shipmentActions,
  shipment,
  flashId,
  editingItemId = null,
  poNumber,
  setPoNumber,
  containerType,
  setContainerType,
  customContainer,
  updateCustomContainer,
  freightMode,
  setFreightMode,
  destinationCountry,
  setDestinationCountry,
  carrierProfile,
  setCarrierProfile,
  ruleOverrides,
  updateRuleOverride,
  resetRuleOverrides,
  trade,
  updateTradeMeta,
  exportMeta,
  company,
  onOpenProfile,
  products,
  totals,
  freight,
  container,
  volumetricWeight,
  chargeableWeight,
  containerPct,
  payloadPct,
  containerPlan,
  handleRemove,
  handleQuantityChange,
  updateItemTradeField,
  loading = DEFAULT_LOADING,
  updateLoading,
  setItemLoading,
  costs = EMPTY_COSTS,
  setCosts,
  handling = NO_MARKS,
  setHandling,
  handleEditItem,
  handleDuplicateItem,
  clearShipment,
  handleAddProductToShipment,
}) => {
  const activeRecord = shipments?.find((s) => s.id === activeShipmentId);
  const [isDragOver, setIsDragOver] = useState(false);
  /* Which of the two outbound panels is open: 'export', 'email', or none. One at a
     time rather than stacked — two dialogs both trapping Tab fight over focus, and
     Escape becomes ambiguous. Email is reached *from* Export, carrying the document
     selection with it. */
  const [outbound, setOutbound] = useState(null);
  const [emailDocuments, setEmailDocuments] = useState(null);
  useShortcut(['mod+e'], () => {
    if (!basic && shipment.length > 0) setOutbound('export');
  });
  /* One row's trade fields open at a time. Keeps the list scannable and means the
     panel never pushes the totals off screen twice over. */
  const [tradeOpenId, setTradeOpenId] = useState(null);
  const panelCls = 'panel rounded-2xl shadow-panel';

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDropLocal = (e) => {
    e.preventDefault();
    setIsDragOver(false);
    try {
      const dataStr = e.dataTransfer.getData('application/json');
      if (dataStr) {
        const product = JSON.parse(dataStr);
        if (product && typeof handleAddProductToShipment === 'function') {
          handleAddProductToShipment(product);
        }
      }
    } catch (err) {
      console.error('Failed to parse dropped product', err);
    }
  };

  /* `container` is null for LCL / loose cargo and for a custom entry with no
     capacity typed in yet — both are normal states, so every read of it is
     optional and the fill bars simply don't render. */
  const cont = container;
  const overVolume = cont?.cbm ? totals.cbm - cont.cbm : 0;
  /* Measured against the governing cap, so a US-lane overweight warning fires at
     the road limit rather than at the unreachable ISO rating. */
  const payloadCapKg = containerPlan?.payloadCapKg || cont?.maxPayloadKg || 0;
  const overWeight = payloadCapKg ? totals.grossWeight - payloadCapKg : 0;
  const [loadOpen, setLoadOpen] = useState(false);
  const [costsOpen, setCostsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  /* The real answer beside the volume estimate: every carton placed, in a container this
     size. Deferred so it never holds up typing, kept short, and skipped for the rare
     shipment long enough to be noticed. */
  const [laterItems, laterContainer] = [useDeferredValue(shipment), useDeferredValue(container)];
  const realFit = useMemo(() => {
    if (laterItems.length === 0 || laterItems.length > 150) return null;
    const plan = buildLoadPlan({
      items: laterItems, container: laterContainer, payloadKg: payloadCapKg, loading, budgetMs: 60, countRoom: false,
    });
    if (!plan || plan.containers.length === 0) return null;
    const sum = (list) => list.reduce((n, l) => n + l.qty, 0);
    return {
      count: plan.containers.length,
      name: laterContainer.short,
      // Having no size is missing information, not a failure to fit.
      unsized: sum(plan.leftOut.filter((l) => l.reason === 'dims')),
      left: sum(plan.leftOut.filter((l) => l.reason !== 'dims')),
    };
  }, [laterItems, laterContainer, payloadCapKg, loading]);
  const roadCapped = containerPlan?.payloadCapSource === 'road';
  const billed = billedFigure(freight);
  const isCustom = containerType === CUSTOM_CONTAINER;
  const needed = containersNeeded(realFit, containerPlan);

  /* Everything an export needs, in the one shape `prepareExport` takes. `freight`
     is passed through rather than recomputed so a document cannot possibly quote a
     different chargeable weight from the card above it.

     Memoised because `EmailShareModal` derives its prefilled message from it: a new
     object every render would re-run that prefill and overwrite whatever the user
     had typed. */
  const exportArgs = useMemo(
    () => ({ shipment, totals, meta: exportMeta, company, products, freight }),
    [shipment, totals, exportMeta, company, products, freight]
  );

  return (
    <section className="lg:col-span-6 fade-in" style={{ animationDelay: '0.12s' }}>
      <div
        className={`${panelCls} p-4 sm:p-5 flex flex-col transition-all duration-300 relative min-h-[400px]
          ${isDragOver
            ? 'ring-2 ring-accent-500/70 bg-accent-50/5 dark:bg-accent-900/10 scale-[1.01] shadow-lg'
            : ''
          }`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDropLocal}
      >
        {isDragOver && (
          <div className="absolute inset-0 bg-accent-600/10 dark:bg-accent-500/10 backdrop-blur-[2px] rounded-2xl flex flex-col items-center justify-center pointer-events-none border-2 border-dashed border-accent-500/70 z-50 animate-pulse">
            <div className="w-16 h-16 rounded-2xl bg-accent-600 text-white flex items-center justify-center mb-3 shadow-lg scale-110 transition-transform duration-200">
              <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
            </div>
            <p className="text-sm font-bold text-accent-700 dark:text-accent-300">
              Drop here to add to shipment
            </p>
            <p className="text-[11px] text-accent-600 dark:text-accent-300 mt-1">
              Will use default product dimensions & pack size
            </p>
          </div>
        )}
        {/* Header row with PO input + export buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-2 mb-4 flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400 flex-shrink-0">
              <TruckIcon />
            </div>
            <h2 className="text-base font-bold text-surface-800 dark:text-surface-50 truncate">
              Active Shipment
            </h2>
          </div>
          <div className="flex items-center w-full sm:w-auto justify-start sm:justify-end gap-2 flex-shrink-0 flex-wrap">
            {shipment.length > 0 && (
              <>
                {/* One entry point instead of three. With six CSV tables, six Excel
                    sheets and three PDF documents there is far more than three
                    outputs to offer, and a toolbar cannot express the combinations. */}
                {basic ? (
                  <QuickPdfButton
                    exportArgs={exportArgs}
                    needed={needed ? `${needed.count} × ${needed.name}` : ''}
                    onNotice={onNotice}
                  />
                ) : <>
                <button
                  id="export-btn"
                  onClick={() => setOutbound('export')}
                  title="Export documents"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700 border border-accent-600 shadow-panel"
                >
                  <FileDocIcon /> Export
                </button>
                <button
                  id="labels-btn"
                  onClick={() => setLabelsOpen(true)}
                  title="Print carton labels"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-accent-700 dark:text-accent-300 bg-accent-50 dark:bg-accent-900/40 border border-accent-200 dark:border-accent-800 hover:bg-accent-100 dark:hover:bg-accent-900/60"
                >
                  <TagIcon /> Labels
                </button>
                </>}
                {activeRecord && (
                  <button
                    id="share-link-btn"
                    onClick={() => setShareOpen(true)}
                    title="Share a link to this shipment"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-accent-700 dark:text-accent-300 bg-accent-50 dark:bg-accent-900/40 border border-accent-200 dark:border-accent-800 hover:bg-accent-100 dark:hover:bg-accent-900/60"
                  >
                    <ShareIcon /> Share link
                  </button>
                )}
                <button
                  onClick={clearShipment}
                  title="Clear all"
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-surface-700 dark:text-surface-300 bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 hover:bg-surface-100 dark:hover:bg-surface-700"
                >
                  <TrashIcon /> Clear
                </button>
              </>
            )}
          </div>
        </div>

        {shipmentActions && (
          <ShipmentSwitcher
            shipments={shipments}
            activeId={activeShipmentId}
            totalCbm={totals.cbm}
            actions={shipmentActions}
            basic={basic}
          />
        )}

        {/* PO / Reference Number */}
        {!basic && <div className="mb-4">
          <input
            id="po-number"
            type="text"
            value={poNumber}
            onChange={(e) => setPoNumber(e.target.value)}
            placeholder="Shipment Reference / PO Number"
            className="w-full bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-xl px-3 py-2 text-sm font-medium text-surface-800 dark:text-surface-100 placeholder-surface-400 dark:placeholder-surface-400 focus:outline-none focus:ring-2 focus:ring-accent-500/40"
          />
        </div>}

        {/* Items list */}
        <div className="flex-1 space-y-3 overflow-y-auto max-h-[320px] lg:max-h-[360px] pr-1">
          {shipment.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center py-12">
              <div className="w-16 h-16 rounded-2xl bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 flex items-center justify-center mb-4 text-surface-400 dark:text-surface-500">
                <BoxIcon />
              </div>
              <p className="text-surface-600 dark:text-surface-200 text-sm font-semibold">
                No items in shipment
              </p>
              <p className="text-surface-600 dark:text-surface-400 text-xs mt-1">
                Add items from the form or product directory
              </p>
              {/* Only for someone with nothing here yet; it would be in the way of real work. */}
              {shipmentActions && !shipments.some((s) => s.items.length > 0) && (
                <>
                  <button
                    id="sample-btn"
                    type="button"
                    onClick={shipmentActions.addSample}
                    className="mt-5 flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-accent-700 dark:text-accent-300 bg-accent-50 dark:bg-accent-900/40 border border-accent-200 dark:border-accent-800 hover:bg-accent-100 dark:hover:bg-accent-900/60"
                  >
                    Try with a sample shipment
                  </button>
                  <p className="text-surface-600 dark:text-surface-400 text-xs mt-2">
                    {basic
                      ? 'See the 3D loading and shipping weight with example goods'
                      : 'See the 3D loading, documents and labels with example goods'}
                  </p>
                </>
              )}
            </div>
          ) : (
            shipment.map((item, idx) => {
              const totalCBM = item.cbmPerShipper * item.quantity;
              const totalWeight = item.grossWeightPerShipper * item.quantity;
              const totalPcs = item.totalPcs || item.packSize * item.quantity;
              const lastBoxPcs = totalPcs - (item.quantity - 1) * item.packSize;
              const hasPartialBox =
                item.packSize > 1 && lastBoxPcs > 0 && lastBoxPcs < item.packSize;
              const isFlashing = flashId === item.id;
              const isEditing = editingItemId === item.id;
              const tradeOpen = !basic && tradeOpenId === item.id;
              const hasTrade = ITEM_TRADE_FIELDS.some((f) => item[f] !== '' && item[f] != null);

              return (
                <div
                  key={item.id}
                  className={`group rounded-xl border
                    ${isFlashing || isEditing
                      ? 'bg-accent-50 dark:bg-accent-900/30 border-accent-200 dark:border-accent-700'
                      : 'bg-white/60 dark:bg-surface-800/60 border-surface-200 dark:border-surface-700 hover:border-surface-300 dark:hover:border-surface-700'
                    }`}
                >
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      {/* On a phone the buttons take half the row, so the text wraps there. */}
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-surface-800 dark:text-surface-50 break-words sm:truncate">
                          {item.name}
                        </h3>
                        <p className="text-xs text-surface-500 dark:text-surface-300 mt-0.5 break-words sm:truncate">
                          {item.length || item.width || item.height
                            ? `${item.length}×${item.width}×${item.height} ${item.unit}`
                            : `pre-calc ${fmtCBM(item.cbmPerShipper)} m³`
                          }{' '}· {item.packSize} {basic ? 'pcs/carton' : 'pcs/shipper'}
                          {item.packingString ? ` (${item.packingString})` : ''}
                        </p>
                        {hasPartialBox && (
                          <p className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 mt-0.5">
                            ⚠ Last box partial: {lastBoxPcs}/{item.packSize} pcs
                          </p>
                        )}
                      </div>
                      {/* Action icons: Edit, Copy, Delete. Hover-revealed only where the
                          device can hover — on a touch screen they must always show. */}
                      <div className="flex items-center gap-1 flex-shrink-0 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                        {/* Trade fields live behind a toggle: they matter on an
                            invoice and are noise when checking whether a load fits.
                            The dot marks a line that already has some. */}
                        {!basic && <button
                          id={`trade-item-${idx}`}
                          onClick={() => setTradeOpenId(tradeOpen ? null : item.id)}
                          title="HS code, price & origin"
                          aria-label={`Trade fields for ${item.name}`}
                          aria-expanded={tradeOpen}
                          className={`relative p-1.5 rounded-lg ${
                            tradeOpen
                              ? 'text-accent-600 dark:text-accent-300 bg-accent-50 dark:bg-accent-900/30'
                              : 'text-surface-400 hover:text-accent-600 hover:bg-accent-50 dark:hover:bg-accent-900/30'
                          }`}
                        >
                          <FileDocIcon />
                          {hasTrade && (
                            <span
                              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-accent-500"
                              aria-hidden="true"
                            />
                          )}
                        </button>}
                        <button
                          id={`edit-item-${idx}`}
                          onClick={() => handleEditItem(item)}
                          title="Edit"
                          aria-label={`Edit ${item.name}`}
                          className="p-1.5 rounded-lg text-surface-400 hover:text-accent-600 hover:bg-accent-50 dark:hover:bg-accent-900/30"
                        >
                          <EditIcon />
                        </button>
                        {!basic && <button
                          id={`dup-item-${idx}`}
                          onClick={() => handleDuplicateItem(item)}
                          title="Duplicate"
                          aria-label={`Duplicate ${item.name}`}
                          className="p-1.5 rounded-lg text-surface-400 hover:text-teal-500 hover:bg-teal-50 dark:hover:bg-teal-950/30"
                        >
                          <CopyIcon />
                        </button>}
                        <button
                          id={`remove-item-${idx}`}
                          onClick={() => handleRemove(item.id)}
                          title="Remove"
                          aria-label={`Remove ${item.name}`}
                          className="p-1.5 rounded-lg text-surface-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        >
                          <TrashIcon />
                        </button>
                      </div>
                    </div>

                    {/* Responsive Layout for Stats & Controls */}
                    <div className="mt-2 pt-2 border-t border-surface-100 dark:border-surface-700/50">
                      <div className="flex flex-wrap items-end justify-between gap-3">

                        {/* Stats — wraps naturally based on actual container width */}
                        <div className="flex flex-wrap gap-x-5 gap-y-2 min-w-0 flex-1">
                          <div className="flex-shrink-0">
                            <p className="text-[10px] text-surface-500 dark:text-surface-300 uppercase tracking-wider mb-0.5 whitespace-nowrap">{basic ? 'CBM each' : 'CBM/ship'}</p>
                            <p className="text-xs font-mono font-bold text-accent-600 dark:text-accent-300">
                              {fmtCBMPrecise(item.cbmPerShipper)}
                            </p>
                          </div>
                          <div className="flex-shrink-0">
                            <p className="text-[10px] text-surface-500 dark:text-surface-300 uppercase tracking-wider mb-0.5 whitespace-nowrap">Total CBM</p>
                            <p className="text-xs font-mono font-bold text-accent-600 dark:text-accent-300">
                              {fmtCBMPrecise(totalCBM)}
                            </p>
                          </div>
                          <div className="flex-shrink-0">
                            <p className="text-[10px] text-surface-500 dark:text-surface-300 uppercase tracking-wider mb-0.5 whitespace-nowrap">{basic ? 'Weight (kg)' : 'Gross Wt (kg)'}</p>
                            <p className="text-xs font-mono font-bold text-amber-600 dark:text-amber-400">{safeNum(totalWeight).toFixed(2)}</p>
                          </div>
                          {item.packSize > 1 && (
                            <div className="flex-shrink-0">
                              <p className="text-[10px] text-surface-500 dark:text-surface-300 uppercase tracking-wider mb-0.5 whitespace-nowrap">Pcs</p>
                              <p className="text-xs font-mono font-bold text-surface-800 dark:text-surface-100">{totalPcs.toLocaleString()}</p>
                            </div>
                          )}
                        </div>

                        {/* Qty Controls — always visible, aligns right, shrinks gracefully */}
                        <div className="flex items-center flex-shrink-0">
                          <div title={isEditing ? 'Change the total pieces in the form while editing' : undefined}
                            className={`flex items-center gap-1 bg-surface-50 dark:bg-surface-800/50 p-1 rounded-xl border border-surface-200 dark:border-surface-700 ${isEditing ? 'opacity-50' : ''}`}>
                            <button id={`qty-dec-${idx}`} disabled={isEditing} onClick={() => handleQuantityChange(item.id, item.quantity - 1)}
                              aria-label={`Decrease quantity of ${item.name}`}
                              className="w-7 h-7 rounded-lg bg-white dark:bg-surface-700 shadow-sm border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700 flex items-center justify-center text-sm font-bold">−</button>
                            <QuantityInput id={`qty-input-${idx}`} value={item.quantity} disabled={isEditing}
                              aria-label={`Quantity of ${item.name} in ${basic ? 'cartons' : 'shippers'}`}
                              onCommit={(n) => handleQuantityChange(item.id, n)}
                              className="w-10 h-7 mx-0.5 text-center bg-transparent border-none text-sm font-bold text-surface-800 dark:text-surface-100 focus:outline-none focus:ring-0" />
                            <button id={`qty-inc-${idx}`} disabled={isEditing} onClick={() => handleQuantityChange(item.id, item.quantity + 1)}
                              aria-label={`Increase quantity of ${item.name}`}
                              className="w-7 h-7 rounded-lg bg-white dark:bg-surface-700 shadow-sm border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-700 flex items-center justify-center text-sm font-bold">+</button>
                          </div>
                        </div>

                      </div>
                    </div>

                    {/* ── Inline trade fields ──
                        The values the packing list and commercial invoice print.
                        Editable here rather than only in the add/edit form because
                        they are per-shipment facts — an HS code is a property of the
                        goods, but a unit price and marks belong to this consignment,
                        and reopening the dimensions form to type a price is the wrong
                        shape of interaction. */}
                    {tradeOpen && (
                      <div className="mt-3 pt-3 border-t border-surface-200 dark:border-surface-700 grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {[
                          { field: 'hsCode', label: 'HS code', placeholder: '8471.30' },
                          { field: 'unitPrice', label: 'Unit price', placeholder: '0.00', type: 'number' },
                          { field: 'origin', label: 'Origin', placeholder: 'India' },
                          { field: 'sku', label: 'SKU', placeholder: 'ACME-001' },
                          { field: 'marks', label: 'Marks', placeholder: 'ACME/1-12' },
                          { field: 'notes', label: 'Notes', placeholder: 'Fragile' },
                        ].map(({ field, label, placeholder, type }) => (
                          <div key={field}>
                            <label
                              htmlFor={`item-${field}-${idx}`}
                              className="block text-[9px] uppercase tracking-wider font-bold text-surface-500 dark:text-surface-300 mb-1"
                            >
                              {label}
                            </label>
                            <input
                              id={`item-${field}-${idx}`}
                              type={type || 'text'}
                              {...(type === 'number' ? { min: '0', step: 'any' } : {})}
                              value={item[field] ?? ''}
                              onChange={(e) =>
                                updateItemTradeField(item.id, field, e.target.value)
                              }
                              placeholder={placeholder}
                              className="w-full bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700
                                         rounded-lg px-2 py-1 text-[11px] font-medium text-surface-800 dark:text-surface-100
                                         focus:outline-none focus:ring-1 focus:ring-accent-500/40"
                            />
                          </div>
                        ))}
                        {safeNum(item.unitPrice, 0) > 0 && (
                          <p className="col-span-2 sm:col-span-3 text-[10px] font-mono text-surface-500 dark:text-surface-400">
                            Line amount: {(safeNum(item.unitPrice, 0) * totalPcs).toFixed(2)}
                            {' '}({totalPcs.toLocaleString()} pcs)
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Grand totals + Container + Freight */}
        {shipment.length > 0 && (
          <div className="mt-5 pt-5 border-t border-surface-200 dark:border-surface-700 flex-shrink-0 space-y-4">
            {/* Totals row: five, or Basic's four, which make two rows of two on a phone */}
            <div className="grid grid-cols-3 gap-2" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${basic ? 110 : 90}px, 1fr))` }}>
              {[
                { label: 'Total CBM', value: fmtCBM(totals.cbm), color: 'indigo', icon: <BoxIcon /> },
                !basic && { label: 'Net Wt', value: totals.netWeight.toFixed(2) + ' kg', color: 'cyan', icon: <ScaleIcon /> },
                { label: basic ? 'Weight' : 'Gross Wt', value: totals.grossWeight.toFixed(2) + ' kg', color: 'amber', icon: <ScaleIcon /> },
                { label: basic ? 'Cartons' : 'Shippers', value: totals.shippers, color: 'emerald', icon: <TruckIcon /> },
                { label: 'Total Pcs', value: totals.totalPcs.toLocaleString(), color: 'violet', icon: <BoxIcon /> },
              ].filter(Boolean).map((t) => (
                <div
                  key={t.label}
                  className={`rounded-xl ${colorStyles[t.color].bg} border ${colorStyles[t.color].border} p-2 text-center pulse-glow`}
                >
                  <div
                    className={`flex items-center justify-center gap-1 mb-1 ${colorStyles[t.color].icon}`}
                  >
                    {t.icon}
                    <p className="text-[7px] uppercase tracking-widest font-bold">
                      {t.label}
                    </p>
                  </div>
                  <p
                    className={`text-xs font-bold font-mono ${colorStyles[t.color].text} tabular-nums break-words`}
                  >
                    {t.value}
                  </p>
                </div>
              ))}
            </div>

            {basic && (
              <HiddenSettingsNote
                containerType={containerType} freightMode={freightMode} destinationCountry={destinationCountry}
                carrierProfile={carrierProfile} ruleOverrides={ruleOverrides} loading={loading}
                onOpenAdvanced={onOpenAdvanced}
              />
            )}

            {/* Container utilization — volume + payload */}
            <div className="p-3 rounded-xl bg-surface-50 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase tracking-widest font-bold text-surface-500 dark:text-surface-300">
                  Container Fill
                </span>
                <select
                  id="container-select"
                  value={containerType}
                  onChange={(e) => setContainerType(e.target.value)}
                  aria-label="Container type"
                  className="bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-700 rounded-lg px-2 py-1 text-[11px] font-bold text-surface-700 dark:text-surface-300 focus:outline-none focus:ring-1 focus:ring-accent-500/40"
                >
                  {Object.entries(CONTAINERS).filter(([k]) => !basic || k === containerType || BASIC_CONTAINERS.includes(k)).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label} ({v.cbm} m³)
                    </option>
                  ))}
                  {(!basic || isCustom) && <option value={CUSTOM_CONTAINER}>Custom container…</option>}
                  {(!basic || containerType === NO_CONTAINER) && <option value={NO_CONTAINER}>LCL / no container</option>}
                </select>
              </div>

              <button
                id="load-plan-btn"
                type="button"
                onClick={() => setLoadOpen(true)}
                className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left bg-accent-50 dark:bg-accent-900/30 border border-accent-200 dark:border-accent-800 hover:border-accent-400 dark:hover:border-accent-600"
              >
                <span className="text-xs font-bold text-accent-700 dark:text-accent-300">3D loading view</span>
                <span className={`text-[11px] font-semibold text-right ${realFit && realFit.count > (containerPlan?.count || 0) && containerPlan?.applicable ? 'text-amber-700 dark:text-amber-400' : 'text-surface-600 dark:text-surface-300'}`}>
                  {realFit
                    ? (realFit.left > 0
                        ? `${realFit.left.toLocaleString()} cartons don’t fit`
                        : basic && needed
                          ? `Plan for ${needed.count} × ${needed.name}`
                          : `Carton by carton: fits in ${realFit.count} × ${realFit.name}`) +
                      (realFit.unsized > 0 ? `, ${realFit.unsized.toLocaleString()} without sizes` : '')
                    : 'See how it fits'}
                </span>
              </button>

              {/* Custom capacity — a rail wagon, a truck, a part-chartered hold.
                  Either field may be left blank; a blank one simply stops
                  constraining the plan rather than reporting a zero-capacity box. */}
              {isCustom && !basic && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="col-span-2 sm:col-span-1">
                    <label
                      htmlFor="custom-container-label"
                      className="block text-[9px] uppercase tracking-wider font-bold text-surface-500 dark:text-surface-300 mb-1"
                    >
                      Name
                    </label>
                    <input
                      id="custom-container-label"
                      type="text"
                      value={customContainer?.label ?? ''}
                      onChange={(e) => updateCustomContainer('label', e.target.value)}
                      placeholder="e.g. 53' trailer"
                      className="w-full bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2 py-1.5 text-[11px] font-medium text-surface-800 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-accent-500/40"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="custom-container-cbm"
                      className="block text-[9px] uppercase tracking-wider font-bold text-surface-500 dark:text-surface-300 mb-1"
                    >
                      Usable m³
                    </label>
                    <input
                      id="custom-container-cbm"
                      type="number"
                      min="0"
                      step="any"
                      value={customContainer?.cbm || ''}
                      onChange={(e) => updateCustomContainer('cbm', e.target.value)}
                      placeholder="0"
                      className="w-full bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2 py-1.5 text-[11px] font-mono font-bold text-surface-800 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-accent-500/40"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="custom-container-payload"
                      className="block text-[9px] uppercase tracking-wider font-bold text-surface-500 dark:text-surface-300 mb-1"
                    >
                      Max payload kg
                    </label>
                    <input
                      id="custom-container-payload"
                      type="number"
                      min="0"
                      step="any"
                      value={customContainer?.maxPayloadKg || ''}
                      onChange={(e) => updateCustomContainer('maxPayloadKg', e.target.value)}
                      placeholder="0"
                      className="w-full bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg px-2 py-1.5 text-[11px] font-mono font-bold text-surface-800 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-accent-500/40"
                    />
                  </div>
                </div>
              )}

              {!cont ? (
                <p className="text-[11px] text-center font-semibold text-surface-500 dark:text-surface-300 bg-white/60 dark:bg-surface-800/40 py-2 px-2 rounded border border-surface-200/60 dark:border-surface-700/40">
                  {isCustom
                    ? 'Enter a usable volume or a max payload to see the fill against it.'
                    : `No container selected — ${fmtCBM(totals.cbm)} m³ of loose cargo, billed as groupage.`}
                </p>
              ) : (
                <>
                  {/* Volume bar — only when the container declares a volume */}
                  {cont.cbm > 0 && (
                    <div>
                      <UtilizationBar pct={containerPct} />
                      <div className="flex justify-between mt-1.5">
                        <span className="text-[11px] font-mono font-bold text-surface-700 dark:text-surface-300">
                          Volume: {fmtCBM(totals.cbm)} / {cont.cbm} m³
                        </span>
                        <span
                          className={`text-[11px] font-mono font-bold ${containerPct > 100
                            ? 'text-rose-600 dark:text-rose-400'
                            : containerPct > 95
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-accent-600 dark:text-accent-300'
                            }`}
                        >
                          {containerPct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Payload bar — only meaningful once weights are entered */}
                  {payloadCapKg > 0 && totals.grossWeight > 0 && (
                    <div>
                      <UtilizationBar pct={payloadPct} />
                      <div className="flex justify-between mt-1.5">
                        <span className="text-[11px] font-mono font-bold text-surface-700 dark:text-surface-300">
                          {basic ? 'Weight' : 'Payload'}: {totals.grossWeight.toFixed(0)} / {payloadCapKg.toLocaleString()} kg
                          {roadCapped && (
                            <span className="ml-1 text-amber-600 dark:text-amber-400 font-bold">
                              road
                            </span>
                          )}
                        </span>
                        <span
                          className={`text-[11px] font-mono font-bold ${payloadPct > 100
                            ? 'text-rose-600 dark:text-rose-400'
                            : payloadPct > 95
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-accent-600 dark:text-accent-300'
                            }`}
                        >
                          {payloadPct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Overfill / overweight warnings + multi-container suggestion */}
                  {(containerPct > 100 || payloadPct > 100) ? (
                    <div className="text-center text-[11px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 py-1.5 px-2 rounded border border-rose-200/60 dark:border-rose-500/20 shadow-sm">
                      {containerPct > 100 && `Exceeds volume by ${overVolume.toFixed(2)} m³. `}
                      {payloadPct > 100 &&
                        `Exceeds ${roadCapped ? 'the road-legal payload' : 'max payload'} by ${(overWeight / 1000).toFixed(2)} t. `}
                      {!basic && containerPlan.count > 1 &&
                        `Suggestion: ${containerPlan.count} × ${cont.label.replace(' (Usable)', '')} (limited by ${containerPlan.limitedBy}).`}
                    </div>
                  ) : containerPct > 0 && (
                    <div className="text-center text-[11px] font-bold text-surface-500 dark:text-surface-300 bg-white/60 dark:bg-surface-800/40 py-1.5 rounded border border-surface-200/60 dark:border-surface-700/40">
                      {(cont.cbm - totals.cbm).toFixed(2)} m³ remaining
                      {payloadCapKg > 0 && totals.grossWeight > 0 &&
                        ` · ${((payloadCapKg - totals.grossWeight) / 1000).toFixed(2)} t ${basic ? 'of weight to spare' : 'payload margin'}`}
                    </div>
                  )}

                  {/* When no country is chosen the ISO rating is all we have, and
                      saying it may be unreachable is more honest than implying it
                      is not. Once a country binds, the rules panel says so instead. */}
                  {!basic && !cont.isCustom && !roadCapped && payloadPct > 80 && (
                    <p className="text-[9px] leading-snug text-surface-500 dark:text-surface-400 text-center">
                      {cont.maxPayloadKg.toLocaleString()} kg is the ISO payload rating.
                      Pick a destination above to check it against road-legal limits.
                    </p>
                  )}
                </>
              )}
            </div>

            {basic ? (
              <BasicShipping freight={freight} realFit={realFit} freightMode={freightMode} setFreightMode={setFreightMode} />
            ) : <>
            {/* Destination & carrier rules — placed between the container fill and
                the chargeable weight because it governs both of them. */}
            <ShipmentRulesPanel
              freight={freight}
              destinationCountry={destinationCountry}
              setDestinationCountry={setDestinationCountry}
              carrierProfile={carrierProfile}
              setCarrierProfile={setCarrierProfile}
              ruleOverrides={ruleOverrides}
              updateRuleOverride={updateRuleOverride}
              resetRuleOverrides={resetRuleOverrides}
            />

            {/* Freight Mode + Chargeable Weight */}
            <div className="p-3 rounded-xl bg-surface-50 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
              <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
                <span className="text-[10px] uppercase tracking-widest font-bold text-surface-500 dark:text-surface-300">
                  Freight Mode
                </span>
                <div className="flex items-center bg-surface-200 dark:bg-surface-700 rounded-lg p-0.5 flex-wrap gap-0.5">
                  {Object.entries(FREIGHT_MODES).map(([key, m]) => (
                    <button
                      key={key}
                      onClick={() => setFreightMode(key)}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold uppercase whitespace-nowrap ${freightMode === key
                        ? 'bg-white dark:bg-surface-700 text-accent-600 dark:text-accent-300 shadow-sm'
                        : 'text-surface-500 dark:text-surface-300'
                        }`}
                    >
                      {m.short}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-[9px] text-surface-500 dark:text-surface-300 uppercase mb-0.5">
                    Volumetric
                  </p>
                  <p className="text-xs font-mono font-bold text-surface-700 dark:text-surface-300">
                    {volumetricWeight.toFixed(2)} kg
                  </p>
                  {freight.volumetricDivisor > 0 && (
                    <p className="text-[8px] text-surface-400 dark:text-surface-500 font-mono">
                      ÷{freight.volumetricDivisor.toLocaleString()} cm³/kg
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-[9px] text-surface-500 dark:text-surface-300 uppercase mb-0.5">
                    Gross
                  </p>
                  <p className="text-xs font-mono font-bold text-surface-700 dark:text-surface-300">
                    {totals.grossWeight.toFixed(2)} kg
                  </p>
                </div>
                {/* The billed figure, not the raw comparison: the carrier's round-up
                    is part of the price, so hiding it understates every quote. */}
                <div className="bg-accent-50 dark:bg-accent-900/30 rounded-lg p-1.5 border border-accent-200 dark:border-accent-700">
                  <p className="text-[9px] text-accent-600 dark:text-accent-300 uppercase mb-0.5 font-bold">
                    Billed
                  </p>
                  <p className="text-sm font-mono font-bold text-accent-700 dark:text-accent-300">
                    {billed.display}
                  </p>
                  {billed.value !== chargeableWeight && freight.billingUnit === 'kg' && (
                    <p className="text-[8px] text-accent-600/80 dark:text-accent-400/80 font-mono">
                      from {chargeableWeight.toFixed(2)}
                    </p>
                  )}
                  {freight.billingUnit === 'RT' && (
                    <p className="text-[8px] text-accent-600/80 dark:text-accent-400/80 font-mono">
                      revenue tons
                    </p>
                  )}
                </div>
              </div>
              <p className="text-[10px] text-surface-500 dark:text-surface-300 mt-2 text-center">
                {freight.modeDesc}
                {' · '}
                <span className="font-semibold">
                  {freight.basis === 'volumetric' ? 'volume governs' : 'weight governs'}
                </span>
              </p>

              <button
                id="cost-compare-btn"
                type="button"
                onClick={() => setCostsOpen(true)}
                className="w-full mt-3 flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left bg-accent-50 dark:bg-accent-900/30 border border-accent-200 dark:border-accent-800 hover:border-accent-400 dark:hover:border-accent-600"
              >
                <span className="text-xs font-bold text-accent-700 dark:text-accent-300">Compare shipping costs</span>
                <span className="text-[11px] font-semibold text-right text-surface-600 dark:text-surface-300">
                  {hasRates(costs) ? 'See the cheapest way' : 'Enter your rates'}
                </span>
              </button>

              <FreightWorkings workings={freight.workings} notes={freight.notes} />

              {/* Trade metadata for the documents. Last in the column and collapsed
                  by default: it matters on an invoice and not at all when someone is
                  just checking whether a load fits. */}
              <ShipmentDetailsPanel
                trade={trade}
                updateTradeMeta={updateTradeMeta}
                company={company}
                onOpenProfile={onOpenProfile}
              />
            </div>
            </>}
          </div>
        )}
      </div>

      <LoadPlanModal
        basic={basic}
        isOpen={loadOpen}
        onClose={() => setLoadOpen(false)}
        shipment={shipment}
        container={container}
        containerType={containerType}
        setContainerType={setContainerType}
        customContainer={customContainer}
        updateCustomContainer={updateCustomContainer}
        payloadKg={payloadCapKg}
        estimate={containerPlan?.count || 0}
        loading={loading}
        updateLoading={updateLoading}
        setItemLoading={setItemLoading}
        poNumber={poNumber}
      />

      <LabelsModal
        isOpen={labelsOpen}
        onClose={() => setLabelsOpen(false)}
        exportArgs={exportArgs}
        handling={handling}
        setHandling={setHandling}
      />

      {activeRecord && (
        <ShareLinkModal
          basic={basic}
          isOpen={shareOpen}
          onClose={() => setShareOpen(false)}
          shipment={shipment}
          meta={activeRecord.meta}
          name={activeRecord.name}
          company={company}
          currency={trade?.currency || company?.defaultCurrency || 'USD'}
        />
      )}

      <CostCompareModal
        isOpen={costsOpen}
        onClose={() => setCostsOpen(false)}
        shipment={shipment}
        totals={totals}
        rules={{
          freightMode, containerType, customContainer,
          country: destinationCountry, carrier: carrierProfile, overrides: ruleOverrides,
        }}
        loading={loading}
        costs={costs}
        setCosts={setCosts}
        defaultCurrency={trade?.currency || company?.defaultCurrency || 'USD'}
        otherShipments={(shipments || []).filter((s) => s.id !== activeShipmentId)}
        poNumber={poNumber}
        onUse={(option) => {
          setFreightMode(option.mode);
          if (option.container) setContainerType(option.container);
        }}
      />

      <ExportModal
        isOpen={outbound === 'export'}
        onClose={() => setOutbound(null)}
        onEmail={(documents, combined) => {
          setEmailDocuments({ documents, combined });
          setOutbound('email');
        }}
        exportArgs={exportArgs}
        hasPrices={shipment.some((i) => Number(i?.unitPrice) > 0)}
        hasProducts={(products || []).length > 0}
        hasRawData={(products || []).some((p) => p?.rawData)}
      />

      <EmailShareModal
        isOpen={outbound === 'email'}
        onClose={() => setOutbound(null)}
        exportArgs={exportArgs}
        hasPrices={shipment.some((i) => Number(i?.unitPrice) > 0)}
        initialDocuments={emailDocuments?.documents}
        initialCombined={emailDocuments?.combined}
      />
    </section>
  );
});

ActiveShipment.displayName = 'ActiveShipment';

export default ActiveShipment;
