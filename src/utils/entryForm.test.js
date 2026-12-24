import { describe, expect, it } from 'vitest';
import { cartonsOf, withCartons, withPack } from './entryForm';
import { itemFromForm } from './shipmentItems';

const form = (over) => ({
  name: 'Brackets', unit: 'cm', length: 50, width: 40, height: 20, packSize: 50, totalPcs: '', cartons: '',
  netWeight: '', grossWeight: 19, presetCBM: '', ...over,
});

describe('entering goods by the carton', () => {
  it('turns cartons into pieces', () => {
    expect(itemFromForm(withCartons(form(), '12'))).toMatchObject({ quantity: 12, totalPcs: 600 });
  });

  it('keeps a part-filled last carton when a line is opened and saved again', () => {
    const opened = form({ totalPcs: 2980 });
    expect(cartonsOf(opened)).toBe(60);
    expect(itemFromForm(opened)).toMatchObject({ quantity: 60, totalPcs: 2980 });
  });

  it('keeps the cartons when the pieces in each change, in whichever order they are typed', () => {
    expect(itemFromForm(withPack(withCartons(form(), '10'), '24'))).toMatchObject({ quantity: 10, totalPcs: 240 });
    expect(itemFromForm(withPack(form({ totalPcs: 500 }), '24'))).toMatchObject({ quantity: 10, totalPcs: 240 });
    // Emptying the box to type a new number must not lose the cartons.
    const cleared = withPack(withCartons(form(), '10'), '');
    expect(cartonsOf(cleared)).toBe('10');
    expect(itemFromForm(withPack(cleared, '6'))).toMatchObject({ quantity: 10, totalPcs: 60 });
  });

  it('never makes part of a carton, or none', () => {
    expect(itemFromForm(withCartons(form(), '2.5')).quantity).toBe(3);
    for (const v of ['', '0', '-4', 'x']) expect(itemFromForm(withCartons(form(), v)).quantity).toBe(1);
  });
});
