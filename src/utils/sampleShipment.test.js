import { describe, expect, it } from 'vitest';
import { sampleShipment } from './sampleShipment';
import { resolveContainer } from './calculations';
import { hasRates } from './costCompare';
import { prepareExport } from './exporting';
import { buildLoadPlan } from './loadPlan';
import { computeTotals } from './shipmentItems';
import { addSharedCopy, createStore, getActive, metaToRaw, newShipment, serializeList } from './shipmentStore';
import { migrateShipments } from './schema';

describe('the sample shipment', () => {
  const { items, meta } = sampleShipment();
  const added = getActive(addSharedCopy(createStore([], null), sampleShipment()));

  it('fits the container it is shown in, with every carton placed', () => {
    const plan = buildLoadPlan({
      items: added.items, container: resolveContainer(meta.containerType), payloadKg: 28200, loading: meta.loading,
    });
    expect(plan.leftOut).toEqual([]);
    expect(plan.containers).toHaveLength(1);
  });

  it('fills in every document', () => {
    const ctx = prepareExport({ shipment: added.items, totals: computeTotals(items), meta: metaToRaw(meta), company: null });
    expect(ctx.records.every((r) => r.amount > 0 && r.sku && r.origin)).toBe(true);
    expect(ctx.consignee.name).toContain('Example');
  });

  it('brings no freight rates that could be mistaken for real ones', () => {
    expect(hasRates(meta.costs)).toBe(false);
  });

  it('survives saving, and leaves other shipments alone', () => {
    const [back] = migrateShipments(JSON.parse(JSON.stringify(serializeList([added])))).items;
    expect(computeTotals(back.items)).toEqual(computeTotals(items));
    const mine = { ...newShipment({ name: 'Mine' }), updatedAt: 1, createdAt: 0 };
    const store = addSharedCopy(createStore([mine], mine.id), sampleShipment());
    expect(store.list.map((s) => s.name)).toEqual(['Mine', 'Sample shipment']);
    expect(store.list[0]).toBe(mine);
  });
});
