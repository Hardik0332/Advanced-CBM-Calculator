/**
 * Box-by-box container packing.
 *
 * Comparing total volume with a container's volume says whether cargo *could* fit. This
 * places every carton and says whether it does, and where.
 *
 * How it works: the container starts as one free space. A solid block of identical
 * cartons goes into the deepest, lowest free space, and what is left around it is cut into
 * new free spaces — in front, beside, on top. Two things follow from always cutting that
 * way. Every carton is fully supported, because a space only ever starts on the floor or
 * on the flat top of a block. And the placing order is a loading order: back to front.
 *
 * Finding the perfect arrangement is not feasible for real loads, so several strategies
 * are tried and the best plan kept. It may be possible to beat the result by hand; it is
 * never possible for the result to be wrong about what it shows.
 *
 * Axes, in cm: x from the closed end to the doors, y across, z up.
 */

const EPS = 1e-6;

/** Nothing real needs more, and a bad quantity must not loop for minutes. */
export const MAX_CONTAINERS = 50;

/**
 * @typedef {object} PackType - Identical cartons.
 * @property {string} key
 * @property {number} l @property {number} w @property {number} h - cm
 * @property {number} weight - kg each; 0 when unknown.
 * @property {number} qty
 * @property {boolean} [upright=true] - Keep `h` vertical; only turn on the spot.
 * @property {boolean} [stackable=true] - Whether anything may stand on it.
 */

/** The ways a carton may stand, longest side along the container first. */
export const orientationsOf = ({ l, w, h, upright = true }) => {
  const all = upright
    ? [[l, w, h], [w, l, h]]
    : [[l, w, h], [w, l, h], [l, h, w], [h, l, w], [w, h, l], [h, w, l]];
  const seen = new Set();
  return all
    .filter((o) => {
      const id = o.join('|');
      return seen.has(id) ? false : seen.add(id);
    })
    .map(([ol, ow, oh]) => ({ l: ol, w: ow, h: oh }));
};

/** Does a carton standing this way fit inside, and get in through the doors? */
const admits = (bin, o) =>
  o.l <= bin.l + EPS &&
  o.w <= bin.w + EPS &&
  o.h <= bin.h + EPS &&
  (!bin.door || (o.h <= bin.door.h + EPS && Math.min(o.l, o.w) <= bin.door.w + EPS));

/* ══════════════════════════════════════════════════════════
   Windmill layers
   ══════════════════════════════════════════════════════════ */

/* Only pallet-sized floors, and not for cartons so small that one more per layer is
   nothing: the search grows with the fourth power of how many fit along a side. */
const WINDMILL_FLOOR = 150;
const WINDMILL_MAX = 40;
const isPallet = (bin) => bin.l <= WINDMILL_FLOOR && bin.w <= WINDMILL_FLOOR;

/**
 * The layer that holds most of one carton, where turning some of them round a middle beats
 * plain rows. Four 60 × 40 cartons go on a 110 × 110 pallet this way; rows hold three.
 *
 * The floor is cut into five rectangles, four round the edge and one in the middle, each
 * filled with plain rows.
 *
 * @returns {{count: number, parts: object[]}|null} null when plain rows already fill it.
 */
const windmillLayer = (L, W, { l, w, h }) => {
  const limit = Math.floor((L * W + EPS) / (l * w));
  if (limit < 2 || limit > WINDMILL_MAX) return null;
  const ways = [{ l, w, h }, { l: w, w: l, h }];
  const grid = (a, b) => {
    let most = { count: 0 };
    for (const o of ways) {
      const nx = Math.floor((a + EPS) / o.l);
      const ny = Math.floor((b + EPS) / o.w);
      if (nx > 0 && ny > 0 && nx * ny > most.count) most = { count: nx * ny, nx, ny, o };
    }
    return most;
  };
  /* Cuts only ever need to fall where a row of cartons ends. */
  const cuts = (side) => {
    const at = new Set();
    for (let a = 0; a <= side + EPS; a += l) {
      for (let b = a; b <= side + EPS; b += w) at.add(b);
    }
    return [...at].sort((a, b) => a - b);
  };

  const xs = cuts(L);
  const ys = cuts(W);
  let best = { count: 0 };
  for (const x1 of xs) {
    for (const x2 of xs) {
      if (x2 < x1) continue;
      for (const y1 of ys) {
        for (const y2 of ys) {
          if (y2 < y1) continue;
          const parts = [
            { x: 0, y: 0, ...grid(x1, y2) },
            { x: x1, y: 0, ...grid(L - x1, y1) },
            { x: x1, y: y1, ...grid(x2 - x1, y2 - y1) },
            { x: 0, y: y2, ...grid(x2, W - y2) },
            { x: x2, y: y1, ...grid(L - x2, W - y1) },
          ];
          const count = parts.reduce((n, p) => n + p.count, 0);
          if (count > best.count) best = { count, parts: parts.filter((p) => p.count > 0) };
          if (count === limit) return best;
        }
      }
    }
  }
  return best.count > 0 ? best : null;
};

/* Large cartons and pallets only: with more than this on a floor, rows are already within
   a carton or two of the best, and the search is slow. */
const FLOOR_MAX = 70;
/** The longest piece worth searching, in carton lengths. Longer patterns repeat shorter ones. */
const PIECE = 4.2;
/** Past this many products the time is better spent trying other strategies. */
const FLOOR_TYPES = 12;

/**
 * The same for the floor of a container: cut its length into pieces, each a windmill or plain
 * rows. Ten 120 × 100 pallets go in a 20 ft container this way, turned to interlock; rows
 * hold nine, and the tenth would have meant a second container.
 *
 * @returns {{count: number, parts: object[]}|null}
 */
const floorLayer = (L, W, o) => {
  const { l, w, h } = o;
  const limit = Math.floor((L * W + EPS) / (l * w));
  if (limit < 2 || limit > FLOOR_MAX) return null;

  const lengths = new Set();
  for (let a = 0; a <= L + EPS; a += l) for (let b = a; b <= L + EPS; b += w) lengths.add(b);
  const xs = [...lengths].sort((a, b) => a - b);

  /* Rows along the length, some lengthways and some sideways, side by side. */
  const rows = (x) => {
    let most = { count: 0, parts: [] };
    for (let i = 0; i * l <= W + EPS; i++) {
      const j = Math.floor((W - i * l + EPS) / w);
      const parts = [
        { x: 0, y: 0, nx: Math.floor((x + EPS) / w), ny: i, o: { l: w, w: l, h } },
        { x: 0, y: i * l, nx: Math.floor((x + EPS) / l), ny: j, o: { l, w, h } },
      ];
      const count = parts.reduce((n, p) => n + p.nx * p.ny, 0);
      if (count > most.count) most = { count, parts };
    }
    return most;
  };

  const best = xs.map((x) => {
    const plain = rows(x);
    const turned = x <= PIECE * Math.max(l, w) + EPS ? windmillLayer(x, W, o) : null;
    return turned && turned.count > plain.count ? turned : plain;
  });
  for (let i = 1; i < xs.length; i++) {
    for (let j = 1; j < i; j++) {
      const rest = xs[i] - xs[j];
      const k = xs.findLastIndex((x) => x <= rest + EPS);
      if (best[j].count + best[k].count <= best[i].count) continue;
      best[i] = {
        count: best[j].count + best[k].count,
        parts: [...best[j].parts, ...best[k].parts.map((p) => ({ ...p, x: p.x + xs[j] }))],
      };
    }
  }
  // Of equals, the shortest: it leaves the most clear floor at the doors.
  const most = Math.max(...best.map((b) => b.count));
  const { count, parts } = best.find((b) => b.count === most);
  return count > 0 ? { count, parts: parts.filter((p) => p.nx * p.ny > 0) } : null;
};

/** How many of one size stand on the floor, one layer, when they may be turned to interlock. */
export const floorCount = (bin, type) => floorLayer(bin.l, bin.w, type)?.count ?? 0;

/** Every place in a pattern, from the closed end to the doors. */
const cellsOf = ({ parts }) =>
  parts
    .flatMap(({ x, y, nx, ny, o }) =>
      Array.from({ length: nx * ny }, (_, i) => ({
        x: x + Math.floor(i / ny) * o.l, y: y + (i % ny) * o.w, l: o.l, w: o.w,
      }))
    )
    .sort((a, b) => a.x - b.x || a.y - b.y);

/** Windmill layers for each type on this floor, or null where none apply. */
const windmillsFor = (bin, types) => {
  const pallet = isPallet(bin);
  if (!pallet && types.length > FLOOR_TYPES) return null;
  const found = new Map();
  for (const type of types) {
    // A pattern is laid whole or not at all, so a few cartons cannot use one.
    if (!pallet && type.qty * type.l * type.w < bin.l * bin.w * 0.6) continue;
    const layers = [];
    const seen = new Set();
    for (const o of orientationsOf(type)) {
      if (seen.has(o.h) || o.h > bin.h + EPS || !admits(bin, o)) continue;
      seen.add(o.h);
      const layer = (pallet ? windmillLayer : floorLayer)(bin.l, bin.w, o);
      if (layer) layers.push({ ...layer, h: o.h });
    }
    if (layers.length > 0) found.set(type.key, layers);
  }
  return found.size > 0 ? found : null;
};

/* ══════════════════════════════════════════════════════════
   One container
   ══════════════════════════════════════════════════════════ */

/**
 * The strategies. `rank` orders candidate blocks, highest first; `split` decides which
 * of the two leftover pieces beside a block gets the shared corner. `flatLast` keeps cartons
 * that nothing may stand on for spaces no other carton fits: on the floor they waste all the
 * height above them, on top of other goods they waste nothing. `headroom` goes further and
 * stacks the other cartons a little lower, so that there is a top for them to go on.
 *
 * `wall` places one row of cartons at a time, from side to side and floor to roof, the way
 * a container is loaded by hand. Without it one product can run the whole length in a thin
 * row and leave a strip beside it that nothing fits.
 */
const bySection = (c) => c.section;
const byVolume = (c) => c.volume;
const byCartonSize = (c) => c.type.l * c.type.w * c.type.h;
const byCartonWeight = (c) => c.type.weight;

const byCover = (c) => c.cover;

/* A very large shipment may only have time for the first, so that is the best all-rounder. */
const STRATEGIES = [
  { rank: [byCover, byVolume], split: 'largest', covers: true },
  { rank: [byCover, byVolume], split: 'wall', covers: true, wall: true },
  { rank: [byCartonSize, byCover, byVolume], split: 'wall', covers: true, wall: true },
  { rank: [byCartonWeight, byCover, byVolume], split: 'wall', covers: true, wall: true },
  { rank: [byVolume, bySection], split: 'wall', wall: true },
  { rank: [byCover, byVolume], split: 'wall', covers: true },
  { rank: [byCartonWeight, byCartonSize, byCover, byVolume], split: 'largest', covers: true },
  { rank: [byCartonSize, byCover, byVolume], split: 'wall', covers: true },
  { rank: [bySection, byVolume], split: 'wall' },
  { rank: [byVolume, bySection], split: 'wall' },
  { rank: [byCartonSize, bySection, byVolume], split: 'wall' },
  { rank: [byCartonWeight, byCartonSize, bySection], split: 'wall' },
  { rank: [bySection, byVolume], split: 'largest' },
  { rank: [byVolume, bySection], split: 'largest' },
  { rank: [byCartonSize, bySection, byVolume], split: 'largest' },
  { rank: [byCartonWeight, byCartonSize, bySection], split: 'largest' },
];

const better = (rank, a, b) => {
  for (const f of rank) {
    const d = f(a) - f(b);
    if (Math.abs(d) > EPS) return d > 0;
  }
  return false;
};

/** Deepest first, then lowest, then from one side: the order a person would load. */
const nextSpace = (spaces) => {
  let best = 0;
  for (let i = 1; i < spaces.length; i++) {
    const a = spaces[i];
    const b = spaces[best];
    if (
      a.x < b.x - EPS ||
      (a.x < b.x + EPS && (a.z < b.z - EPS || (a.z < b.z + EPS && a.y < b.y - EPS)))
    ) {
      best = i;
    }
  }
  return spaces.splice(best, 1)[0];
};

/**
 * Fill one container.
 *
 * @param {{l: number, w: number, h: number, payload?: number, door?: {w: number, h: number}}} bin
 * @param {PackType[]} types
 * @param {Map<string, number>} remaining - Cartons left per type. Reduced as they are placed.
 * @param {object} strategy
 * @param {{spaces: object[], weight: number}|null} [start] - Carry on from an earlier result.
 */
const fillOne = (bin, types, remaining, strategy, start = null) => {
  if (strategy.cells) return fillCells(bin, types, remaining, strategy.cells);

  const spaces = start
    ? start.spaces.map((s) => ({ ...s }))
    : [{ x: 0, y: 0, z: 0, l: bin.l, w: bin.w, h: bin.h, under: Infinity }];
  const unused = [];
  const blocks = [];
  let weight = start?.weight ?? 0;
  const payload = bin.payload > 0 ? bin.payload : Infinity;

  const options = types.map((type) => ({
    type,
    ways: orientationsOf(type).filter((o) => admits(bin, o)),
  }));

  /* The widest single row of anything still to load that fits beside a block. Lets a
     choice be judged by the whole width it leads to: in a 235 cm container two Euro
     pallets end-on (160 cm) look better than one sideways (120 cm), until you see that
     the second leaves room for another row and the first does not. */
  const widths = [...new Set(options.flatMap(({ ways }) => ways.map((o) => o.w)))];
  const bestRow = (gap) =>
    widths.reduce((most, w) => Math.max(most, Math.floor((gap + EPS) / w) * w), 0);
  const narrower = strategy.covers ? 3 : 0;

  /* A pallet or container starts with whole windmill layers of its heaviest product, if it has
     enough for one; whatever is left goes on top, or by the doors, in the ordinary way. */
  if (strategy.windmills && !start) {
    let best = null;
    for (const { type } of options) {
      const left = remaining.get(type.key) || 0;
      const allowed = type.weight > 0 ? Math.min(left, Math.floor((payload + EPS) / type.weight)) : left;
      for (const { count, parts, h } of strategy.windmills.get(type.key) || []) {
        const fit = type.stackable === false ? 1 : Math.floor((bin.h + EPS) / h);
        const nz = Math.min(fit, Math.floor(allowed / count));
        if (nz < 1) continue;
        const c = { type, parts, h, nz, count: nz * count };
        if (
          !best ||
          type.weight > best.type.weight + EPS ||
          (type === best.type && c.count > best.count)
        ) {
          best = c;
        }
      }
    }
    if (best) {
      const { type, nz } = best;
      spaces.length = 0;
      for (const { x, y, nx, ny, o } of best.parts) {
        const [bl, bw, bh] = [nx * o.l, ny * o.w, nz * o.h];
        blocks.push({ key: type.key, x, y, z: 0, o, nx, ny, nz, count: nx * ny * nz, l: bl, w: bw, h: bh });
        if (type.stackable !== false && bin.h - bh > EPS) {
          spaces.push({
            x, y, z: bh, l: bl, w: bw, h: bin.h - bh,
            under: type.weight > 0 ? type.weight : Infinity,
          });
        }
      }
      const end = blocks.reduce((m, b) => Math.max(m, b.x + b.l), 0);
      if (bin.l - end > EPS) {
        spaces.push({ x: end, y: 0, z: 0, l: bin.l - end, w: bin.w, h: bin.h, under: Infinity });
      }
      remaining.set(type.key, remaining.get(type.key) - best.count);
      weight += best.count * type.weight;
    }
  }

  while (spaces.length > 0) {
    const s = nextSpace(spaces);
    let best = null;
    let flat = null; // the best choice among cartons nothing may stand on

    /* How much height to leave above `type` for a fragile carton it could carry. */
    const headroomOver = (type) => {
      if (!strategy.headroom || type.stackable === false) return 0;
      let least = Infinity;
      for (const f of options) {
        if (f.type.stackable !== false || !(remaining.get(f.type.key) > 0)) continue;
        if (f.type.weight > 0 && type.weight > 0 && f.type.weight > type.weight) continue;
        for (const o of f.ways) least = Math.min(least, o.h);
      }
      return least === Infinity ? 0 : least;
    };

    for (const { type, ways } of options) {
      const left = remaining.get(type.key) || 0;
      if (left <= 0) continue;
      // A heavier carton never goes on a lighter one. Unknown weights are not judged.
      if (type.weight > 0 && type.weight > s.under + EPS) continue;
      const allowed =
        type.weight > 0 ? Math.min(left, Math.floor((payload - weight + EPS) / type.weight)) : left;
      if (allowed <= 0) continue;
      const spare = headroomOver(type);

      for (const o of ways) {
        const rows = Math.floor((s.l + EPS) / o.l);
        const maxX = strategy.wall ? Math.min(1, rows) : rows;
        const maxY = Math.floor((s.w + EPS) / o.w);
        const full = Math.floor((s.h + EPS) / o.h);
        // At least one layer: headroom is worth giving up height for, not a place.
        const layers = spare > 0 ? Math.max(Math.min(1, full), Math.floor((s.h - spare + EPS) / o.h)) : full;
        const maxZ = type.stackable === false ? Math.min(1, layers) : layers;
        if (maxX < 1 || maxY < 1 || maxZ < 1) continue;

        // Up, then across, then forward — always a full, solid block.
        const nz = Math.min(maxZ, allowed);
        const across = Math.min(maxY, Math.floor(allowed / nz));
        for (let ny = across; ny >= Math.max(1, across - narrower); ny--) {
          const nx = Math.min(maxX, Math.floor(allowed / (nz * ny)));
          const c = {
            type, o, nx, ny, nz,
            volume: nx * ny * nz * o.l * o.w * o.h,
            section: (ny * o.w * nz * o.h) / (s.w * s.h),
            cover: strategy.covers
              ? ((ny * o.w + bestRow(s.w - ny * o.w)) * nz * o.h) / (s.w * s.h)
              : 0,
          };
          if (strategy.flatLast && type.stackable === false) {
            if (!flat || better(strategy.rank, c, flat)) flat = c;
          } else if (!best || better(strategy.rank, c, best)) {
            best = c;
          }
        }
      }
    }

    best = strategy.headroom && s.z > 0 ? flat || best : best || flat;
    if (!best) {
      unused.push(s);
      continue;
    }

    const { type, o, nx, ny, nz } = best;
    const count = nx * ny * nz;
    const bl = nx * o.l;
    const bw = ny * o.w;
    const bh = nz * o.h;
    remaining.set(type.key, remaining.get(type.key) - count);
    weight += count * type.weight;
    blocks.push({ key: type.key, x: s.x, y: s.y, z: s.z, o, nx, ny, nz, count, l: bl, w: bw, h: bh });

    const add = (space) => {
      if (space.l > EPS && space.w > EPS && space.h > EPS) spaces.push(space);
    };
    if (type.stackable !== false) {
      add({
        x: s.x, y: s.y, z: s.z + bh, l: bl, w: bw, h: s.h - bh,
        under: type.weight > 0 ? type.weight : s.under,
      });
    }
    const wall =
      strategy.split === 'wall' || (s.l - bl) * s.w >= s.l * (s.w - bw);
    add({ ...s, y: s.y + bw, l: wall ? bl : s.l, w: s.w - bw });
    add({ ...s, x: s.x + bl, l: s.l - bl, w: wall ? s.w : bw });
  }

  const volume = blocks.reduce((v, b) => v + b.l * b.w * b.h, 0);
  return {
    blocks,
    weight,
    volume,
    count: blocks.reduce((n, b) => n + b.count, 0),
    usedLength: blocks.reduce((m, b) => Math.max(m, b.x + b.l), 0),
    spaces: unused,
  };
};

/**
 * Fill one container with things that all stand on the same footprint, which is what loaded
 * pallets are: the pattern says where they stand, whatever is on each. Heaviest first, from
 * the closed end.
 */
const fillCells = (bin, types, remaining, cells) => {
  const payload = bin.payload > 0 ? bin.payload : Infinity;
  const order = [...types].sort((a, b) => b.weight - a.weight);
  const blocks = [];
  const spaces = [];
  let weight = 0;
  for (const c of cells) {
    let z = 0;
    let under = Infinity;
    let open = true;
    while (open) {
      const [top, base] = [z, under];
      const type = order.find(
        (t) =>
          remaining.get(t.key) > 0 &&
          top + t.h <= bin.h + EPS &&
          !(t.weight > 0 && t.weight > base + EPS) &&
          weight + t.weight <= payload + EPS
      );
      if (!type) break;
      const o = { l: c.l, w: c.w, h: type.h };
      blocks.push({ key: type.key, x: c.x, y: c.y, z, o, nx: 1, ny: 1, nz: 1, count: 1, ...o });
      remaining.set(type.key, remaining.get(type.key) - 1);
      weight += type.weight;
      z += type.h;
      if (type.weight > 0) under = type.weight;
      open = type.stackable !== false;
    }
    if (open && bin.h - z > EPS) spaces.push({ ...c, z, h: bin.h - z, under });
  }
  const end = cells.reduce((m, c) => Math.max(m, c.x + c.l), 0);
  if (bin.l - end > EPS) spaces.push({ x: end, y: 0, z: 0, l: bin.l - end, w: bin.w, h: bin.h, under: Infinity });
  return {
    blocks,
    weight,
    volume: blocks.reduce((v, b) => v + b.l * b.w * b.h, 0),
    count: blocks.length,
    usedLength: blocks.reduce((m, b) => Math.max(m, b.x + b.l), 0),
    spaces,
  };
};

/** The pattern for several types on one footprint, or null when they differ or may be tipped. */
const sharedCells = (bin, types) => {
  if (isPallet(bin) || types.length < 2) return null;
  const [first] = types;
  const same = types.every(
    (t) =>
      t.upright !== false &&
      Math.abs(Math.max(t.l, t.w) - Math.max(first.l, first.w)) < EPS &&
      Math.abs(Math.min(t.l, t.w) - Math.min(first.l, first.w)) < EPS
  );
  const layer = same ? floorLayer(bin.l, bin.w, first) : null;
  return layer && cellsOf(layer);
};

/* ══════════════════════════════════════════════════════════
   A whole shipment
   ══════════════════════════════════════════════════════════ */

const total = (remaining) => [...remaining.values()].reduce((a, b) => a + b, 0);

/** Fill container after container. `pick(remaining)` fills one and reduces `remaining`. */
const fillAll = (remaining, maxBins, pick) => {
  const bins = [];
  while (total(remaining) > 0 && bins.length < maxBins) {
    const bin = pick(remaining);
    if (bin.count === 0) break;
    bins.push(bin);
  }
  return { bins, remaining };
};

/** Fewer cartons left out, then fewer containers, then the most clear floor at the doors,
    then the earlier ones fuller. On a pallet clear floor is worth nothing, so fullness
    decides: 20 + 1 on two pallets rather than 15 + 6. */
const beats = (a, b, pallet) => {
  const left = total(a.remaining) - total(b.remaining);
  if (left !== 0) return left < 0;
  if (a.bins.length !== b.bins.length) return a.bins.length < b.bins.length;
  const used = (a.bins.at(-1)?.usedLength ?? 0) - (b.bins.at(-1)?.usedLength ?? 0);
  if (!pallet && Math.abs(used) > EPS) return used < 0;
  return (a.bins.at(-1)?.count ?? 0) < (b.bins.at(-1)?.count ?? 0);
};

/**
 * Repack the last two containers as one, for as long as that works. Each container is
 * filled without knowing what is left over, so a few cartons can end up alone in the last.
 */
const mergeTail = (bin, types, bins, strategies, deadline) => {
  let merged = bins;
  while (merged.length > 1) {
    const [a, b] = merged.slice(-2);
    const payload = bin.payload > 0 ? bin.payload : Infinity;
    if (a.volume + b.volume > bin.l * bin.w * bin.h || a.weight + b.weight > payload + EPS) break;
    const counts = new Map();
    for (const block of [...a.blocks, ...b.blocks]) {
      counts.set(block.key, (counts.get(block.key) || 0) + block.count);
    }
    const here = types.filter((t) => counts.has(t.key));
    let one = null;
    for (const strategy of strategies) {
      if (Date.now() > deadline) break;
      const left = new Map(counts);
      const result = fillOne(bin, here, left, strategy);
      if (total(left) === 0 && (!one || result.usedLength < one.usedLength - EPS)) one = result;
    }
    if (!one) break;
    merged = [...merged.slice(0, -2), one];
  }
  return merged;
};

/**
 * Plan a shipment into as many identical containers as it needs.
 *
 * @param {object} bin - Inside size in cm, `payload` in kg, optional `door`.
 * @param {PackType[]} types
 * @param {{budgetMs?: number, maxBins?: number}} [opts] - Stop trying more strategies after this long. The
 *   first is always finished, so there is always an answer.
 * @returns {{bins: object[], unplaced: Array<{key: string, qty: number, reason: string}>}}
 */
export const pack = (bin, types, { budgetMs = 400, maxBins = MAX_CONTAINERS } = {}) => {
  const usable = [];
  const unplaced = [];
  for (const type of types) {
    if (!(type.qty > 0)) continue;
    if (!orientationsOf(type).some((o) => admits(bin, o))) {
      unplaced.push({ key: type.key, qty: type.qty, reason: 'size' });
    } else if (type.weight > 0 && bin.payload > 0 && type.weight > bin.payload + EPS) {
      unplaced.push({ key: type.key, qty: type.qty, reason: 'weight' });
    } else {
      usable.push(type);
    }
  }
  if (usable.length === 0) return { bins: [], unplaced };

  const fresh = () => new Map(usable.map((t) => [t.key, t.qty]));
  const mixed =
    usable.some((t) => t.stackable === false) && usable.some((t) => t.stackable !== false);
  // Most promising first, since a large shipment may not get through them all.
  const windmills = windmillsFor(bin, usable);
  const strategies = mixed
    ? [
        ...STRATEGIES.map((s) => ({ ...s, flatLast: true, headroom: true })),
        ...STRATEGIES.map((s) => ({ ...s, flatLast: true })),
        ...STRATEGIES,
      ]
    : [...STRATEGIES];
  if (windmills) strategies.splice(1, 0, { ...STRATEGIES[0], windmills });
  const cells = sharedCells(bin, usable);
  if (cells) strategies.splice(1, 0, { cells });
  const started = Date.now();
  const inTime = () => Date.now() - started < budgetMs;
  let best = null;
  const consider = (plan) => {
    if (!best || beats(plan, best, isPallet(bin))) best = plan;
  };

  for (const strategy of strategies) {
    if (best && !inTime()) break;
    consider(fillAll(fresh(), maxBins, (left) => fillOne(bin, usable, left, strategy)));
  }

  // Different strategies suit different containers of one shipment: take the fullest each time.
  if (best.bins.length > 1 && inTime()) {
    consider(
      fillAll(fresh(), maxBins, (left) => {
        let top = null;
        let after = null;
        for (const strategy of strategies) {
          if (top && !inTime()) break;
          const trial = new Map(left);
          const result = fillOne(bin, usable, trial, strategy);
          if (!top || result.volume > top.volume + EPS) {
            top = result;
            after = trial;
          }
        }
        for (const [key, n] of after) left.set(key, n);
        return top;
      })
    );
  }

  best = { ...best, bins: mergeTail(bin, usable, best.bins, strategies, Date.now() + budgetMs / 2) };

  for (const [key, qty] of best.remaining) {
    if (qty > 0) unplaced.push({ key, qty, reason: 'limit' });
  }
  return { bins: best.bins, unplaced };
};

/**
 * How many more of one carton still go into a packed container, without moving anything.
 * A lower bound: repacking from scratch might find room for a few more.
 *
 * @param {object} bin
 * @param {object} packed - One of `pack().bins`.
 * @param {PackType} type
 * @returns {number}
 */
export const roomFor = (bin, packed, type) => {
  const most = 1e6;
  return STRATEGIES.reduce((best, strategy) => {
    const left = new Map([[type.key, most]]);
    return Math.max(best, fillOne(bin, [type], left, strategy, packed).count);
  }, 0);
};

/** Every carton of a block, as positions and sizes, bottom layer first. */
export const cartonsOf = (block) => {
  const { x, y, z, o, nx, ny, nz } = block;
  const out = [];
  for (let k = 0; k < nz; k++) {
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        out.push({ x: x + i * o.l, y: y + j * o.w, z: z + k * o.h, l: o.l, w: o.w, h: o.h });
      }
    }
  }
  return out;
};
