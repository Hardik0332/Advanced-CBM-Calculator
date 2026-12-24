import { describe, expect, it } from 'vitest';
import { basicModeOf, containersNeeded, hiddenSettings, pickBasicMode, shippingAnswer } from './basicMode';
import { computeFreight } from './freight';
import { computeTotals } from './shipmentItems';
import { metaFromRaw } from './shipmentStore';

const carton = (over) => ({
  id: 'a', name: 'Box', unit: 'cm', length: 60, width: 40, height: 30, packSize: 1, quantity: 100, totalPcs: 100,
  cbmPerShipper: 0.072, grossWeightPerShipper: 5, netWeightPerUnit: 0, ...over,
});
const freightFor = (mode, over, container = '20ft') => {
  const items = [carton(over)];
  return computeFreight({ items, totals: computeTotals(items), mode, container });
};
const plan = (count) => ({ applicable: true, count, container: { short: "20'" } });
const fit = (count, over) => ({ count, left: 0, unsized: 0, ...over });

describe('Sea, Air or Courier', () => {
  it('shows both sea modes as Sea, and does not undo a shared container picked in Advanced', () => {
    expect(['ocean_fcl', 'ocean_lcl', 'air', 'courier'].map(basicModeOf)).toEqual(['sea', 'sea', 'air', 'courier']);
    expect(pickBasicMode('sea', 'ocean_lcl')).toBe('ocean_lcl');
    expect(pickBasicMode('sea', 'air')).toBe('ocean_fcl');
    expect(pickBasicMode('courier', 'ocean_lcl')).toBe('courier');
  });
});

describe('containers to plan for', () => {
  it('takes the larger answer', () => {
    expect(containersNeeded(fit(2), plan(1))).toMatchObject({ count: 2, tight: false });
    expect(containersNeeded(fit(1), plan(2))).toMatchObject({ count: 2, tight: true });
  });

  it('uses the volume when the cartons could not all be placed for want of a size', () => {
    expect(containersNeeded(fit(1, { unsized: 5 }), plan(3)).count).toBe(3);
    expect(containersNeeded(null, plan(3)).count).toBe(3);
  });

  it('gives no number when something does not fit, or there is no container', () => {
    expect(containersNeeded(fit(1, { left: 4 }), plan(1))).toBeNull();
    expect(containersNeeded(fit(1), { applicable: false })).toBeNull();
  });
});

describe('the one shipping answer', () => {
  it('counts containers for sea', () => {
    expect(shippingAnswer(freightFor('ocean_fcl'), fit(1)).headline).toBe("1 × 20' container");
    expect(shippingAnswer(freightFor('ocean_fcl'), fit(1, { left: 3 })).headline).toBe('Does not fit');
    expect(shippingAnswer(freightFor('ocean_fcl', {}, 'none'), null).headline).toBe('Choose a container');
  });

  it('is the same weight Advanced bills, with the reason', () => {
    const light = freightFor('air');
    expect(shippingAnswer(light, null).headline).toBe(`${light.chargeableBilled.toLocaleString()} kg`);
    expect(shippingAnswer(light, null).why).toContain('by size');
    expect(shippingAnswer(freightFor('courier', { grossWeightPerShipper: 90 }), null)).toMatchObject({ headline: '9,000 kg', why: expect.stringContaining('by weight') });
    expect(shippingAnswer(freightFor('ocean_lcl'), null).headline).toContain('revenue tons');
  });
});

describe('settings Basic does not show', () => {
  it('says nothing about a new shipment', () => {
    expect(hiddenSettings(metaFromRaw(null))).toEqual([]);
  });

  it('names every one in use', () => {
    const meta = metaFromRaw({
      containerType: 'custom', freightMode: 'ocean_lcl', destinationCountry: 'US', carrierProfile: 'DHL_EXPRESS',
      ruleOverrides: { divisorCm3PerKg: 4000 }, loading: { pallet: 'euro' },
    });
    const list = hiddenSettings({ ...meta, loading: { ...meta.loading, pallet: 'euro' } });
    expect(list).toHaveLength(6);
    expect(list.join()).toMatch(/United States|US/);
    expect(list.join()).toContain('DHL');
  });
});
