/**
 * useShipment — Manages all shipment-related state and business logic.
 *
 * Works on whichever saved shipment is open; the list itself lives in `useShipments`.
 *
 * This hook encapsulates: product directory, shipment items, the CBM form,
 * totals computation, freight/container calculations, and all CRUD operations.
 */
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  calcCBM,
  convertDim,
  EMPTY_CUSTOM_CONTAINER,
} from '../utils/calculations';
import { withCartons, withPack } from '../utils/entryForm';
import { EMPTY_TRADE_META, genItemId, metaToRaw } from '../utils/shipmentStore';
import { computeFreight } from '../utils/freight';
import { mergeProducts } from '../utils/deduplication';
import { useAutosave } from './useAutosave';
import { useShipments } from './useShipments';
import { IMPORT_COLORS, IMPORT_ICONS } from '../utils/fileParser';
import { clampInt } from '../utils/numbers';
import { takeNotice } from '../utils/pendingNotice';
import { downloadText, localDateStamp, MIME } from '../utils/export/files';
import {
  computeTotals,
  itemFromForm,
  itemFromProduct,
  itemsFromImport,
  netPerShipper,
  tradeFieldsForForm,
  updateItem,
} from '../utils/shipmentItems';
import {
  isProductsIntact,
  migrateProducts,
  wrap,
} from '../utils/schema';
import {
  STORAGE_KEYS,
  readPersisted,
  writeJSON,
  hasDamagedData,
  collectDamagedData,
  discardDamagedData,
  putRawData,
  pruneRawData,
} from '../utils/storage';

/** Shipment quantities above this are always a typo, and unbounded values
    produce Infinity totals that poison every downstream calculation. */
const MAX_QTY = 1_000_000;

const EMPTY_FORM = {
  unit: 'cm',
  length: '',
  width: '',
  height: '',
  packSize: 1,
  netWeight: '',
  grossWeight: '',
  name: '',
  totalPcs: '',
  cartons: '',    // only when typed as a carton count, see utils/entryForm.js
  presetCBM: '',  // for products with pre-calculated CBM (no L/W/H dims)
  packingString: '',
};

/**
 * Load + normalise the persisted product directory.
 * Everything goes through the schema layer, so a corrupt or legacy payload
 * degrades to an empty list instead of crashing the first render.
 */
const loadProducts = () =>
  migrateProducts(readPersisted(STORAGE_KEYS.products, isProductsIntact)).items;

/**
 * Per-item fields the inline editor may touch.
 *
 * A whitelist rather than an open patch: dimensions and weights feed CBM and every
 * total, and they already have one editing path through the form. Two paths to the
 * same derived state is how they drift apart.
 */
export const ITEM_TRADE_FIELDS = ['hsCode', 'unitPrice', 'origin', 'marks', 'sku', 'notes'];

export function useShipment() {
  /* ── Product directory — persisted in localStorage ── */
  const [products, setProducts] = useState(loadProducts);

  /* ── Notice / toast system (import results, undo, storage errors) ── */
  const [notice, setNotice] = useState(null);
  const noticeTimerRef = useRef(null);
  const storageWarnedRef = useRef(false);

  const dismissNotice = useCallback(() => {
    clearTimeout(noticeTimerRef.current);
    setNotice(null);
  }, []);

  /** Show a toast. A `duration` of 0 keeps it up until it is dismissed. */
  const showNotice = useCallback((n, duration = 4000) => {
    clearTimeout(noticeTimerRef.current);
    setNotice({ id: Date.now(), ...n });
    if (duration > 0) noticeTimerRef.current = setTimeout(() => setNotice(null), duration);
  }, []);

  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);

  /* Saved data that could not be read was set aside while loading. Say so on every
     visit until it has been downloaded — only then is the copy dropped. Deferred a
     tick so it runs after every hook, including the company profile, has loaded. */
  useEffect(() => {
    const timer = setTimeout(() => {
      const left = takeNotice();
      if (!hasDamagedData()) {
        if (left) showNotice(left, 6000);
        return;
      }
      showNotice(
        {
          type: 'error',
          message: 'Some saved data could not be read',
          detail: 'A copy was kept. Download it before you carry on.',
          action: {
            label: 'Download',
            onClick: () => {
              const { keys, file } = collectDamagedData();
              downloadText(
                JSON.stringify(file, null, 2),
                `cbm-damaged-data_${localDateStamp()}.json`,
                MIME.json
              );
              discardDamagedData(keys);
            },
          },
        },
        0
      );
    }, 0);
    return () => clearTimeout(timer);
  }, [showNotice]);

  /** Surface localStorage failures once instead of silently losing data. */
  const reportStorageError = useCallback(() => {
    if (storageWarnedRef.current) return;
    storageWarnedRef.current = true;
    showNotice(
      {
        type: 'error',
        message: 'Browser storage is full',
        detail:
          'New changes may not be saved. Delete a saved shipment or products you no longer need.',
      },
      8000
    );
  }, [showNotice]);

  useAutosave(
    useCallback(() => {
      /* rawData holds every original CSV/Excel column and can run to hundreds of
         KB, which exhausts the ~5 MB localStorage quota. It is stripped here and
         written to IndexedDB instead — so unlike before, it now survives a page
         refresh and the Product Summary modal keeps working. */
      const lean = products.map((p) => {
        const copy = { ...p };
        delete copy.rawData;
        return copy;
      });
      const res = writeJSON(STORAGE_KEYS.products, wrap(lean));
      if (!res.ok) reportStorageError();

      const withRaw = products.filter((p) => p.rawData);
      if (withRaw.length > 0) putRawData(withRaw);
      // Damaged catalog: its products are not in the list, so leave their rows alone.
      if (!hasDamagedData()) pruneRawData(products.map((p) => p.id));
    }, [products, reportStorageError])
  );

  /* ── Modal state ── */
  const [importOpen, setImportOpen] = useState(false);
  const [manualAddOpen, setManualAddOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);

  /* ── Product directory search ── */
  const [productSearch, setProductSearch] = useState('');
  const filteredProducts = useMemo(() => {
    if (!productSearch.trim()) return products;
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => p.name.toLowerCase().includes(q));
  }, [products, productSearch]);

  /* ── CBM form ── */
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [activeProductId, setActiveProductId] = useState(null);
  const [flashId, setFlashId] = useState(null);
  // { from, to } while dimensions entered in one unit are re-labelled as another
  const [unitSwitch, setUnitSwitch] = useState(null);
  /* The shipment line loaded in the form. It stays in the shipment while it is being
     edited, so abandoning the edit — or reloading mid-way — can never lose it. */
  const [editingItemId, setEditingItemId] = useState(null);
  /* Counts how often the form has been filled from a product or line, so the form
     component can drop its own half-entered Multi-Tier quantities when it happens. */
  const [formLoads, setFormLoads] = useState(0);

  /** Empty the form and drop whatever it was pointing at. */
  const resetForm = useCallback(() => {
    setForm({ ...EMPTY_FORM });
    setActiveProductId(null);
    setUnitSwitch(null);
    setEditingItemId(null);
  }, []);

  /* ── Saved shipments — the active one is what everything below works on ── */
  const {
    shipments,
    active,
    patch,
    actions: shipmentActions,
  } = useShipments({ showNotice, reportStorageError });
  const activeShipmentId = active.id;
  const shipment = active.items;

  /* Both setters are bound to the shipment on screen when they were made, so an Undo
     pressed after switching still lands in the shipment it belongs to. */
  const setShipment = useCallback(
    (update) => patch(activeShipmentId, 'items', update),
    [patch, activeShipmentId]
  );
  const setMeta = useCallback(
    (update) => patch(activeShipmentId, 'meta', update),
    [patch, activeShipmentId]
  );

  /* A line being edited belongs to the shipment it came from. */
  const [formShipmentId, setFormShipmentId] = useState(activeShipmentId);
  if (formShipmentId !== activeShipmentId) {
    setFormShipmentId(activeShipmentId);
    if (editingItemId) resetForm();
  }

  const {
    poNumber,
    containerType,
    freightMode,
    customContainer,
    destinationCountry,
    carrierProfile,
    ruleOverrides,
    loading,
    costs,
    handling,
    trade,
  } = active.meta;
  const setPoNumber = useCallback(
    (v) => setMeta((m) => ({ ...m, poNumber: v })),
    [setMeta]
  );
  const setContainerType = useCallback(
    (v) => setMeta((m) => ({ ...m, containerType: v })),
    [setMeta]
  );
  const setFreightMode = useCallback(
    (v) => setMeta((m) => ({ ...m, freightMode: v })),
    [setMeta]
  );
  /** Patch one field of the user-defined container without losing the others. */
  const updateCustomContainer = useCallback(
    (field, value) =>
      setMeta((m) => ({
        ...m,
        customContainer: {
          ...(m.customContainer || EMPTY_CUSTOM_CONTAINER),
          [field]: value,
        },
      })),
    [setMeta]
  );

  /* Destination and carrier are independent selectors on purpose — see the
     note in freight.js. Neither derives from the other. */
  const setDestinationCountry = useCallback(
    (v) => setMeta((m) => ({ ...m, destinationCountry: v })),
    [setMeta]
  );
  const setCarrierProfile = useCallback(
    (v) => setMeta((m) => ({ ...m, carrierProfile: v })),
    [setMeta]
  );
  /**
   * Patch one rule override. Blanking a field **deletes** it rather than storing
   * `''`: an override's whole meaning is "this value instead of the profile's", so
   * an empty one must disappear and let resolution fall through again.
   */
  const updateRuleOverride = useCallback((field, value) => {
    setMeta((m) => {
      const next = { ...(m.ruleOverrides || {}) };
      if (value === '' || value === null || value === undefined) delete next[field];
      else next[field] = value;
      return { ...m, ruleOverrides: next };
    });
  }, [setMeta]);

  /** Drop every override at once — the "reset to researched defaults" affordance. */
  const resetRuleOverrides = useCallback(
    () => setMeta((m) => ({ ...m, ruleOverrides: {} })),
    [setMeta]
  );

  /**
   * Patch one trade-metadata field (invoice number, ports, Incoterm, parties…).
   *
   * Blanks are kept here rather than deleted, unlike `updateRuleOverride`: an empty
   * Port of Discharge means "not filled in", which is a normal resting state the
   * documents already omit, not an override that must fall through to a profile.
   */
  const updateTradeMeta = useCallback(
    (field, value) =>
      setMeta((m) => ({
        ...m,
        trade: { ...(m.trade || EMPTY_TRADE_META), [field]: value },
      })),
    [setMeta]
  );

  /** Change the freight rates: a new set, or a function of the current one. */
  const setCosts = useCallback(
    (next) => setMeta((m) => ({ ...m, costs: typeof next === 'function' ? next(m.costs) : next })),
    [setMeta]
  );

  /** Which handling marks the carton labels carry. */
  const setHandling = useCallback((next) => setMeta((m) => ({ ...m, handling: next })), [setMeta]);

  /** Patch one setting of how the container is loaded. */
  const updateLoading = useCallback(
    (field, value) => setMeta((m) => ({ ...m, loading: { ...m.loading, [field]: value } })),
    [setMeta]
  );

  /* ── Form updater ── */
  const updateForm = useCallback((field, value) => {
    if (field === 'unit') {
      setForm((p) => {
        const hasDims = p.length > 0 || p.width > 0 || p.height > 0;
        if (hasDims && value !== p.unit)
          setUnitSwitch((u) => ({ from: u?.from ?? p.unit, to: value }));
        else setUnitSwitch(null);
        return { ...p, [field]: value };
      });
    } else if (field === 'totalPcs') {
      setForm((p) => ({ ...p, totalPcs: value, cartons: '' })); // pieces typed directly win
    } else {
      setForm((p) => ({ ...p, [field]: value }));
    }
  }, []);

  /* Basic counts in cartons; the pieces follow. */
  const setFormCartons = useCallback((v) => setForm((p) => withCartons(p, v)), []);
  const setFormPack = useCallback((v) => setForm((p) => withPack(p, v)), []);

  /** One-click conversion of the entered L/W/H from the previous unit. */
  const convertFormUnits = useCallback(() => {
    setUnitSwitch((u) => {
      if (u) {
        setForm((p) => ({
          ...p,
          length: p.length ? convertDim(p.length, u.from, u.to) : p.length,
          width: p.width ? convertDim(p.width, u.from, u.to) : p.width,
          height: p.height ? convertDim(p.height, u.from, u.to) : p.height,
        }));
      }
      return null;
    });
  }, []);

  const dismissUnitSwitch = useCallback(() => setUnitSwitch(null), []);

  /* ── Smart de-duplicating import handler ── */
  const handleImportComplete = useCallback(
    (incoming, meta = {}) => {
      const list = incoming || [];

      /* Import straight into the shipment. Honours a mapped Quantity column, so a
         file that already carries carton counts becomes a costed shipment in one
         step instead of a catalog the user then has to re-enter by hand. */
      if (meta.importTarget === 'shipment') {
        const items = itemsFromImport(list, MAX_QTY).map((i) => ({ ...i, id: genItemId() }));

        setShipment((prev) => [...prev, ...items]);
        const dropped = list.length - items.length;
        showNotice({
          type: 'success',
          message: items.length > 0 ? 'Added to shipment' : 'Nothing to add',
          detail:
            `${items.length} item${items.length === 1 ? '' : 's'} added` +
            (dropped > 0 ? ` · ${dropped} had no usable volume` : '') +
            (meta.skippedInFile > 0 ? ` · ${meta.skippedInFile} rejected` : ''),
        });
        setImportOpen(false);
        return;
      }

      setProducts((prev) => {
        const { nextProducts, added, skipped } = mergeProducts(prev, list);
        const totalSkipped = skipped + (meta.skippedInFile || 0);
        showNotice({
          type: 'success',
          message: added > 0 ? 'Import complete!' : 'Nothing new to import',
          detail:
            `${added} added` +
            (totalSkipped > 0 ? ` · ${totalSkipped} skipped (duplicates/invalid)` : ''),
        });
        return nextProducts;
      });
      setImportOpen(false);
    },
    [showNotice, setShipment]
  );

  /** Add one product to the directory, or say why not. @returns {boolean} Whether it was added. */
  const addProduct = useCallback(
    (product) => {
      const { nextProducts, added } = mergeProducts(products, [product]);
      if (added === 0) {
        showNotice({
          type: 'error',
          message: 'Already in your directory',
          detail: `"${product.name}" is saved with the same size, pack and weights.`,
        });
        return false;
      }
      setProducts(nextProducts);
      return true;
    },
    [products, showNotice]
  );

  /* ── Save/Edit/Delete product handlers ── */
  const handleSaveProduct = useCallback((savedProduct) => {
    if (editingProduct) {
      setProducts((prev) =>
        prev.map((p) => (p.id === editingProduct.id ? savedProduct : p))
      );
      if (activeProductId === editingProduct.id) {
        setFormLoads((n) => n + 1);
        setForm((prev) => ({
          unit: savedProduct.unit,
          length: savedProduct.length,
          width: savedProduct.width,
          height: savedProduct.height,
          packSize: savedProduct.packSize,
          netWeight: netPerShipper(savedProduct),
          grossWeight: savedProduct.grossWeightPerShipper,
          name: savedProduct.name,
          totalPcs: prev.totalPcs,
          presetCBM:
            !savedProduct.length && !savedProduct.width && !savedProduct.height
              ? savedProduct.cbmPerShipper || 0
              : 0,
          packingString: savedProduct.packingString || '',
          ...(prev.cartons !== '' ? withCartons({ packSize: savedProduct.packSize }, prev.cartons) : { cartons: '' }),
        }));
      }
      setEditingProduct(null);
    } else {
      addProduct(savedProduct);
    }
  }, [editingProduct, activeProductId, addProduct]);

  const handleEditProduct = useCallback((product) => {
    setEditingProduct(product);
    setManualAddOpen(true);
  }, []);

  /* Closes the manual-add/edit modal AND always clears the editing target.
     Without this, dismissing via backdrop leaves editingProduct set, so
     the next "Add" click would re-open with the previous product pre-filled. */
  const handleCloseManualModal = useCallback(() => {
    setManualAddOpen(false);
    setEditingProduct(null);
  }, []);

  const handleDeleteProduct = useCallback(
    (id) => {
      setProducts((prev) => {
        const idx = prev.findIndex((p) => p.id === id);
        if (idx === -1) return prev;
        const removed = prev[idx];
        showNotice(
          {
            type: 'undo',
            message: `Deleted "${removed.name}"`,
            onUndo: () =>
              setProducts((cur) => {
                const next = [...cur];
                next.splice(Math.min(idx, next.length), 0, removed);
                return next;
              }),
          },
          6000
        );
        return prev.filter((p) => p.id !== id);
      });
      if (activeProductId === id) resetForm();
    },
    [activeProductId, showNotice, resetForm]
  );

  /* ── Product click → populate form ── */
  const handleProductClick = useCallback((product) => {
    if (activeProductId === product.id) {
      resetForm();
    } else {
      setEditingItemId(null);
      setActiveProductId(product.id);
      setFormLoads((n) => n + 1);
      setForm((prev) => ({
        unit: product.unit,
        length: product.length,
        width: product.width,
        height: product.height,
        packSize: product.packSize,
        netWeight: netPerShipper(product),
        grossWeight: product.grossWeightPerShipper,
        name: product.name,
        totalPcs: prev.totalPcs,
        presetCBM:
          !product.length && !product.width && !product.height
            ? product.cbmPerShipper || 0
            : 0,
        packingString: product.packingString || '',
        // Cartons already typed stay as cartons, whatever this product packs in each.
        ...(prev.cartons !== '' ? withCartons({ packSize: product.packSize }, prev.cartons) : { cartons: '' }),
      }));
    }
    setUnitSwitch(null);
  }, [activeProductId, resetForm]);

  /* ── Add the form to the shipment, or save it back onto the line being edited ── */
  const handleAddToShipment = useCallback((overrides = {}) => {
    const finalForm = { ...form, ...overrides };
    const fields = itemFromForm(finalForm);
    if (!fields) return;

    const id = editingItemId ?? genItemId();
    if (editingItemId) {
      setShipment((p) => updateItem(p, id, fields));
    } else {
      const product = products.find((p) => p.id === activeProductId);
      setShipment((p) => [...p, { id, ...tradeFieldsForForm(finalForm, product), ...fields }]);
    }
    setFlashId(id);
    setTimeout(() => setFlashId(null), 800);
    resetForm();
  }, [form, editingItemId, products, activeProductId, resetForm, setShipment]);

  /* ── Drag & Drop directly to shipment ── */
  const handleAddProductToShipment = useCallback((product) => {
    const fields = itemFromProduct(product);
    if (!fields) return;
    const id = genItemId();
    setShipment((p) => [...p, { id, ...fields }]);
    setFlashId(id);
    setTimeout(() => setFlashId(null), 800);
  }, [setShipment]);

  /* ── Add item to product directory ── */
  const handleAddToDirectory = useCallback((overrides = {}) => {
    const finalForm = { ...form, ...overrides };
    const hasDims =
      Number(finalForm.length) > 0 &&
      Number(finalForm.width) > 0 &&
      Number(finalForm.height) > 0;
    const hasPreset = Number(finalForm.presetCBM) > 0;
    if (!hasDims && !hasPreset) return false;
    const cbmPerShipper = hasDims
      ? calcCBM(finalForm.length, finalForm.width, finalForm.height, finalForm.unit)
      : Number(finalForm.presetCBM) || 0;

    const style = IMPORT_COLORS[Math.floor(Math.random() * IMPORT_COLORS.length)];
    const icon = IMPORT_ICONS[Math.floor(Math.random() * IMPORT_ICONS.length)];

    const newProduct = {
      id: `manual-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      name: finalForm.name || 'Custom Item',
      description: 'Manually added',
      icon,
      color: style.color,
      border: style.border,
      unit: finalForm.unit,
      length: Number(finalForm.length) || 0,
      width: Number(finalForm.width) || 0,
      height: Number(finalForm.height) || 0,
      packSize: Number(finalForm.packSize) || 1,
      netWeightPerUnit: (Number(finalForm.netWeight) || 0) / (Number(finalForm.packSize) || 1),
      grossWeightPerShipper: Number(finalForm.grossWeight) || 0,
      cbmPerShipper,
      packingString: finalForm.packingString || '',
    };

    // Already there: keep what was typed, so it can be changed rather than retyped.
    const added = addProduct(newProduct);
    if (added) resetForm();
    return added;
  }, [form, resetForm, addProduct]);

  /* ── Remove item (instant, with undo) ── */
  const handleRemove = useCallback(
    (id) => {
      const idx = shipment.findIndex((i) => i.id === id);
      if (idx === -1) return;
      const removed = shipment[idx];
      setShipment((prev) => prev.filter((i) => i.id !== id));
      showNotice(
        {
          type: 'undo',
          message: `Removed "${removed.name}"`,
          onUndo: () =>
            setShipment((cur) => {
              const next = [...cur];
              next.splice(Math.min(idx, next.length), 0, removed);
              return next;
            }),
        },
        6000
      );
      if (editingItemId === id) resetForm();
    },
    [shipment, setShipment, showNotice, editingItemId, resetForm]
  );

  /* ── Change quantity — preserves a partial last box ── */
  const handleQuantityChange = useCallback(
    (id, qty) =>
      setShipment((p) =>
        p.map((i) => {
          if (i.id !== id) return i;
          /* clampInt, not Math.max(1, qty): `Math.max(1, NaN)` is NaN, which then
             propagated into totalPcs and every downstream total, rendering as
             "NaN" across the UI and exports. It also caps absurd pasted values. */
          const newQty = clampInt(qty, 1, MAX_QTY);
          const pack = clampInt(i.packSize, 1);
          const currentQty = clampInt(i.quantity, 1);
          const currentPcs = clampInt(i.totalPcs, 0) || currentQty * pack;
          // Pieces in the current last box (partial boxes stay partial)
          const lastBox = currentPcs - (currentQty - 1) * pack;
          const safeLast = lastBox > 0 && lastBox <= pack ? lastBox : pack;
          return {
            ...i,
            quantity: newQty,
            totalPcs: (newQty - 1) * pack + safeLast,
          };
        })
      ),
    [setShipment]
  );

  /**
   * Patch one trade field on one shipment line.
   *
   * Scoped to the fields the documents print — HS code, unit price, origin, marks,
   * SKU, notes — and deliberately **not** dimensions or weights. Those recompute
   * CBM and totals, which is what `handleEditItem` and the form exist for; letting
   * an inline cell change them would give two paths to the same derived state.
   *
   * @param {string} id
   * @param {'hsCode'|'unitPrice'|'origin'|'marks'|'sku'|'notes'} field
   * @param {string} value - Raw input text; coerced on persist by `normalizeShipmentItem`.
   */
  const updateItemTradeField = useCallback((id, field, value) => {
    if (!ITEM_TRADE_FIELDS.includes(field)) return;
    setShipment((p) => p.map((i) => (i.id === id ? { ...i, [field]: value } : i)));
  }, [setShipment]);

  /** How one line may be loaded: `canTilt` (on its side) or `noStack` (nothing on top). */
  const setItemLoading = useCallback(
    (id, field, value) => setShipment((p) => updateItem(p, id, { [field]: value })),
    [setShipment]
  );

  /* ── Edit item — load it into the form; the line itself is untouched until saved ── */
  const handleEditItem = useCallback((item) => {
    setForm({
      unit: item.unit,
      length: item.length,
      width: item.width,
      height: item.height,
      packSize: item.packSize,
      netWeight: netPerShipper(item),
      grossWeight: item.grossWeightPerShipper,
      name: item.name,
      totalPcs: item.totalPcs || item.packSize * item.quantity,
      presetCBM:
        !item.length && !item.width && !item.height
          ? item.cbmPerShipper || 0
          : 0,
      packingString: item.packingString || '',
      cartons: '',
    });
    setEditingItemId(item.id);
    setFormLoads((n) => n + 1);
    setActiveProductId(null);
    setUnitSwitch(null);
  }, []);

  /* ── Duplicate item ── */
  const handleDuplicateItem = useCallback((item) => {
    const dup = { ...item, id: genItemId() };
    setShipment((p) => [...p, dup]);
    setFlashId(dup.id);
    setTimeout(() => setFlashId(null), 800);
  }, [setShipment]);

  /* ── Clear shipment (instant, with undo) ── */
  const clearShipment = useCallback(() => {
    if (shipment.length === 0) return;
    setShipment([]);
    showNotice(
      {
        type: 'undo',
        message: `Cleared ${shipment.length} shipment item${shipment.length !== 1 ? 's' : ''}`,
        onUndo: () => setShipment(shipment),
      },
      6000
    );
    if (editingItemId) resetForm();
  }, [shipment, setShipment, showNotice, editingItemId, resetForm]);

  /* ── Clear product directory (instant, with undo) ── */
  const clearDirectory = useCallback(() => {
    setProducts((prev) => {
      if (prev.length === 0) return prev;
      const snapshot = prev;
      showNotice(
        {
          type: 'undo',
          message: `Cleared ${snapshot.length} product${snapshot.length !== 1 ? 's' : ''} from directory`,
          onUndo: () => setProducts(snapshot),
        },
        6000
      );
      return [];
    });
    resetForm();
  }, [showNotice, resetForm]);


  /* ══════════════ Computed values ══════════════ */

  const totals = useMemo(() => computeTotals(shipment), [shipment]);

  /* Every freight and container figure comes from one auditable computation, so
     the UI and the exports can never disagree. `computeFreight` measures volume
     per piece and applies the carrier's own divisor and round-up rather than the
     aggregate `cbm × factor` shorthand this used to use, and derates the container
     payload to the destination's road limit when one is known. */
  const freight = useMemo(
    () =>
      computeFreight({
        items: shipment,
        totals,
        mode: freightMode,
        container: containerType,
        customContainer,
        country: destinationCountry,
        carrier: carrierProfile,
        overrides: ruleOverrides,
      }),
    [
      shipment,
      totals,
      freightMode,
      containerType,
      customContainer,
      destinationCountry,
      carrierProfile,
      ruleOverrides,
    ]
  );

  /* The resolved container, or null for LCL / loose cargo and for a custom entry
     with nothing in it yet. Consumers must handle null. */
  const container = freight.container;

  /* Declared before the utilization memos below, which read the governing payload
     cap off it. */
  const containerPlan = freight.containerPlan;

  /* Kept as named values because they are what the UI labels; both now derive
     from `freight` instead of being computed a second, divergent way. */
  const volumetricWeight = freight.volumetricKg;
  const chargeableWeight = freight.chargeableKg;

  /* Container utilization — deliberately NOT capped at 100 so an overfilled
     container is impossible to miss. */
  const containerPct = useMemo(() => {
    const cap = container?.cbm;
    if (!cap) return 0;
    return (totals.cbm / cap) * 100;
  }, [totals.cbm, container]);

  /* Payload utilization — dense cargo hits the weight limit long before the
     container is volumetrically full.

     Measured against the *governing* cap, not the ISO rating: on a US road lane a
     40' HC is capped ~5 t below its plate, and a bar that fills to 80% against an
     unreachable number is worse than no bar at all. `payloadCapKg` is the ISO
     figure whenever no road limit binds, so this is unchanged by default. */
  const payloadPct = useMemo(() => {
    const max = containerPlan?.payloadCapKg || container?.maxPayloadKg;
    if (!max) return 0;
    return (totals.grossWeight / max) * 100;
  }, [totals.grossWeight, container, containerPlan]);

  const previewCBM = useMemo(() => {
    const hasDims =
      Number(form.length) > 0 &&
      Number(form.width) > 0 &&
      Number(form.height) > 0;
    if (hasDims)
      return calcCBM(form.length, form.width, form.height, form.unit);
    if (Number(form.presetCBM) > 0) return Number(form.presetCBM);
    return 0;
  }, [form.length, form.width, form.height, form.unit, form.presetCBM]);

  const canAdd =
    (Number(form.length) > 0 &&
      Number(form.width) > 0 &&
      Number(form.height) > 0) ||
    Number(form.presetCBM) > 0;

  /**
   * The single metadata object every exporter takes.
   *
   * Assembled here rather than in each export call site so a new field is wired in
   * one place, and so `ActiveShipment` does not have to know which of the fifteen
   * meta values a given document happens to read.
   */
  const exportMeta = useMemo(() => metaToRaw(active.meta), [active.meta]);

  return {
    // Product directory
    products,
    filteredProducts,
    productSearch,
    setProductSearch,
    activeProductId,

    // Modal state
    importOpen,
    setImportOpen,
    manualAddOpen,
    setManualAddOpen,
    editingProduct,

    // Notices / undo
    notice,
    showNotice,
    dismissNotice,

    // Form
    form,
    updateForm,
    setFormCartons,
    setFormPack,
    unitSwitch,
    convertFormUnits,
    dismissUnitSwitch,
    previewCBM,
    canAdd,
    editingItemId,
    cancelItemEdit: resetForm,
    formLoads,

    // Saved shipments
    shipments,
    activeShipmentId,
    shipmentActions,

    // Shipment
    shipment,
    flashId,
    poNumber,
    setPoNumber,
    containerType,
    setContainerType,
    customContainer,
    updateCustomContainer,
    freightMode,
    setFreightMode,

    // Trade metadata for the export documents
    trade,
    updateTradeMeta,
    exportMeta,

    // Country & carrier rule profiles
    destinationCountry,
    setDestinationCountry,
    carrierProfile,
    setCarrierProfile,
    ruleOverrides,
    updateRuleOverride,
    resetRuleOverrides,

    // Computed
    totals,
    freight,
    container,
    volumetricWeight,
    chargeableWeight,
    containerPct,
    payloadPct,
    containerPlan,

    // Handlers
    handleAddProductToShipment,
    handleImportComplete,
    handleSaveProduct,
    handleEditProduct,
    handleCloseManualModal,
    handleDeleteProduct,
    handleProductClick,
    handleAddToShipment,
    handleAddToDirectory,
    handleRemove,
    handleQuantityChange,
    updateItemTradeField,
    loading,
    updateLoading,
    setItemLoading,
    costs,
    setCosts,
    handling,
    setHandling,
    handleEditItem,
    handleDuplicateItem,
    clearShipment,
    clearDirectory,

    /* Exposed so sibling hooks that persist their own keys — `useCompanyProfile` —
       report a quota failure through the same toast rather than each growing its
       own notification path. */
    reportStorageError,
  };
}
