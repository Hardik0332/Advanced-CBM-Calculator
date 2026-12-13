/**
 * What a shipment costs each way it can travel, from rates the user enters.
 *
 * No rates are built in. Freight prices change weekly and differ by route and account, so
 * any number shipped with the app would be wrong and look right.
 *
 * Two things are done more carefully than dividing a volume by a container size:
 *   • containers are counted by placing the cartons (`loadPlan.js`), because a load that
 *     fits by volume may still need a second container, and that doubles the price;
 *   • air, courier and LCL are priced on what the carrier bills (`freight.js`), rounding and
 *     volume weight included, not on the weight on the scale.
 */
import { CONTAINERS, CUSTOM_CONTAINER, resolveContainer } from './calculations';
import { computeFreight, fmtNum, itemVolumeCm3 } from './freight';
import { DEFAULT_LOADING, buildLoadPlan } from './loadPlan';
import { clampInt, safeNonNegative } from './numbers';
import { CURRENCY_OPTIONS, CURRENCY_UNITS } from './numberToWords';

/** Ways to ship, in the order they are shown. The keys are freight mode keys. */
export const COST_MODES = {
  ocean_fcl: { label: 'Full container', short: 'FCL' },
  ocean_lcl: { label: 'Shared container', short: 'LCL' },
  air: { label: 'Air freight', short: 'Air' },
  courier: { label: 'Courier', short: 'Courier' },
};

/** Container sizes that can be given a rate. */
export const RATE_CONTAINERS = [...Object.keys(CONTAINERS), CUSTOM_CONTAINER];

/* Every figure is optional, and blank is not the same as zero: blank means "not quoted". */
const FIELDS = {
  ocean_fcl: [...RATE_CONTAINERS, 'other', 'days'],
  ocean_lcl: ['rate', 'min', 'other', 'days'],
  air: ['rate', 'min', 'fuel', 'other', 'days'],
  courier: ['rate', 'min', 'fuel', 'other', 'days'],
};

const MAX_RATE = 1e9;
const rate = (v) => {
  if (v === '' || v === null || v === undefined) return '';
  const n = safeNonNegative(v, NaN);
  return Number.isFinite(n) ? Math.min(n, MAX_RATE) : '';
};

/** Anything → usable rates. Unknown fields are dropped. */
export const normalizeCosts = (raw) => {
  const out = { currency: CURRENCY_OPTIONS.includes(raw?.currency) ? raw.currency : '' };
  for (const [mode, fields] of Object.entries(FIELDS)) {
    out[mode] = Object.fromEntries(fields.map((f) => [f, rate(raw?.[mode]?.[f])]));
  }
  return out;
};

export const EMPTY_COSTS = normalizeCosts(null);

const num = (v) => safeNonNegative(v);

/** Has a price that can be compared been entered for this way of shipping? */
const isPriced = (costs, mode) => {
  const c = costs?.[mode] || {};
  if (mode === 'ocean_fcl') return RATE_CONTAINERS.some((t) => num(c[t]) > 0);
  // Air and courier are often quoted as one price, which is a minimum with no rate.
  return num(c.rate) > 0 || (mode !== 'ocean_lcl' && num(c.min) > 0);
};

export const hasRates = (costs) => Object.keys(COST_MODES).some((mode) => isPriced(costs, mode));

/** "USD 1,240.50". No symbols: a "$" does not say whose dollar. */
export const formatMoney = (amount, currency = 'USD') =>
  `${currency} ${fmtNum(amount, CURRENCY_UNITS[currency]?.decimals ?? 2)}`;

/** Small amounts, such as freight per piece, where two decimals would hide the figure. */
export const formatUnitMoney = (amount, currency = 'USD') =>
  amount > 0 && amount < 1
    ? `${currency} ${fmtNum(amount, amount < 0.01 ? 5 : 4)}`
    : formatMoney(amount, currency);

const plural = (n, word) => `${fmtNum(n, 0)} ${word}${n === 1 ? '' : 's'}`;

/* ══════════════════════════════════════════════════════════
   What each way of shipping is billed on
   ══════════════════════════════════════════════════════════ */

/**
 * Measure the shipment once; price it as often as a rate changes.
 *
 * Counting containers means packing them, so each size is worked out when first asked for
 * and remembered. Make a new one when the shipment or its rules change.
 *
 * @param {object} args
 * @param {Array<object>} args.items
 * @param {object} args.totals
 * @param {object} args.rules - `{ freightMode, containerType, customContainer, country, carrier, overrides }`
 * @param {object} [args.loading] - Loose or on pallets, as in the loading view.
 * @param {number} [args.budgetMs] - Packing time per container size.
 */
export const measureForCosts = ({ items, totals, rules = {}, loading = DEFAULT_LOADING, budgetMs = 60 }) => {
  const { freightMode, containerType, customContainer, country, carrier, overrides = {} } = rules;

  /* A figure typed over a rule belongs to what was selected when it was typed: a courier
     divisor says nothing about air, nor a 20 ft payload about a 40 ft. */
  const overridesFor = (mode, type) => {
    const own = { ...overrides };
    if (mode !== freightMode) {
      delete own.divisorCm3PerKg;
      delete own.roundingStepKg;
    }
    if (type !== containerType) {
      delete own.payloadKg;
      delete own.tareKg;
    }
    return own;
  };
  const freightFor = (mode, type = null) =>
    computeFreight({
      items, totals, mode, container: type, customContainer, country, carrier,
      overrides: overridesFor(mode, type),
    });

  const remember = (make) => {
    const known = new Map();
    return (...keys) => {
      const id = keys.join('|');
      if (!known.has(id)) known.set(id, make(...keys));
      return known.get(id);
    };
  };

  const planFor = (type, lines) => {
    const freight = freightFor('ocean_fcl', type);
    const payloadKg = freight.containerPlan.payloadCapKg;
    return {
      estimate: freight.containerPlan,
      plan: buildLoadPlan({
        items: lines, container: resolveContainer(type, customContainer), payloadKg, loading, budgetMs, countRoom: false,
      }),
    };
  };

  /**
   * How many of one container the shipment needs; null when the size is not known.
   * `exact` is false when some cartons have no dimensions and volume had to stand in.
   */
  const containers = remember((type) => {
    if (!resolveContainer(type, customContainer)) return null;
    const { estimate, plan } = planFor(type, items);
    const basis = estimate.limitedBy === 'volume' ? 'volumetric' : 'gross';
    if (!plan) return { count: estimate.count, exact: false, basis, misfits: 0, offPallet: 0, last: null };

    const qty = (reasons) =>
      plan.leftOut.filter((l) => reasons.includes(l.reason)).reduce((n, l) => n + l.qty, 0);
    const offPallet = qty(['pallet']);
    const misfits = qty(['size', 'weight']) + offPallet;
    const exact = qty(['dims', 'limit']) === 0;
    const packed = plan.containers.length;
    return {
      count: exact ? packed : Math.max(packed, estimate.count),
      exact,
      basis: exact && packed > estimate.count ? 'volumetric' : basis,
      misfits,
      offPallet,
      last: exact && misfits === 0 ? (plan.containers.at(-1)?.counts ?? null) : null,
    };
  });

  /** Would what is in the last `type` fit in one `smaller` instead? */
  const lastFits = remember((type, smaller) => {
    const { last } = containers(type) || {};
    if (!last || !resolveContainer(smaller, customContainer)) return false;
    const lines = items
      .filter((i) => last.has(i.id))
      .map((i) => ({ ...i, quantity: last.get(i.id) }));
    const { plan } = planFor(smaller, lines);
    return Boolean(plan) && plan.leftOut.length === 0 && plan.containers.length === 1;
  });

  const pieces = items.map((i) => clampInt(i.totalPcs, 0) || clampInt(i.packSize, 1) * clampInt(i.quantity, 1));
  const lines = items.map((i, index) => ({
    id: i.id,
    name: String(i.name ?? ''),
    pieces: pieces[index],
    volume: itemVolumeCm3(i).cm3 * clampInt(i.quantity, 1),
    weight: num(i.grossWeightPerShipper) * clampInt(i.quantity, 1),
  }));

  return {
    lines,
    pieces: pieces.reduce((a, b) => a + b, 0),
    cartons: items.reduce((n, i) => n + clampInt(i.quantity, 1), 0),
    cbm: num(totals?.cbm),
    grossKg: num(totals?.grossWeight),
    palletised: Boolean(loading.pallet),
    customContainer,
    billed: { ocean_lcl: freightFor('ocean_lcl'), air: freightFor('air'), courier: freightFor('courier') },
    containers,
    lastFits,
  };
};

/* ══════════════════════════════════════════════════════════
   Prices
   ══════════════════════════════════════════════════════════ */

const containerName = (type, custom) =>
  resolveContainer(type, custom)?.short || (type === CUSTOM_CONTAINER ? 'Custom' : CONTAINERS[type]?.short);

const part = (label, amount) => ({ label, amount });
const sum = (parts) => parts.reduce((n, p) => n + p.amount, 0);

const fclOptions = (measured, costs, money) => {
  const c = costs.ocean_fcl;
  const name = (type) => containerName(type, measured.customContainer);
  const other = num(c.other) > 0 ? [part('Other charges', num(c.other))] : [];
  const option = (id, boxes, need) => {
    const parts = [
      ...boxes.map(([type, n]) => part(`${n} × ${name(type)} at ${money(num(c[type]))}`, n * num(c[type]))),
      ...other,
    ];
    return {
      id, mode: 'ocean_fcl', container: boxes[0][0], boxes, days: num(c.days), parts, total: sum(parts),
      basis: need.basis, exact: need.exact,
      title: boxes.map(([type, n]) => `${n} × ${name(type)}`).join(' + '),
      billed: plural(boxes.reduce((n, [, k]) => n + k, 0), 'container'),
    };
  };

  const priced = RATE_CONTAINERS.filter((t) => num(c[t]) > 0);
  const options = [];
  const refused = [];
  const mixes = [];
  for (const type of priced) {
    const need = measured.containers(type);
    if (!need) refused.push({ id: type, title: name(type), reason: 'Enter its size or capacity first' });
    else if (need.misfits > 0) {
      refused.push({
        id: type,
        title: name(type),
        reason: need.offPallet === need.misfits
          ? `${plural(need.misfits, 'carton')} won’t go on the pallet chosen in the 3D loading view`
          : `${plural(need.misfits, 'carton')} won’t go in it`,
      });
    } else {
      options.push(option(type, [[type, need.count]], need));
      if (need.count < 2) continue;
      for (const smaller of priced) {
        if (num(c[smaller]) < num(c[type]) && measured.lastFits(type, smaller)) {
          mixes.push(option(`${type}+${smaller}`, [[type, need.count - 1], [smaller, 1]], need));
        }
      }
    }
  }

  // A mix is only worth a line when it beats every single size.
  const best = Math.min(...options.map((o) => o.total));
  const mix = mixes.sort((a, b) => a.total - b.total)[0];
  if (mix && mix.total < best) options.push(mix);
  return { options, refused };
};

const lclOption = (measured, costs, money) => {
  const c = costs.ocean_lcl;
  const freight = measured.billed.ocean_lcl;
  // One revenue ton is the usual least a forwarder bills.
  const least = c.min === '' ? 1 : num(c.min);
  const tons = Math.max(freight.revenueTonsBilled, least);
  const parts = [part(`${fmtNum(tons)} W/M at ${money(num(c.rate))}`, tons * num(c.rate))];
  if (num(c.other) > 0) parts.push(part('Other charges', num(c.other)));
  return {
    id: 'ocean_lcl', mode: 'ocean_lcl', title: 'Shared container (LCL)', days: num(c.days),
    parts, total: sum(parts), basis: freight.basis, exact: true,
    billed: `${fmtNum(tons)} W/M${tons > freight.revenueTonsBilled ? ', the minimum' : ''}`,
  };
};

const weightOption = (mode, measured, costs, money) => {
  const c = costs[mode];
  const freight = measured.billed[mode];
  const kg = freight.chargeableBilled;
  const byRate = kg * num(c.rate);
  const least = num(c.min);
  const base = Math.max(byRate, least);
  const parts = [
    base > byRate
      ? part('Minimum charge', base)
      : part(`${fmtNum(kg, kg % 1 ? 1 : 0)} kg at ${money(num(c.rate))}`, base),
  ];
  if (num(c.fuel) > 0) parts.push(part(`Fuel surcharge ${fmtNum(num(c.fuel), num(c.fuel) % 1 ? 2 : 0)}%`, (base * num(c.fuel)) / 100));
  if (num(c.other) > 0) parts.push(part('Other charges', num(c.other)));
  return {
    id: mode, mode, title: COST_MODES[mode].label, days: num(c.days),
    parts, total: sum(parts), basis: freight.basis, exact: true,
    billed: `${fmtNum(kg, kg % 1 ? 1 : 0)} kg${freight.basis === 'volumetric' ? ', by volume' : ''}`,
  };
};

/**
 * Where LCL and one full container cost the same, in W/M, or null when there is no such
 * point worth telling: either is unpriced, or it lies beyond what the container holds.
 */
const breakEven = (lcl, fcl, costs, measured) => {
  if (!lcl || !fcl || fcl.boxes.length !== 1 || fcl.boxes[0][1] !== 1) return null;
  const tons = (fcl.total - num(costs.ocean_lcl.other)) / num(costs.ocean_lcl.rate);
  const room = resolveContainer(fcl.container, measured.customContainer)?.cbm || 0;
  return tons > 0 && (room === 0 || tons <= room) ? { tons, container: fcl.title } : null;
};

/**
 * Price every way of shipping that has a rate.
 *
 * @param {ReturnType<typeof measureForCosts>} measured
 * @param {object} costs - See `normalizeCosts`. Text straight from the form is fine.
 * @param {string} [currency]
 * @returns {{options: object[], refused: object[], cheapest: object|null, fastest: object|null,
 *            breakEven: object|null, warnings: string[]}} `options` cheapest first.
 */
export const compareCosts = (measured, costs, currency = 'USD') => {
  const money = (v) => formatUnitMoney(v, currency);
  const fcl = isPriced(costs, 'ocean_fcl') ? fclOptions(measured, costs, money) : { options: [], refused: [] };
  const lcl = isPriced(costs, 'ocean_lcl') ? lclOption(measured, costs, money) : null;
  const byWeight = ['air', 'courier']
    .filter((mode) => isPriced(costs, mode))
    .map((mode) => weightOption(mode, measured, costs, money));

  const options = [...fcl.options, ...(lcl ? [lcl] : []), ...byWeight]
    .map((o) => ({
      ...o,
      perPiece: measured.pieces > 0 ? o.total / measured.pieces : 0,
      perCarton: measured.cartons > 0 ? o.total / measured.cartons : 0,
    }))
    .sort((a, b) => a.total - b.total);

  const timed = options.filter((o) => o.days > 0).sort((a, b) => a.days - b.days || a.total - b.total);
  const warnings = [];
  if (measured.grossKg <= 0) {
    warnings.push('No weights are entered, so only volume is counted. Heavy goods will cost more than shown.');
  }
  if (options.some((o) => !o.exact)) {
    warnings.push('Some cartons have no dimensions, so containers are estimated from volume.');
  }
  if (measured.palletised && (lcl || byWeight.length > 0)) {
    warnings.push('Carriers measure pallets too. LCL, air and courier are worked out from the cartons alone.');
  }

  return {
    options,
    refused: fcl.refused,
    cheapest: options[0] ?? null,
    // Only worth saying when there is more than one time to compare.
    fastest: timed.length > 1 ? timed[0] : null,
    breakEven: breakEven(lcl, [...fcl.options].sort((a, b) => a.total - b.total)[0], costs, measured),
    warnings,
  };
};

/**
 * Split one option's cost between the products, by whatever the price was based on: weight
 * when weight was billed, volume otherwise.
 *
 * @returns {Array<{id: string, name: string, pieces: number, share: number, cost: number, perPiece: number}>}
 */
export const costPerProduct = (measured, option) => {
  const by = (key) => measured.lines.reduce((n, l) => n + l[key], 0);
  const wanted = option.basis === 'gross' ? 'weight' : 'volume';
  const key = by(wanted) > 0 ? wanted : wanted === 'weight' ? 'volume' : 'weight';
  const all = by(key);
  return measured.lines.map((l) => {
    const share = all > 0 ? l[key] / all : 1 / measured.lines.length;
    const cost = option.total * share;
    return { id: l.id, name: l.name, pieces: l.pieces, share, cost, perPiece: l.pieces > 0 ? cost / l.pieces : 0 };
  });
};

/** The comparison as plain text, to paste into a message. */
export const comparisonText = (measured, result, currency, reference = '') => {
  const rows = result.options.map(
    (o, i) =>
      `${i + 1}. ${o.title}: ${formatMoney(o.total, currency)}` +
      ` (${formatUnitMoney(o.perPiece, currency)} per piece${o.days > 0 ? `, ${plural(o.days, 'day')}` : ''})`
  );
  return [
    `Shipping cost comparison${reference ? ` - ${reference}` : ''}`,
    `${plural(measured.cartons, 'carton')}, ${fmtNum(measured.cbm, 3)} m³, ${fmtNum(measured.grossKg)} kg`,
    '',
    ...rows,
    ...(result.warnings.length > 0 ? ['', ...result.warnings.map((w) => `Note: ${w}`)] : []),
  ].join('\n');
};
