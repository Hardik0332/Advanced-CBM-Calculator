import { useState, useMemo, useCallback, useRef, memo } from 'react';
import FormInput from '../ui/FormInput';
import { PlusIcon, WarningIcon } from '../icons/Icons';
import { fmtCBM, unitAbbr } from '../../utils/calculations';
import { cartonsOf } from '../../utils/entryForm';
import { useShortcut } from '../../hooks/useKeyboardShortcuts';

/* ─── small helpers ────────────────────────────────────────────────────────── */

const PACK_MODES = [
  { id: 'single',   label: 'Single Tier' },
  { id: 'multiple', label: 'Multi-Tier'  },
];

/* Pill-toggle shared style tokens */
const pillBase =
  'flex-1 py-2 px-3 text-[11px] font-bold uppercase tracking-wide rounded-full focus:outline-none';
const pillActive =
  'bg-accent-600 text-white shadow-panel';
const pillInactive =
  'text-surface-500 dark:text-surface-300 hover:text-surface-700 dark:hover:text-surface-50';

/* ─── component ─────────────────────────────────────────────────────────────── */

const CustomCBMForm = memo(({
  basic = false,
  form,
  updateForm,
  setFormCartons,
  setFormPack,
  unitSwitch,
  convertFormUnits,
  dismissUnitSwitch,
  previewCBM,
  canAdd,
  isEditingItem = false,
  cancelItemEdit,
  formLoads = 0,
  handleAddToShipment,
  handleAddToDirectory,
  products = [],
  handleProductClick,
  activeProductId,
}) => {
  /* ── Local pack-mode state ── */
  const [packMode, setPackMode]       = useState('single');  // 'single' | 'multiple'
  const [innerPackQty, setInnerPackQty] = useState('');
  const [masterPackQty, setMasterPackQty] = useState('');
  /* A product or line just loaded into the form brings its own pack size. Quantities
     left over in Multi-Tier would override it on save — a pack of 10 became 50. */
  const [seenLoads, setSeenLoads] = useState(formLoads);
  if (seenLoads !== formLoads) {
    setSeenLoads(formLoads);
    setPackMode('single');
    setInnerPackQty('');
    setMasterPackQty('');
  }
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  // Index of the keyboard-highlighted suggestion (-1 = none)
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const inputRef = useRef(null);

  const panelCls = 'panel rounded-2xl shadow-panel';

  /* ── Derived: effective total for multi-tier helper text ── */
  const innerNum  = Number(innerPackQty)  || 0;
  const masterNum = Number(masterPackQty) || 0;
  const multiTotal = innerNum * masterNum;

  /* ── Reset multi fields when switching back to single ── */
  const handlePackModeChange = useCallback((mode) => {
    setPackMode(mode);
    if (mode === 'single') {
      setInnerPackQty('');
      setMasterPackQty('');
    }
  }, []);

  /**
   * Local add wrapper.
   */
  const handleAdd = useCallback(() => {
    if (packMode === 'multiple' && multiTotal > 0) {
      handleAddToShipment({ packSize: multiTotal });
    } else {
      handleAddToShipment();
    }
    if (packMode === 'multiple') {
      setInnerPackQty('');
      setMasterPackQty('');
    }
  }, [packMode, multiTotal, handleAddToShipment]);

  useShortcut(['mod+enter'], () => {
    if (!canAdd) return;
    handleAdd();
    inputRef.current?.focus(); // ready for the next item
  });

  /**
   * Local wrapper for adding to the product directory.
   */
  const handleAddToDir = useCallback(() => {
    const added =
      packMode === 'multiple' && multiTotal > 0
        ? handleAddToDirectory({ packSize: multiTotal })
        : handleAddToDirectory();
    if (added && packMode === 'multiple') {
      setInnerPackQty('');
      setMasterPackQty('');
    }
  }, [packMode, multiTotal, handleAddToDirectory]);

  const handleOpenDropdown = useCallback(() => {
    setIsDropdownOpen(true);
    setHighlightIdx(-1);
  }, []);
  const handleCloseDropdown = useCallback(() => {
    setTimeout(() => {
      setIsDropdownOpen(false);
      setHighlightIdx(-1);
    }, 200);
  }, []);
  const handleNameChange = useCallback((e) => {
    updateForm('name', e.target.value);
    setIsDropdownOpen(true);
    setHighlightIdx(-1);
  }, [updateForm]);

  /* ── Memoized: Filter products for Item Name search dropdown ── */
  const query = (form.name || '').trim().toLowerCase();

  const matchingGroups = useMemo(() => {
    if (!query) return [];
    const grouped = {};
    for (const p of products) {
      const name = p.name.toLowerCase();
      // Basic has no variant picker, so each size is its own suggestion.
      const key = basic ? p.id : name;
      if (name.includes(query)) {
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(p);
      }
    }
    return Object.values(grouped)
      .sort((groupA, groupB) => {
        const aName = groupA[0].name.toLowerCase();
        const bName = groupB[0].name.toLowerCase();
        const aStarts = aName.startsWith(query);
        const bStarts = bName.startsWith(query);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;
        const aWord = aName.includes(` ${query}`);
        const bWord = bName.includes(` ${query}`);
        if (aWord && !bWord) return -1;
        if (!aWord && bWord) return 1;
        return groupA[0].name.localeCompare(groupB[0].name);
      })
      .slice(0, basic ? 8 : 5);
  }, [query, products, basic]);

  /** Shared selection logic for click + Enter key. */
  const selectGroup = useCallback((group) => {
    const product = group[0];
    if (group.length === 1) {
      handleProductClick(product);
    } else {
      updateForm('name', product.name);
    }
    setIsDropdownOpen(false);
    setHighlightIdx(-1);
  }, [handleProductClick, updateForm]);

  /* ── Keyboard navigation: ↑/↓ move, Enter selects, Escape closes ── */
  const handleNameKeyDown = useCallback((e) => {
    if (!isDropdownOpen || matchingGroups.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => (i + 1) % matchingGroups.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => (i <= 0 ? matchingGroups.length - 1 : i - 1));
    } else if (e.key === 'Enter' && highlightIdx >= 0) {
      e.preventDefault();
      selectGroup(matchingGroups[highlightIdx]);
    } else if (e.key === 'Escape') {
      setIsDropdownOpen(false);
      setHighlightIdx(-1);
    }
  }, [isDropdownOpen, matchingGroups, highlightIdx, selectGroup]);

  const availableVariants = useMemo(() => {
    const exactName = (form.name || '').trim().toLowerCase();
    return exactName ? products.filter((p) => p.name.toLowerCase() === exactName) : [];
  }, [form.name, products]);

  /* ── Memoized: effective pack size for derived rows ── */
  const effectivePack = useMemo(
    () => (packMode === 'multiple' ? multiTotal : Number(form.packSize)),
    [packMode, multiTotal, form.packSize]
  );

  const derivedShippers = useMemo(
    () => (form.totalPcs > 0 && effectivePack > 0
      ? Math.ceil(Number(form.totalPcs) / effectivePack)
      : 1),
    [form.totalPcs, effectivePack]
  );

  const weightTotals = useMemo(() => {
    if (!Number(form.netWeight) && !Number(form.grossWeight)) return null;
    const packSizeForWeight = effectivePack > 0 ? effectivePack : 1;
    const netWeightPerUnit = (Number(form.netWeight) || 0) / packSizeForWeight;
    const totalPcsForWeight = form.totalPcs !== '' ? Number(form.totalPcs) || 0 : packSizeForWeight;
    const shippers = form.totalPcs > 0 && effectivePack > 0
      ? Math.ceil(Number(form.totalPcs) / effectivePack)
      : 1;
    return {
      totalNet: (netWeightPerUnit * totalPcsForWeight).toFixed(2),
      totalGross: ((Number(form.grossWeight) || 0) * shippers).toFixed(2),
      perPcsNet: effectivePack > 0 ? ((Number(form.netWeight) || 0) / effectivePack) : 0,
      perPcsGross: effectivePack > 0 ? ((Number(form.grossWeight) || 0) / effectivePack) : 0,
      hasPerPcs: effectivePack > 0 && ((Number(form.netWeight) > 0) || (Number(form.grossWeight) > 0)),
    };
  }, [form.netWeight, form.grossWeight, form.totalPcs, effectivePack]);

  const totalCBM = useMemo(
    () => previewCBM * derivedShippers,
    [previewCBM, derivedShippers]
  );

  return (
    <section className="lg:col-span-3 fade-in" style={{ animationDelay: '0.05s' }}>
      <div className={`${panelCls} p-4 sm:p-5`}>

        {/* ── Section header ── */}
        <div className="flex items-center gap-2 mb-5">
          <div className="w-8 h-8 rounded-lg bg-accent-50 dark:bg-accent-900/40 flex items-center justify-center flex-shrink-0">
            <svg
              className="w-4 h-4 text-accent-600 dark:text-accent-300 no-theme-transition"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
          </div>
          <h2 className="text-base font-bold text-surface-800 dark:text-surface-50 truncate">
            {isEditingItem ? 'Edit Shipment Item' : basic ? 'Add Your Goods' : 'Custom CBM Entry'}
          </h2>
        </div>

        {/* ── Item Name ── */}
        <div className="mb-4 relative">
          <div className="space-y-1.5 min-w-0">
            <label
              htmlFor="item-name"
              className="block text-xs font-semibold text-surface-500 dark:text-surface-300 uppercase tracking-wider truncate"
            >
              Item Name
            </label>
            <div className="relative">
              <input
                id="item-name"
                ref={inputRef}
                type="text"
                value={form.name}
                onChange={handleNameChange}
                onFocus={handleOpenDropdown}
                onBlur={handleCloseDropdown}
                onKeyDown={handleNameKeyDown}
                autoComplete="off"
                role="combobox"
                aria-expanded={isDropdownOpen && matchingGroups.length > 0}
                aria-controls="item-name-listbox"
                aria-activedescendant={
                  isDropdownOpen && matchingGroups[highlightIdx] ? `item-name-option-${highlightIdx}` : undefined
                }
                aria-autocomplete="list"
                className="w-full max-w-full bg-white/80 dark:bg-surface-800/80 border border-surface-200 dark:border-surface-700
                           rounded-xl px-3 py-2.5 text-sm font-medium text-surface-800 dark:text-surface-50
                           focus:outline-none focus:ring-2 focus:ring-accent-500/40 focus:border-accent-400/70
                           placeholder-surface-300 dark:placeholder-surface-500"
                placeholder="Type item name..."
              />
            </div>
          </div>

          {/* ── Dropdown Overlay ── */}
          {isDropdownOpen && matchingGroups.length > 0 && (
            <div
              id="item-name-listbox"
              role="listbox"
              aria-label="Matching products"
              className="absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-xl shadow-lg divide-y divide-surface-100 dark:divide-surface-700"
            >
              {matchingGroups.map((group, idx) => {
                const product = group[0];
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={product.id}
                    id={`item-name-option-${idx}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={isHighlighted}
                    onMouseDown={(e) => {
                      // Prevent input blur before onClick fires
                      e.preventDefault();
                    }}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => selectGroup(group)}
                    className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-2 transition-colors
                      ${isHighlighted
                        ? 'bg-accent-50 dark:bg-accent-900/40'
                        : 'hover:bg-surface-50 dark:hover:bg-surface-700'
                      }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-base flex-shrink-0">{product.icon}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-surface-700 dark:text-surface-50 truncate">
                          {product.name}
                        </p>
                        {group.length > 1 ? (
                          <p className="text-[10px] text-accent-600 dark:text-accent-300 font-semibold truncate">
                            {group.length} variants available
                          </p>
                        ) : (
                          <p className="text-[10px] text-surface-500 dark:text-surface-300 truncate">
                            {product.length > 0
                              ? `${Number(product.length).toFixed(2)}×${Number(product.width).toFixed(2)}×${Number(product.height).toFixed(2)} ${product.unit}`
                              : `pre-calc ${fmtCBM(Number(product.cbmPerShipper) || 0)} m³`} · {product.packSize} pcs
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-accent-600 dark:text-accent-300 shrink-0">
                      Select
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* ── Variant Dropdown ── */}
        {!basic && availableVariants.length > 0 && (
          <div className="mb-4 space-y-1.5 min-w-0 fade-in">
            <label
              htmlFor="variant-select"
              className="block text-xs font-semibold text-surface-500 dark:text-surface-300 uppercase tracking-wider truncate"
            >
              Pack Size / Variant
            </label>
            <div className="relative">
              <select
                id="variant-select"
                onChange={(e) => {
                  const variant = availableVariants.find((v) => v.id === e.target.value);
                  if (variant) {
                    handleProductClick(variant);
                  }
                }}
                value={activeProductId || ""} // Bind to active variant
                className="w-full max-w-full appearance-none bg-accent-50 dark:bg-accent-900/30 border border-accent-200 dark:border-accent-800
                           rounded-xl px-3 py-2.5 pr-10 text-sm font-semibold text-accent-700 dark:text-accent-300
                           focus:outline-none focus:ring-2 focus:ring-accent-500/40
                           hover:bg-accent-50 dark:hover:bg-accent-900/40 transition-colors"
              >
                <option value="" disabled className="bg-white dark:bg-surface-800 text-surface-500 dark:text-surface-300">
                  — Select a variant —
                </option>
                {availableVariants.map((v) => {
                  // Show the raw packing description from the CSV (e.g. "10X100GM")
                  // when available; fall back to numeric packSize + dimensions
                  const hasDims = v.length > 0 && v.width > 0 && v.height > 0;
                  const dimsStr = hasDims ? `${v.length}×${v.width}×${v.height} ${v.unit}` : '';
                  const label = v.packingString
                    ? `${v.packingString}${dimsStr ? ` · ${dimsStr}` : ''}`
                    : `${v.packSize} pcs${dimsStr ? ` · ${dimsStr}` : ''}`;
                  return (
                    <option key={v.id} value={v.id} className="bg-white dark:bg-surface-800 text-surface-800 dark:text-surface-50">
                      {label}
                    </option>
                  );
                })}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-accent-600 dark:text-accent-300">
                <svg className="h-4 w-4 fill-current" viewBox="0 0 20 20">
                  <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" fillRule="evenodd"></path>
                </svg>
              </div>
            </div>
          </div>
        )}

        {/* ── Unit selector ── */}
        <div className="mb-4 space-y-1.5">
          <span id="unit-label" className="block text-xs font-semibold text-surface-500 dark:text-surface-300 uppercase tracking-wider">
            Unit
          </span>
          <div role="group" aria-labelledby="unit-label" className="grid grid-cols-5 gap-1.5">
            {['mm', 'cm', 'inches', 'feet', 'meters'].map((u) => (
              <button
                key={u}
                id={`unit-${u}`}
                onClick={() => updateForm('unit', u)}
                aria-pressed={form.unit === u}
                className={`py-2 px-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wide max-w-full truncate
                  ${form.unit === u
                    ? 'bg-accent-50 dark:bg-accent-900/40 text-accent-700 dark:text-accent-300 border border-accent-300 dark:border-accent-700'
                    : 'bg-surface-50 dark:bg-surface-800 text-surface-500 dark:text-surface-300 border border-surface-200 dark:border-surface-700 hover:border-surface-300 dark:hover:border-surface-700'
                  }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>

        {/* ── Unit switch warning with one-click conversion ── */}
        {unitSwitch && (
          <div className="mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 fade-in">
            <div className="flex items-start gap-2">
              <span className="text-amber-500 flex-shrink-0 mt-0.5">
                <WarningIcon />
              </span>
              <p className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                Dimensions were entered in <strong>{unitSwitch.from}</strong> but are
                now treated as <strong>{unitSwitch.to}</strong>.
              </p>
            </div>
            <div className="flex gap-2 mt-2">
              <button
                type="button"
                onClick={convertFormUnits}
                className="flex-1 py-1.5 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wide bg-amber-500 hover:bg-amber-400 text-white shadow-sm active:scale-[0.98]"
              >
                Convert {unitSwitch.from} → {unitSwitch.to}
              </button>
              <button
                type="button"
                onClick={dismissUnitSwitch}
                className="flex-1 py-1.5 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wide bg-white dark:bg-surface-800 text-amber-700 dark:text-amber-400 border border-amber-300 dark:border-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/60 active:scale-[0.98]"
              >
                Keep values
              </button>
            </div>
          </div>
        )}

        {/* ── Dimensions ── */}
        <div className="grid grid-cols-1 min-[400px]:grid-cols-3 gap-2 mb-4">
          <FormInput
            id="dim-length"
            label="L"
            value={form.length}
            onChange={(v) => updateForm('length', v)}
            suffix={unitAbbr(form.unit)}
          />
          <FormInput
            id="dim-width"
            label="W"
            value={form.width}
            onChange={(v) => updateForm('width', v)}
            suffix={unitAbbr(form.unit)}
          />
          <FormInput
            id="dim-height"
            label="H"
            value={form.height}
            onChange={(v) => updateForm('height', v)}
            suffix={unitAbbr(form.unit)}
          />
        </div>

        {/* ── Basic: cartons, and what is in one ── */}
        {basic && (
          <div className="mb-4 space-y-3">
            <FormInput
              id="carton-count"
              label="Number of cartons"
              value={cartonsOf(form)}
              onChange={setFormCartons}
              min="1"
              step="1"
              suffix="ctn"
            />
            <div className="grid grid-cols-2 gap-2">
              <FormInput id="pack-size" label="Pieces / carton" value={form.packSize} onChange={setFormPack} min="1" step="1" suffix="pcs" />
              <FormInput id="gross-weight" label="Carton weight" value={form.grossWeight} onChange={(v) => updateForm('grossWeight', v)} suffix="kg" />
            </div>
          </div>
        )}

        {/* ══════════════ PACK SIZE SECTION ══════════════ */}
        {!basic && <div className="mb-4 space-y-2">

          {/* ── Pack mode pill-toggle ── */}
          <div className="space-y-1.5">
            <span id="pack-mode-label" className="block text-xs font-semibold text-surface-500 dark:text-surface-300 uppercase tracking-wider">
              Pack Configuration
            </span>
            <div role="group" aria-labelledby="pack-mode-label" className="flex gap-1 p-1 rounded-full bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700">
              {PACK_MODES.map(({ id, label }) => (
                <button
                  key={id}
                  id={`pack-mode-${id}`}
                  onClick={() => handlePackModeChange(id)}
                  aria-pressed={packMode === id}
                  className={`${pillBase} ${packMode === id ? pillActive : pillInactive}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* ── Single-tier: standard Units per Shipper ── */}
          {packMode === 'single' && (
            <div className="fade-in">
              <FormInput
                id="pack-size"
                label="Quantity Per Shipper"
                value={form.packSize}
                onChange={(v) => updateForm('packSize', v)}
                min="1"
                step="1"
                suffix="pcs"
              />
            </div>
          )}

          {/* ── Multi-tier: inner × master grid ── */}
          {packMode === 'multiple' && (
            <div className="fade-in space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <FormInput
                  id="inner-pack-qty"
                  label="Units / Inner Carton"
                  value={innerPackQty}
                  onChange={(v) => setInnerPackQty(v)}
                  min="1"
                  step="1"
                  suffix="pcs"
                />
                <FormInput
                  id="master-pack-qty"
                  label="Inners / Master Carton"
                  value={masterPackQty}
                  onChange={(v) => setMasterPackQty(v)}
                  min="1"
                  step="1"
                  suffix="ctn"
                />
              </div>

              {/* Dynamic helper text */}
              <div
                className={`flex items-center justify-between px-3 py-2 rounded-lg border transition-colors duration-200
                  ${multiTotal > 0
                    ? 'bg-accent-50 dark:bg-accent-900/30 border-accent-200 dark:border-accent-800'
                    : 'bg-surface-50 dark:bg-surface-800/50 border-surface-200 dark:border-surface-700'
                  }`}
              >
                <span className="text-[11px] font-semibold text-surface-500 dark:text-surface-300 uppercase tracking-wider">
                  {innerNum > 0 && masterNum > 0
                    ? `${innerNum} × ${masterNum}`
                    : 'Total'}
                </span>
                <span
                  className={`text-sm font-bold font-mono tabular-nums
                    ${multiTotal > 0
                      ? 'text-accent-600 dark:text-accent-300'
                      : 'text-surface-400 dark:text-surface-500'
                    }`}
                >
                  {multiTotal > 0
                    ? `= ${multiTotal.toLocaleString()} units / master`
                    : '—'}
                </span>
              </div>
            </div>
          )}

          {/* ── Total Pcs (always visible) ── */}
          <FormInput
            id="total-pcs"
            label="Total Pcs"
            value={form.totalPcs || ''}
            onChange={(v) => updateForm('totalPcs', v)}
            min="0"
            step="1"
            suffix="pcs"
          />

          {/* Shipper count derivation row */}
          {form.totalPcs > 0 && effectivePack > 0 ? (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-700">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-surface-500 dark:text-surface-300 font-semibold">
                  {form.totalPcs} ÷ {effectivePack}
                </span>
                <span className="text-sm font-bold font-mono text-emerald-600 dark:text-emerald-400">
                  = {derivedShippers} shippers
                </span>
              </div>
              {Number(form.totalPcs) % effectivePack !== 0 && (
                <p className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-1">
                  ⚠ Last box partial: {Number(form.totalPcs) - (derivedShippers - 1) * effectivePack}/{effectivePack} pcs
                </p>
              )}
            </div>
          ) : null}
        </div>}

        {/* ── Weights ── */}
        {!basic && <div className="grid grid-cols-2 gap-2 mb-2">
          <FormInput
            id="net-weight"
            label="Net Wt/Shipper"
            value={form.netWeight}
            onChange={(v) => updateForm('netWeight', v)}
            suffix="kg"
          />
          <FormInput
            id="gross-weight"
            label="Gross Wt/Shipper"
            value={form.grossWeight}
            onChange={(v) => updateForm('grossWeight', v)}
            suffix="kg"
          />
        </div>}

        {/* Weight totals summary */}
        {!basic && weightTotals && (
          <>
            <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-surface-50 dark:bg-surface-800/50 border border-surface-200 dark:border-surface-700 mb-2">
              <div className="flex flex-col">
                <span className="text-[10px] text-surface-500 dark:text-surface-300 font-semibold uppercase tracking-wider">
                  Total Net Wt
                </span>
                <span className="text-sm font-bold font-mono text-surface-700 dark:text-surface-300">
                  {weightTotals.totalNet} kg
                </span>
              </div>
              <div className="flex flex-col items-end">
                <span className="text-[10px] text-surface-500 dark:text-surface-300 font-semibold uppercase tracking-wider">
                  Total Gross Wt
                </span>
                <span className="text-sm font-bold font-mono text-surface-700 dark:text-surface-300">
                  {weightTotals.totalGross} kg
                </span>
              </div>
            </div>

            {/* Per-pcs weight breakdown */}
            {weightTotals.hasPerPcs ? (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 mb-5">
                <div className="flex flex-col">
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold uppercase tracking-wider">
                    Net Wt / Pcs
                  </span>
                  <span className="text-sm font-bold font-mono text-amber-700 dark:text-amber-300">
                    {weightTotals.perPcsNet.toFixed(3)} kg
                  </span>
                </div>
                <div className="w-px h-8 bg-amber-200 dark:bg-amber-700/50" />
                <div className="flex flex-col items-end">
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold uppercase tracking-wider">
                    Gross Wt / Pcs
                  </span>
                  <span className="text-sm font-bold font-mono text-amber-700 dark:text-amber-300">
                    {weightTotals.perPcsGross.toFixed(3)} kg
                  </span>
                </div>
              </div>
            ) : <div className="mb-5" />}
          </>
        )}

        {/* ── Volume preview ── */}
        {!basic && previewCBM > 0 && (
          <div className="mb-2 p-3 rounded-xl bg-accent-50 dark:bg-accent-900/30 border border-accent-200 dark:border-accent-800 fade-in">
            <div className="flex justify-between items-center gap-2">
              <span className="text-xs text-surface-500 dark:text-surface-300 uppercase tracking-wider font-semibold flex items-center gap-1.5">
                Volume Preview
                {form.presetCBM > 0 && !form.length && !form.width && !form.height && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-accent-100 dark:bg-accent-900/50 text-accent-600 dark:text-accent-300 border border-accent-200 dark:border-accent-700 uppercase tracking-wide">
                    pre-calc
                  </span>
                )}
              </span>
              <span className="text-base font-bold font-mono text-accent-600 dark:text-accent-300 tabular-nums">
                {fmtCBM(previewCBM)} m³
              </span>
            </div>
          </div>
        )}

        {/* ── CBM breakdown ── */}
        {previewCBM > 0 && (
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-accent-50 dark:bg-accent-900/30 border border-accent-200 dark:border-accent-800 mb-4">
            <div className="flex flex-col">
              <span className="text-[10px] text-surface-500 dark:text-surface-300 font-semibold uppercase tracking-wider">
                {basic ? 'CBM / carton' : 'CBM / Shipper'}
              </span>
              <span className="text-sm font-bold font-mono text-surface-700 dark:text-surface-300">
                {fmtCBM(previewCBM)} m³
              </span>
            </div>
            <div className="flex flex-col items-end">
              <span className="text-[10px] text-surface-500 dark:text-surface-300 font-semibold uppercase tracking-wider">
                Total CBM
              </span>
              <span className="text-sm font-bold font-mono text-accent-600 dark:text-accent-300">
                {fmtCBM(totalCBM)} m³
              </span>
              {basic && Number(form.grossWeight) > 0 && (
                <span className="text-[11px] font-bold font-mono text-surface-700 dark:text-surface-300">
                  {weightTotals.totalGross} kg
                </span>
              )}
            </div>
          </div>
        )}

        {/* ── Add buttons ── */}
        <div className="flex flex-col gap-2">
          <button
            id="add-to-shipment-btn"
            onClick={handleAdd}
            disabled={!canAdd}
            className={`w-full max-w-full py-3 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2
              ${canAdd
                ? 'bg-accent-600 text-white hover:bg-accent-700 active:scale-[0.98]'
                : 'bg-surface-100 dark:bg-surface-700 text-surface-500 dark:text-surface-300 cursor-not-allowed border border-surface-200 dark:border-surface-700'
              }`}
          >
            {isEditingItem ? 'Update Item' : <><PlusIcon /> Add to Shipment</>}
          </button>

          {isEditingItem ? (
            <button
              id="cancel-edit-btn"
              type="button"
              onClick={cancelItemEdit}
              className="w-full max-w-full py-2.5 px-4 rounded-xl font-bold text-sm flex items-center justify-center bg-white dark:bg-surface-800 text-surface-700 dark:text-surface-200 border border-surface-200 dark:border-surface-700 hover:bg-surface-50 dark:hover:bg-surface-700 active:scale-[0.98]"
            >
              Cancel Edit
            </button>
          ) : (
          <button
            id="add-to-directory-btn"
            onClick={handleAddToDir}
            disabled={!canAdd}
            className={`w-full max-w-full py-2.5 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2
              ${canAdd
                ? 'bg-white dark:bg-surface-800 text-accent-600 dark:text-accent-300 border border-accent-200 dark:border-accent-700 hover:bg-accent-50 dark:hover:bg-accent-900/30 active:scale-[0.98] transition-colors'
                : 'bg-transparent text-surface-500 dark:text-surface-300 cursor-not-allowed border border-surface-200 dark:border-surface-700'
              }`}
          >
            <PlusIcon /> Add to Product Directory
          </button>
          )}
        </div>
      </div>
    </section>
  );
});

CustomCBMForm.displayName = 'CustomCBMForm';

export default CustomCBMForm;
