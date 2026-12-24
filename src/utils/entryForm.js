/**
 * The entry form counted in cartons, as Basic asks for it.
 *
 * The form itself holds total pieces, which Advanced types directly and which can leave a
 * part-filled last carton. `cartons` is only set once someone types a carton count, and
 * from then on the pieces follow it. Until then the count is worked out from the pieces, so
 * opening a part-filled line and saving it again changes nothing.
 */
const positive = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const piecesFor = (cartons, packSize) => {
  const pieces = Math.ceil(positive(cartons)) * positive(packSize);
  return pieces > 0 ? pieces : '';
};

/** What the "Number of cartons" box shows. */
export const cartonsOf = (form) => {
  if (form.cartons !== '' && form.cartons != null) return form.cartons;
  const [pieces, pack] = [positive(form.totalPcs), positive(form.packSize)];
  return pieces && pack ? Math.ceil(pieces / pack) : '';
};

export const withCartons = (form, cartons) => ({
  ...form, cartons, totalPcs: piecesFor(cartons, form.packSize),
});

/** Change the pieces per carton and keep the number of cartons. */
export const withPack = (form, packSize) => {
  const cartons = cartonsOf(form);
  return { ...form, packSize, cartons, totalPcs: piecesFor(cartons, packSize) };
};
