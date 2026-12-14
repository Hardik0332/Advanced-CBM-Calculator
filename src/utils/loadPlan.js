/**
 * From a shipment to a loading plan.
 *
 * `packing.js` knows boxes and spaces. This knows cartons, pallets and containers: it
 * turns shipment lines into things to pack, optionally builds pallets first, and describes
 * the result in the terms the screen shows.
 */
import { toCm } from './calculations';
import { clampInt, safeNonNegative } from './numbers';
import { cartonsOf, floorCount, pack, roomFor } from './packing';

/** Pallets on offer, with typical empty weights. Sizes in cm. */
export const PALLETS = {
  euro: { label: 'Euro, 120 × 80 cm', l: 120, w: 80, base: 14.4, tareKg: 25 },
  standard: { label: 'Standard, 120 × 100 cm', l: 120, w: 100, base: 14.4, tareKg: 28 },
  asia: { label: 'Asia, 110 × 110 cm', l: 110, w: 110, base: 14.4, tareKg: 25 },
  us: { label: 'US, 48 × 40 in', l: 121.9, w: 101.6, base: 14.4, tareKg: 22 },
};

/** `pallet: ''` loads loose cartons. */
export const DEFAULT_LOADING = { pallet: '', palletHeightCm: 180, palletMaxKg: 1000, stackPallets: false };

export const normalizeLoading = (raw) => ({
  pallet: Object.hasOwn(PALLETS, raw?.pallet) ? raw.pallet : '',
  palletHeightCm: safeNonNegative(raw?.palletHeightCm) || DEFAULT_LOADING.palletHeightCm,
  palletMaxKg: safeNonNegative(raw?.palletMaxKg) || DEFAULT_LOADING.palletMaxKg,
  stackPallets: raw?.stackPallets === true,
});

const MAX_PALLETS = 2000;
/** Working out "how many more" repacks once per item; past this the list is noise anyway. */
const ROOM_ITEMS = 12;

/** Shipment lines as carton types. Lines without dimensions cannot be placed. */
const cartonTypes = (items) => {
  const types = [];
  const skipped = [];
  for (const item of items) {
    const unit = item.unit || 'cm';
    const [l, w, h] = [item.length, item.width, item.height].map((v) => toCm(safeNonNegative(v), unit));
    const qty = clampInt(item.quantity, 1);
    const name = item.name || 'Unnamed item';
    if (!(l > 0 && w > 0 && h > 0)) {
      skipped.push({ key: item.id, name, qty, reason: 'dims' });
      continue;
    }
    types.push({
      key: item.id, name, l, w, h, qty,
      weight: safeNonNegative(item.grossWeightPerShipper),
      upright: item.canTilt !== true,
      stackable: item.noStack !== true,
    });
  }
  return { types, skipped };
};

/**
 * Build pallets: as many full single-product ones as each line fills, then mixed ones from
 * what is left over — the way a warehouse does it. Never taller than `maxHeight`, which is
 * what the doors let through.
 */
const buildPallets = (types, loading, maxHeight) => {
  const p = PALLETS[loading.pallet];
  const height = Math.min(loading.palletHeightCm, maxHeight);
  const bin = { l: p.l, w: p.w, h: Math.max(0, height - p.base), payload: loading.palletMaxKg };
  const opts = { budgetMs: 150, maxBins: MAX_PALLETS };
  const built = [];
  const unplaced = [];
  const rest = [];

  for (const type of types) {
    const alone = pack(bin, [type], opts);
    const full = alone.bins[0]?.count || 0;
    let loose = 0;
    alone.bins.forEach((b, i) => {
      // The last one is often part-filled; its cartons go on to a mixed pallet.
      if (b.count === full && (i === 0 ? alone.bins.length > 1 || types.length === 1 : true)) built.push(b);
      else loose += b.count;
    });
    if (loose > 0) rest.push({ ...type, qty: loose });
    unplaced.push(...alone.unplaced.map((u) => ({ ...u, reason: u.reason === 'size' ? 'pallet' : u.reason })));
  }
  built.push(...pack(bin, rest, opts).bins);

  // Identical pallets become one type with a quantity, which packs faster and better.
  const groups = new Map();
  for (const b of built) {
    const id = JSON.stringify(b.blocks);
    if (!groups.has(id)) {
      groups.set(id, {
        key: `pallet-${groups.size}`,
        l: p.l, w: p.w,
        h: p.base + b.blocks.reduce((m, k) => Math.max(m, k.z + k.h), 0),
        weight: p.tareKg + b.weight,
        qty: 0,
        upright: true,
        stackable: loading.stackPallets,
        contents: b,
      });
    }
    groups.get(id).qty++;
  }
  return { pallets: [...groups.values()], unplaced, count: built.length };
};

/**
 * Everything standing in one container, in loading order.
 *
 * @returns {{cartons: object[], bases: object[]}} `cartons` carry `key` (the shipment line)
 *   and `step`; `bases` are the pallets themselves.
 */
export const containerContents = (plan, index) => {
  const cartons = [];
  const bases = [];
  plan.containers[index].blocks.forEach((block, step) => {
    const pallet = plan.palletTypes.get(block.key);
    for (const at of cartonsOf(block)) {
      if (!pallet) {
        cartons.push({ ...at, key: block.key, step });
        continue;
      }
      const { base } = PALLETS[plan.loading.pallet];
      bases.push({ ...at, h: base, step });
      const turned = Math.abs(at.l - pallet.l) > 1e-6;
      for (const inner of pallet.contents.blocks) {
        for (const c of cartonsOf(inner)) {
          cartons.push({
            key: inner.key,
            step,
            x: at.x + (turned ? c.y : c.x),
            y: at.y + (turned ? c.x : c.y),
            z: at.z + base + c.z,
            l: turned ? c.w : c.l,
            w: turned ? c.l : c.w,
            h: c.h,
          });
        }
      }
    }
  });
  return { cartons, bases };
};

/** Cartons of each shipment line in a list of placed blocks. */
const countCartons = (blocks, palletTypes) => {
  const counts = new Map();
  const add = (key, n) => counts.set(key, (counts.get(key) || 0) + n);
  for (const b of blocks) {
    const pallet = palletTypes.get(b.key);
    if (!pallet) add(b.key, b.count);
    else for (const inner of pallet.contents.blocks) add(inner.key, inner.count * b.count);
  }
  return counts;
};

/** Share of the weight standing in the closed-end half, or null when no weights are known. */
const weightInBack = (blocks, typeOf, length) => {
  let back = 0;
  let all = 0;
  for (const b of blocks) {
    const each = typeOf.get(b.key).weight;
    const column = each * b.ny * b.nz;
    for (let i = 0; i < b.nx; i++) {
      const centre = b.x + (i + 0.5) * b.o.l;
      all += column;
      if (centre < length / 2) back += column;
    }
  }
  return all > 0 ? back / all : null;
};

/**
 * Plan a shipment.
 *
 * @param {object} args
 * @param {Array<object>} args.items - Shipment lines.
 * @param {object|null} args.container - From `resolveContainer`; needs `internalCm`.
 * @param {number} [args.payloadKg] - The governing weight limit per container.
 * @param {object} [args.loading] - See `DEFAULT_LOADING`.
 * @param {number} [args.budgetMs]
 * @param {boolean} [args.countRoom] - Work out how many more would fit. Off where only the
 *   number of containers matters.
 * @returns {object|null} Null when there is no container size to plan against.
 */
export const buildLoadPlan = ({ items, container, payloadKg = 0, loading = DEFAULT_LOADING, budgetMs, countRoom = true }) => {
  if (!container?.internalCm) return null;
  const bin = { ...container.internalCm, payload: payloadKg, door: container.doorCm };
  const { types, skipped } = cartonTypes(items);
  const palletised = loading.pallet ? buildPallets(types, loading, Math.min(bin.h, bin.door?.h ?? bin.h)) : null;
  const toLoad = palletised ? palletised.pallets : types;
  const packed = pack(bin, toLoad, budgetMs === undefined ? {} : { budgetMs });

  const typeOf = new Map(toLoad.map((t) => [t.key, t]));
  const palletTypes = new Map((palletised?.pallets || []).map((t) => [t.key, t]));
  const volume = bin.l * bin.w * bin.h;
  const cargoVolume = new Map(types.map((t) => [t.key, t.l * t.w * t.h]));

  const containers = packed.bins.map((b) => {
    const counts = countCartons(b.blocks, palletTypes);
    const cargo = [...counts].reduce((v, [key, n]) => v + cargoVolume.get(key) * n, 0);
    return {
      ...b,
      counts,
      cartons: [...counts.values()].reduce((a, n) => a + n, 0),
      pallets: palletised ? b.count : 0,
      fillPct: (cargo / volume) * 100,
      freeLength: bin.l - b.usedLength,
      backShare: weightInBack(b.blocks, typeOf, bin.l),
    };
  });

  /* Cartons left out, whichever stage refused them. */
  const nameOf = new Map(types.map((t) => [t.key, t.name]));
  const leftOut = [...skipped];
  const refuse = (key, qty, reason) => leftOut.push({ key, name: nameOf.get(key), qty, reason });
  for (const u of palletised?.unplaced || []) refuse(u.key, u.qty, u.reason);
  for (const u of packed.unplaced) {
    const pallet = palletTypes.get(u.key);
    if (!pallet) refuse(u.key, u.qty, u.reason);
    else for (const inner of pallet.contents.blocks) refuse(inner.key, inner.count * u.qty, u.reason);
  }

  /* Room left at the end of the last container, in cartons — or whole pallets. */
  const last = countRoom ? packed.bins.at(-1) : null;
  const room = new Map();
  let palletRoom = 0;
  if (last && palletised) {
    const typical = [...palletised.pallets].sort((a, b) => b.qty - a.qty)[0];
    palletRoom = roomFor(bin, last, typical);
    /* One more may fit once the others are turned to interlock, which is what adding it to
       the shipment would do. */
    if (!typical.stackable) {
      const byWeight = payloadKg > 0 && typical.weight > 0 ? Math.floor((payloadKg - last.weight) / typical.weight) : Infinity;
      palletRoom = Math.max(palletRoom, Math.min(floorCount(bin, typical) - last.count, byWeight));
    }
  } else if (last) {
    for (const t of types.slice(0, ROOM_ITEMS)) room.set(t.key, roomFor(bin, last, t));
  }

  return {
    bin,
    loading,
    types,
    palletTypes,
    containers,
    leftOut,
    room,
    palletRoom,
    palletCount: palletised?.count || 0,
    cartons: containers.reduce((n, c) => n + c.cartons, 0),
  };
};
