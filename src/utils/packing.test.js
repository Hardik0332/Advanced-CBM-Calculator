import { describe, it, expect } from 'vitest';
import { cartonsOf, floorCount, orientationsOf, pack, roomFor } from './packing';
import { CONTAINERS } from './calculations';

const binOf = (key, over = {}) => {
  const c = CONTAINERS[key];
  return { ...c.internalCm, payload: c.maxPayloadKg, door: c.doorCm, ...over };
};
const type = (key, l, w, h, qty, over = {}) => ({ key, l, w, h, qty, weight: 0, ...over });
const placed = (plan) => plan.bins.reduce((n, b) => n + b.count, 0);

/** Everything a plan must obey, checked carton by carton without trusting the packer. */
const verify = (bin, types, plan) => {
  const byKey = new Map(types.map((t) => [t.key, t]));
  const counts = new Map();

  for (const b of plan.bins) {
    const boxes = b.blocks.flatMap((block) =>
      cartonsOf(block).map((c) => ({ ...c, type: byKey.get(block.key) }))
    );
    let weight = 0;
    for (const c of boxes) {
      counts.set(c.type.key, (counts.get(c.type.key) || 0) + 1);
      weight += c.type.weight;
      // Inside the container, and in a permitted orientation.
      expect(c.x >= 0 && c.y >= 0 && c.z >= 0).toBe(true);
      expect(c.x + c.l <= bin.l + 1e-3 && c.y + c.w <= bin.w + 1e-3 && c.z + c.h <= bin.h + 1e-3).toBe(true);
      expect(orientationsOf(c.type)).toContainEqual({ l: c.l, w: c.w, h: c.h });
    }
    expect(weight).toBeCloseTo(b.weight, 3);
    if (bin.payload) expect(weight).toBeLessThanOrEqual(bin.payload + 1e-3);

    const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      let support = 0;
      for (let j = 0; j < boxes.length; j++) {
        if (i === j) continue;
        const o = boxes[j];
        const area =
          Math.max(0, overlap(a.x, a.x + a.l, o.x, o.x + o.l)) *
          Math.max(0, overlap(a.y, a.y + a.w, o.y, o.y + o.w));
        if (area < 1e-3) continue;
        // No two cartons share space.
        expect(overlap(a.z, a.z + a.h, o.z, o.z + o.h)).toBeLessThan(1e-3);
        if (Math.abs(o.z + o.h - a.z) < 1e-3) {
          support += area;
          expect(o.type.stackable).not.toBe(false); // nothing stands on "nothing on top"
          if (a.type.weight && o.type.weight) expect(a.type.weight).toBeLessThanOrEqual(o.type.weight + 1e-6);
        }
      }
      // Nothing floats or overhangs.
      if (a.z > 1e-3) expect(support).toBeGreaterThan(a.l * a.w * 0.999);
    }
  }
  // Nothing invented, nothing lost.
  for (const t of types) {
    const out = plan.unplaced.filter((u) => u.key === t.key).reduce((n, u) => n + u.qty, 0);
    expect((counts.get(t.key) || 0) + out).toBe(t.qty);
  }
};

/** Repeatable pseudo-random numbers, so a failure can be reproduced. */
const random = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

describe('every plan obeys the rules', () => {
  it('for 300 random shipments', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = random(seed);
      const between = (a, b) => a + Math.floor(r() * (b - a + 1));
      const bin = r() < 0.5 ? binOf('20ft') : { l: between(150, 400), w: between(100, 240), h: between(100, 250), payload: between(200, 4000) };
      const types = Array.from({ length: between(1, 5) }, (_, i) =>
        type(`t${i}`, between(20, 130), between(20, 110), between(15, 100), between(1, 25), {
          weight: r() < 0.2 ? 0 : between(1, 60),
          upright: r() < 0.6,
          stackable: r() < 0.75,
        })
      );
      verify(bin, types, pack(bin, types, { budgetMs: 1e9 }));
    }
  }, 60_000);
});

describe('known loads', () => {
  it('fits the usual number of Euro pallets', () => {
    const pallet = (qty) => [type('p', 120, 80, 150, qty, { stackable: false })];
    expect(placed(pack(binOf('20ft'), pallet(11)))).toBe(11);
    expect(pack(binOf('20ft'), pallet(11)).bins).toHaveLength(1);
    expect(pack(binOf('40hc'), pallet(24)).bins).toHaveLength(1);
  });

  it('fills a container well with one carton size', () => {
    const { bins } = pack(binOf('40hc'), [type('a', 60, 40, 30, 5000)]);
    /* Eight 30 cm layers (240 of 270 cm) and at best 220 of 235 cm across is the most an
       upright 60×40×30 can do here: 83%. */
    const full = bins[0].volume / (1203.2 * 235.2 * 269.8);
    expect(full).toBeGreaterThan(0.82);
  });

  it('finds that cargo well under the volume limit can still not fit', () => {
    // 125 cm wide: only one across a 235 cm container, however much air is beside it.
    const crates = [type('c', 125, 125, 125, 10)];
    const volume = 10 * 1.25 ** 3;
    expect(volume).toBeLessThan(CONTAINERS['20ft'].cbm);
    expect(pack(binOf('20ft'), crates).bins.length).toBeGreaterThan(1);
  });
});

describe('cartons nothing may stand on', () => {
  it('go on top of other goods rather than wasting the floor', () => {
    const types = [
      type('coffee', 60, 40, 30, 260, { weight: 12.5 }), type('bracket', 50, 40, 20, 180, { weight: 19 }),
      type('tea', 45, 35, 25, 220, { weight: 7 }), type('lamp', 70, 50, 45, 40, { weight: 9, stackable: false }),
    ];
    const bin = binOf('40hc');
    const plan = pack(bin, types, { budgetMs: 1e9 });
    verify(bin, types, plan);
    expect(plan.bins).toHaveLength(1);
  });
});

describe('windmill layers on a pallet', () => {
  it.each([
    [110, 110, 60, 40, 4],
    [110, 110, 65, 45, 4],
    [120, 100, 48, 32, 7],
    [120, 80, 35, 25, 10],
    [120, 80, 60, 40, 4],
  ])('%i x %i holds %i x %i cartons, %i to a layer', (L, W, l, w, perLayer) => {
    const bin = { l: L, w: W, h: 150, payload: 1e6 };
    const types = [type('a', l, w, 30, perLayer * 5 + 1, { weight: 5 })];
    const plan = pack(bin, types, { budgetMs: 1e9 });
    verify(bin, types, plan);
    expect(plan.bins).toHaveLength(2);
    expect(plan.bins[0].count).toBe(perLayer * 5);
  });

  it('stays sound for mixed and fragile pallets', () => {
    const bin = { l: 110, w: 110, h: 165, payload: 400 };
    const types = [
      type('a', 60, 40, 30, 37, { weight: 12 }), type('b', 48, 32, 25, 41, { weight: 7 }),
      type('c', 65, 45, 20, 9, { weight: 14, stackable: false }),
    ];
    verify(bin, types, pack(bin, types, { budgetMs: 1e9 }));
  });
});

describe('pallets turned to interlock in a container', () => {
  it.each([
    ['20ft', 120, 80, 11], ['20ft', 120, 100, 10], ['20ft', 110, 110, 10], ['20ft', 121.9, 101.6, 10],
    ['40ft', 120, 80, 25], ['40ft', 120, 100, 22], ['40ft', 110, 110, 20], ['40ft', 121.9, 101.6, 21],
  ])('%s takes %d x %d: %d', (key, l, w, count) => {
    const bin = binOf(key);
    const types = [type('p', l, w, 150, count + 1, { weight: 300, stackable: false })];
    const plan = pack(bin, types, { budgetMs: 1e9 });
    verify(bin, types, plan);
    expect(plan.bins.map((b) => b.count)).toEqual([count, 1]);
    expect(floorCount(bin, types[0])).toBe(count);
  });

  it('works whatever is on each pallet', () => {
    const bin = binOf('20ft');
    const types = [
      type('a', 120, 100, 150, 4, { weight: 600, stackable: false }),
      type('b', 120, 100, 120, 3, { weight: 900, stackable: false }),
      type('c', 120, 100, 90, 3, { weight: 200, stackable: false }),
    ];
    const plan = pack(bin, types, { budgetMs: 1e9 });
    verify(bin, types, plan);
    expect(plan.bins).toHaveLength(1);
  });

  it('stays sound for 200 random mixes on one footprint, stacked or not', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = random(seed);
      const between = (a, b) => a + Math.floor(r() * (b - a + 1));
      const [l, w] = [[120, 80], [120, 100], [110, 110], [60, 50]][between(0, 3)];
      const bin = binOf(['20ft', '40hc'][between(0, 1)], { payload: between(2000, 26000) });
      const types = Array.from({ length: between(2, 5) }, (_, i) =>
        type(`t${i}`, l, w, between(60, 200), between(1, 14), { weight: between(0, 900), stackable: r() < 0.5 }));
      verify(bin, types, pack(bin, types, { budgetMs: 1e9 }));
    }
  });

  it('fits more large cartons in a 20 ft, and mixes them with others', () => {
    const bin = binOf('20ft', { payload: 0 });
    const types = [type('a', 60, 40, 30, 371), type('b', 30, 20, 20, 12)];
    const plan = pack(bin, types, { budgetMs: 1e9 });
    verify(bin, types, plan);
    expect(plan.bins).toHaveLength(1);
  });
});

describe('the last container', () => {
  it('takes the few cartons that would otherwise travel alone', () => {
    // As many lines as this leave no time to compare strategies: the first plan is kept.
    const types = Array.from({ length: 600 }, (_, i) =>
      type(`i${i}`, 30 + (i % 40), 25 + (i % 23), 20 + (i % 31), 20 + (i % 50), { weight: 5 + (i % 17) }));
    const bin = binOf('40hc');
    const plan = pack(bin, types, { budgetMs: 400 });
    verify(bin, types, plan);
    const [a, b] = plan.bins.slice(-2);
    expect((a.volume + b.volume) / (bin.l * bin.w * bin.h)).toBeGreaterThan(0.6);
  });
});

describe('limits', () => {
  it('starts another container when the weight runs out before the space', () => {
    const plan = pack(binOf('20ft'), [type('steel', 50, 50, 50, 60, { weight: 1000 })]);
    expect(plan.bins.map((b) => b.count)).toEqual([28, 28, 4]);
  });
  it('says why something cannot go in', () => {
    const bin = binOf('20ft');
    expect(pack(bin, [type('long', 700, 20, 20, 2)]).unplaced).toEqual([{ key: 'long', qty: 2, reason: 'size' }]);
    expect(pack(bin, [type('heavy', 50, 50, 50, 1, { weight: 30000 })]).unplaced[0].reason).toBe('weight');
    // Fits inside at 239 cm, but not through a 228 cm door.
    expect(pack(bin, [type('tall', 100, 100, 232, 1)]).unplaced[0].reason).toBe('size');
    expect(pack(bin, [type('tall', 100, 100, 232, 1, { upright: false })]).bins).toHaveLength(1);
  });
  it('copes with nothing, and with absurd quantities', () => {
    expect(pack(binOf('20ft'), [])).toEqual({ bins: [], unplaced: [] });
    const plan = pack(binOf('20ft'), [type('a', 60, 40, 30, 1_000_000)]);
    expect(plan.bins).toHaveLength(50);
    expect(plan.unplaced[0].reason).toBe('limit');
  });
  it('lays a carton on its side only when allowed', () => {
    const flat = { l: 100, w: 100, h: 30 };
    expect(pack(flat, [type('a', 30, 90, 90, 1)]).bins).toHaveLength(0);
    expect(pack(flat, [type('a', 30, 90, 90, 1, { upright: false })]).bins).toHaveLength(1);
  });
});

describe('roomFor', () => {
  it('counts what fits in the space left, and that much really does', () => {
    const bin = { l: 100, w: 100, h: 100 };
    const t = type('a', 50, 50, 50, 5);
    const { bins } = pack(bin, [t]);
    expect(roomFor(bin, bins[0], t)).toBe(3);
  });
  it('respects the weight left', () => {
    const bin = { l: 100, w: 100, h: 100, payload: 60 };
    const t = type('a', 50, 50, 50, 5, { weight: 10 });
    expect(roomFor(bin, pack(bin, [t]).bins[0], t)).toBe(1);
  });
});
