import { describe, it, expect } from 'vitest';
import {
  EMPTY_COSTS, comparisonText, compareCosts, costPerProduct, formatMoney, formatUnitMoney,
  hasRates, measureForCosts, normalizeCosts,
} from './costCompare';
import { computeTotals } from './shipmentItems';
import { normalizeLoading } from './loadPlan';

const line = (id, length, width, height, quantity, kg, over = {}) => ({
  id, name: id, unit: 'cm', length, width, height, quantity, packSize: 10, totalPcs: quantity * 10,
  cbmPerShipper: (length * width * height) / 1e6, grossWeightPerShipper: kg, netWeightPerUnit: 0, ...over,
});
const measure = (items, rules = {}, loading) =>
  measureForCosts({
    items, totals: computeTotals(items), loading: normalizeLoading(loading), budgetMs: 1e6,
    rules: { freightMode: 'ocean_fcl', containerType: '40hc', ...rules },
  });
const rates = (over) => normalizeCosts(over);
const total = (result, id) => result.options.find((o) => o.id === id)?.total;

describe('normalizeCosts', () => {
  it('keeps blank apart from zero, and repairs the rest', () => {
    const c = normalizeCosts({ currency: 'XXX', ocean_fcl: { '20ft': '1500', other: 0, junk: 1 }, air: { rate: 'x' }, courier: 7 });
    expect(c.currency).toBe('');
    expect(c.ocean_fcl).toMatchObject({ '20ft': 1500, other: 0, '40hc': '' });
    expect(c.ocean_fcl).not.toHaveProperty('junk');
    expect(c.air.rate).toBe('');
    expect(normalizeCosts(null)).toEqual(EMPTY_COSTS);
    expect(hasRates(EMPTY_COSTS)).toBe(false);
  });
});

describe('each way of shipping', () => {
  // 10 cartons of 60 x 40 x 50: 1.2 m³, 100 kg.
  const small = measure([line('a', 60, 40, 50, 10, 10)]);

  it('LCL bills revenue tons, with a minimum of one unless told otherwise', () => {
    expect(total(compareCosts(small, rates({ ocean_lcl: { rate: 50, other: 30 } })), 'ocean_lcl')).toBeCloseTo(90);
    const tiny = measure([line('a', 60, 40, 50, 1, 10)]);
    expect(total(compareCosts(tiny, rates({ ocean_lcl: { rate: 50 } })), 'ocean_lcl')).toBe(50);
    expect(total(compareCosts(tiny, rates({ ocean_lcl: { rate: 50, min: 0 } })), 'ocean_lcl')).toBeCloseTo(6);
    expect(total(compareCosts(tiny, rates({ ocean_lcl: { rate: 50, min: 3 } })), 'ocean_lcl')).toBe(150);
  });

  it('air and courier bill volume weight, each by its own divisor, plus fuel', () => {
    const r = compareCosts(small, rates({ air: { rate: 2, fuel: 10, other: 25 }, courier: { rate: 5 } }));
    expect(total(r, 'air')).toBeCloseTo(200 * 2 * 1.1 + 25);
    expect(total(r, 'courier')).toBeCloseTo(240 * 5);
  });

  it('takes a single quoted price as a minimum', () => {
    const r = compareCosts(small, rates({ courier: { min: 480 } }));
    expect(total(r, 'courier')).toBe(480);
    expect(r.options[0].parts[0].label).toBe('Minimum charge');
  });

  it('does not compare a way that has only its extras filled in', () => {
    expect(compareCosts(small, rates({ air: { other: 50 }, ocean_lcl: { min: 2 } })).options).toEqual([]);
  });

  it('keeps a typed divisor to the mode it was typed for', () => {
    const m = measure([line('a', 60, 40, 50, 10, 10)], { freightMode: 'courier', overrides: { divisorCm3PerKg: 4000 } });
    expect(m.billed.courier.chargeableBilled).toBe(300);
    expect(m.billed.air.chargeableBilled).toBe(200);
  });
});

describe('full containers', () => {
  it('counts them by placing the cartons, not by dividing volume', () => {
    // 130 cm cubes: one across and one high, four along a 20 ft. Volume alone says one.
    const m = measure([line('cube', 130, 130, 130, 8, 50)]);
    expect(m.containers('20ft').count).toBe(2);
    expect(total(compareCosts(m, rates({ ocean_fcl: { '20ft': 1000, other: 100 } })), '20ft')).toBe(2100);
  });

  it('offers a smaller last container when that is cheaper', () => {
    const m = measure([line('cube', 130, 130, 130, 22, 50)]); // 18 in a 40 ft HC, stacked two high; 4 over
    expect(m.containers('40hc').count).toBe(2);
    const r = compareCosts(m, rates({ ocean_fcl: { '40hc': 2000, '20ft': 1200 } }));
    expect(r.cheapest).toMatchObject({ title: "1 × 40'HC + 1 × 20'", total: 3200 });
    // Not when it saves nothing.
    expect(compareCosts(m, rates({ ocean_fcl: { '40hc': 2000, '20ft': 2000 } })).options).toHaveLength(2);
  });

  it('says why a container cannot be used', () => {
    const long = measure([line('pipe', 800, 20, 20, 2, 50)]);
    const r = compareCosts(long, rates({ ocean_fcl: { '20ft': 900, '40ft': 1500, custom: 700 } }));
    expect(r.options.map((o) => o.id)).toEqual(['40ft']);
    expect(r.refused.map((x) => x.id)).toEqual(['20ft', 'custom']);
    expect(r.refused[0].reason).toContain('go in it');
    const onPallets = measure([line('pipe', 800, 20, 20, 2, 50)], {}, { pallet: 'euro' });
    expect(compareCosts(onPallets, rates({ ocean_fcl: { '40ft': 1500 } })).refused[0].reason).toContain('pallet');
  });

  it('falls back to volume, and says so, when cartons have no dimensions', () => {
    const m = measure([line('a', 0, 0, 0, 100, 10, { cbmPerShipper: 0.5 })]);
    const r = compareCosts(m, rates({ ocean_fcl: { '20ft': 1000 } }));
    expect(total(r, '20ft')).toBe(2000);
    expect(r.warnings.join()).toContain('estimated from volume');
  });

  it('respects the road limit of the destination, and keeps a typed payload to its container', () => {
    const heavy = [line('tile', 100, 100, 50, 24, 1000)];
    expect(measure(heavy).containers('40hc').count).toBe(1);
    expect(measure(heavy, { country: 'US' }).containers('40hc').count).toBe(2);
    const typed = measure(heavy, { overrides: { payloadKg: 12000 } });
    expect(typed.containers('40hc').count).toBe(2);
    expect(typed.containers('40ft').count).toBe(1);
  });

  it('uses pallets when the shipment is loaded on them', () => {
    const items = [line('a', 60, 40, 30, 600, 5)];
    expect(measure(items).containers('40hc').count).toBe(1);
    expect(measure(items, {}, { pallet: 'euro', palletHeightCm: 120, palletMaxKg: 1000 }).containers('40hc').count).toBe(2);
  });
});

describe('the comparison', () => {
  const m = measure([line('big', 60, 40, 50, 80, 5), line('dense', 30, 20, 20, 20, 30)]);
  const r = compareCosts(m, rates({
    ocean_fcl: { '20ft': 1200, days: 30 }, ocean_lcl: { rate: 90, other: 150, days: 40 }, air: { rate: 3, days: 5 },
  }));

  it('lists the cheapest first and names the fastest', () => {
    expect(r.options.map((o) => o.id)).toEqual(['ocean_lcl', '20ft', 'air']);
    expect(r.cheapest.id).toBe('ocean_lcl');
    expect(r.fastest.id).toBe('air');
  });

  it('finds where a full container starts to pay', () => {
    expect(r.breakEven.tons).toBeCloseTo((1200 - 150) / 90);
    const never = compareCosts(m, rates({ ocean_fcl: { '20ft': 9000 }, ocean_lcl: { rate: 90 } }));
    expect(never.breakEven).toBeNull();
  });

  it('splits the cost by what was billed, and loses nothing', () => {
    for (const o of r.options) {
      const split = costPerProduct(m, o);
      expect(split.reduce((n, l) => n + l.cost, 0)).toBeCloseTo(o.total);
    }
    const [big, dense] = costPerProduct(m, r.cheapest); // by volume
    expect(big.share).toBeCloseTo(9.6 / 9.84);
    expect(dense.perPiece).toBeCloseTo((r.cheapest.total * (0.24 / 9.84)) / 200);
  });

  it('splits by weight when weight was billed', () => {
    const heavy = measure([line('a', 30, 20, 20, 10, 30), line('b', 30, 20, 20, 10, 10)]);
    const air = compareCosts(heavy, rates({ air: { rate: 2 } })).cheapest;
    expect(costPerProduct(heavy, air).map((l) => l.share)).toEqual([0.75, 0.25]);
  });

  it('reads as text', () => {
    const text = comparisonText(m, r, 'USD', 'PO-7');
    expect(text).toContain('Shipping cost comparison - PO-7');
    expect(text).toContain('1. Shared container (LCL): USD 1,035.60');
    expect(text).toContain('40 days');
  });

  it('copes with an empty shipment and text from the form', () => {
    const none = measure([]);
    expect(compareCosts(none, rates({ air: { rate: 2 } })).options[0].perPiece).toBe(0);
    expect(total(compareCosts(m, { ...EMPTY_COSTS, air: { rate: '3', min: '', fuel: '', other: '', days: '' } }), 'air')).toBeGreaterThan(0);
  });
});

describe('money', () => {
  it('follows the currency, and does not round small unit prices away', () => {
    expect(formatMoney(1240.5, 'USD')).toBe('USD 1,240.50');
    expect(formatMoney(1240.5, 'JPY')).toBe('JPY 1,241');
    expect(formatUnitMoney(0.0423, 'USD')).toBe('USD 0.0423');
    expect(formatUnitMoney(0.00312, 'USD')).toBe('USD 0.00312');
  });
});
