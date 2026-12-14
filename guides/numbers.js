/**
 * Every figure in the guides that the app can work out, worked out by the app.
 *
 * Typed-in numbers would drift from the calculator the day a container size or a rule
 * changes, and the guides send people straight to it to check.
 */
import { CONTAINERS } from '../src/utils/calculations';
import { computeFreight } from '../src/utils/freight';
import { PALLETS } from '../src/utils/loadPlan';
import { pack } from '../src/utils/packing';
import { buildShareLink } from '../src/utils/shareLink';
import { metaFromRaw } from '../src/utils/shipmentStore';

/** The sizes people ask about. 45 ft is left out: most forwarders quote only these three. */
export const CONTAINER_KEYS = ['20ft', '40ft', '40hc'];
export const CONTAINER_NAMES = { '20ft': '20 ft', '40ft': '40 ft', '40hc': '40 ft high cube' };

export const CARTON_SIZES = [
  [30, 20, 20], [40, 30, 20], [40, 30, 30], [45, 35, 25], [50, 40, 30], [60, 40, 30], [60, 40, 40], [60, 50, 40],
];

export const cbmOf = ([l, w, h]) => (l * w * h) / 1e6;

/** How many of one size go in one container, by space alone. */
const countIn = (key, [l, w, h], stackable = true) => {
  const c = CONTAINERS[key];
  const { bins } = pack(
    { ...c.internalCm, payload: 0, door: c.doorCm },
    [{ key: 'one', l, w, h, weight: 0, qty: 60000, stackable }],
    // Plenty of time: a build on a slow machine must print the same table.
    { budgetMs: 60000, maxBins: 1 }
  );
  return bins[0]?.count ?? 0;
};

/** With sizes exact, and with a centimetre more each way for cartons that bulge. */
export const cartonsIn = (key, size) => ({
  exact: countIn(key, size),
  spare: countIn(key, size.map((cm) => cm + 1)),
});

/** One layer on the floor, with sizes exact and with 2 cm of gap. */
export const palletsIn = (key, pallet) => {
  const { l, w } = PALLETS[pallet];
  return { exact: countIn(key, [l, w, 150], false), spare: countIn(key, [l + 2, w + 2, 150], false) };
};

/** The most cargo one container may carry, by its rating or by a country's roads. */
export const payloadKg = (key, country = 'DEFAULT') =>
  computeFreight({
    items: [], totals: { cbm: 1, grossWeight: 1, netWeight: 0 }, mode: 'ocean_fcl', container: key, country,
  }).containerPlan.payloadCapKg;

/** One shipment line, as the app would hold it. */
const line = ([length, width, height], quantity, kg) => ({
  id: 'example', name: 'Example carton', unit: 'cm', length, width, height, packSize: 1, quantity, totalPcs: quantity,
  cbmPerShipper: cbmOf([length, width, height]), grossWeightPerShipper: kg, netWeightPerUnit: 0,
});

/** What air, courier and shared sea freight would bill for one kind of carton. */
export const billedFor = (size, quantity, kg) => {
  const items = [line(size, quantity, kg)];
  const totals = { cbm: cbmOf(size) * quantity, grossWeight: kg * quantity, netWeight: 0 };
  const bill = (mode) => computeFreight({ items, totals, mode });
  return { ...totals, air: bill('air'), courier: bill('courier'), lcl: bill('ocean_lcl') };
};

/** A link that opens an example in the 3D loading view, saving nothing. */
export const exampleLink = ({ title, size, quantity, kg = 0, container, pallet = '' }) =>
  buildShareLink(
    {
      title, items: [line(size, quantity, kg)],
      meta: metaFromRaw({ containerType: container, loading: { pallet } }),
    },
    '/'
  );
