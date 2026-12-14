import { describe, it, expect } from 'vitest';
import { PALLETS, buildLoadPlan, containerContents, normalizeLoading } from './loadPlan';
import { resolveContainer } from './calculations';

const line = (id, length, width, height, quantity, over = {}) => ({
  id, name: id, unit: 'cm', length, width, height, quantity, grossWeightPerShipper: 10, ...over,
});
const plan = (items, { container = '20ft', custom, loading = {}, payloadKg = 28200 } = {}) =>
  buildLoadPlan({
    items, payloadKg, loading: normalizeLoading(loading), container: resolveContainer(container, custom),
  });

const overlaps = (a, b) =>
  a.x + a.l > b.x + 1e-3 && b.x + b.l > a.x + 1e-3 &&
  a.y + a.w > b.y + 1e-3 && b.y + b.w > a.y + 1e-3 &&
  a.z + a.h > b.z + 1e-3 && b.z + b.h > a.z + 1e-3;

describe('loose cartons', () => {
  it('places every line, in its own unit, and reports per container', () => {
    const p = plan([line('cm', 60, 40, 30, 25), line('mm', 500, 400, 200, 8, { unit: 'mm' })]);
    expect(p.containers).toHaveLength(1);
    expect(Object.fromEntries(p.containers[0].counts)).toEqual({ cm: 25, mm: 8 });
    expect(p.containers[0]).toMatchObject({ cartons: 33, weight: 330, pallets: 0 });
    expect(p.leftOut).toEqual([]);
    const { cartons } = containerContents(p, 0);
    expect(cartons).toHaveLength(33);
  });

  it('lists what could not be planned, and why', () => {
    const p = plan([line('ok', 60, 40, 30, 1), line('preset', 0, 0, 0, 4), line('pipe', 700, 10, 10, 2)]);
    expect(p.leftOut.map((l) => [l.name, l.qty, l.reason])).toEqual([['preset', 4, 'dims'], ['pipe', 2, 'size']]);
  });

  it('loads upright and stacks, unless the line says otherwise', () => {
    const tall = line('tall', 100, 100, 232, 1);
    expect(plan([tall]).containers).toHaveLength(0);
    expect(plan([{ ...tall, canTilt: true }]).containers).toHaveLength(1);
    const flat = { custom: { lengthCm: 100, widthCm: 100, heightCm: 100 }, container: 'custom', payloadKg: 0 };
    expect(plan([line('a', 100, 100, 50, 2)], flat).containers).toHaveLength(1);
    expect(plan([line('a', 100, 100, 50, 2, { noStack: true })], flat).containers).toHaveLength(2);
  });

  it('says how many more would fit, and where the weight sits', () => {
    const flat = { custom: { lengthCm: 200, widthCm: 100, heightCm: 100 }, container: 'custom', payloadKg: 0 };
    const p = plan([line('a', 50, 50, 50, 8)], flat);
    expect(p.room.get('a')).toBe(8);
    expect(p.containers[0].backShare).toBe(1);
    expect(p.containers[0].freeLength).toBe(100);
  });

  it('needs an inside size', () => {
    expect(plan([line('a', 1, 1, 1, 1)], { container: 'none' })).toBeNull();
    expect(plan([line('a', 1, 1, 1, 1)], { container: 'custom', custom: { cbm: 30 } })).toBeNull();
  });
});

describe('on pallets', () => {
  const euro = { pallet: 'euro', palletHeightCm: 165 };

  it('builds full pallets per product, then one mixed pallet from the rest', () => {
    // 40×40×30: 6 to a layer, 5 layers under 165 cm.
    const p = plan([line('a', 40, 40, 30, 65), line('b', 40, 40, 30, 40)], { loading: euro });
    expect(p.palletCount).toBe(4); // 2 of a, 1 of b, 5 a + 10 b together
    expect(p.cartons).toBe(105);
    expect(p.containers[0].weight).toBeCloseTo(105 * 10 + 4 * PALLETS.euro.tareKg);
    expect(p.leftOut).toEqual([]);
  });

  it('turns cartons round to fill a layer: 4 of 60 x 40 on a 110 x 110 pallet', () => {
    const p = plan([line('a', 60, 40, 30, 60)], { loading: { pallet: 'asia', palletHeightCm: 170, palletMaxKg: 1000 } });
    expect(p.palletCount).toBe(3);
    expect(p.cartons).toBe(60);
  });

  it('gets ten standard pallets into a 20 ft, and says when there is room for the tenth', () => {
    const loading = { pallet: 'standard', palletHeightCm: 180, palletMaxKg: 1000 };
    // 25 of these fill one pallet: five to a layer, five layers.
    expect(plan([line('a', 60, 40, 30, 250)], { loading })).toMatchObject({ palletCount: 10, containers: [{ pallets: 10 }] });
    expect(plan([line('a', 60, 40, 30, 225)], { loading }).palletRoom).toBe(1);
    expect(plan([line('a', 60, 40, 30, 250)], { loading }).palletRoom).toBe(0);
  });

  it('keeps every carton on its pallet, clear of the others, turned or not', () => {
    const p = plan([line('a', 40, 40, 30, 330), line('b', 55, 35, 25, 60)], { loading: euro });
    p.containers.forEach((_, i) => {
      const { cartons, bases } = containerContents(p, i);
      const all = [...cartons, ...bases];
      for (let m = 0; m < all.length; m++) {
        for (let n = m + 1; n < all.length; n++) {
          if (overlaps(all[m], all[n])) throw new Error(`overlap ${JSON.stringify([all[m], all[n]])}`);
        }
      }
      for (const c of cartons) {
        const onIts = bases.some((b) => c.x >= b.x - 1e-3 && c.y >= b.y - 1e-3 && c.x + c.l <= b.x + b.l + 1e-3 && c.y + c.w <= b.y + b.w + 1e-3);
        expect(onIts).toBe(true);
      }
      expect(new Set(bases.map((b) => b.l)).size).toBe(2); // both ways round are used
    });
    expect(p.cartons).toBe(390);
  });

  it('respects the pallet weight limit and explains what does not fit', () => {
    expect(plan([line('a', 40, 40, 30, 30)], { loading: { ...euro, palletMaxKg: 100 } }).palletCount).toBe(3);
    expect(plan([line('big', 150, 90, 50, 2)], { loading: euro }).leftOut[0]).toMatchObject({ qty: 2, reason: 'pallet' });
  });

  it('never builds a pallet too tall for the doors, whatever height is asked for', () => {
    // Six 36 cm layers would stand 230 cm; the doors are 228.
    const p = plan([line('a', 40, 40, 36, 36)], { loading: { pallet: 'euro', palletHeightCm: 300 } });
    expect(p.leftOut).toEqual([]);
    expect(p.palletCount).toBe(2);
  });

  it('does not stack pallets unless asked', () => {
    const low = { pallet: 'euro', palletHeightCm: 110 };
    const items = [line('a', 40, 40, 30, 18 * 22)];
    expect(plan(items, { loading: low }).containers).toHaveLength(2);
    expect(plan(items, { loading: { ...low, stackPallets: true } }).containers).toHaveLength(1);
  });
});

describe('normalizeLoading', () => {
  it('repairs anything', () => {
    expect(normalizeLoading({ pallet: 'nope', palletHeightCm: 'x', stackPallets: 'yes' })).toEqual(normalizeLoading(null));
    expect(normalizeLoading({ pallet: 'us', palletHeightCm: 150, palletMaxKg: 800, stackPallets: true })).toEqual({
      pallet: 'us', palletHeightCm: 150, palletMaxKg: 800, stackPallets: true,
    });
  });
});
