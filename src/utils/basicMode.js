/**
 * What Basic shows in place of the detailed figures.
 *
 * Kept apart from the screens so its one-line answers can be tested, and so the PDF says
 * the same thing the screen does.
 */
import { CUSTOM_CONTAINER, NO_CONTAINER } from './calculations';
import { CARRIER_PROFILES, DEFAULT_CARRIER } from './carrierProfiles';
import { DEFAULT_COUNTRY, countryLabel } from './countryProfiles';
import { billedFigure } from './freight';

/** The containers Basic offers. Any other one already chosen is still listed. */
export const BASIC_CONTAINERS = ['20ft', '40ft', '40hc'];

export const BASIC_MODES = [
  { key: 'sea', label: 'Sea', icon: '🚢' },
  { key: 'air', label: 'Air', icon: '✈️' },
  { key: 'courier', label: 'Courier', icon: '📦' },
];

const isSea = (mode) => mode === 'ocean_fcl' || mode === 'ocean_lcl';

/** Which of the three a freight mode is. */
export const basicModeOf = (mode) => (isSea(mode) ? 'sea' : mode);

/** The freight mode to use when one is picked. Sea keeps a shared container chosen in Advanced. */
export const pickBasicMode = (key, current) => {
  if (key !== 'sea') return key;
  return isSea(current) ? current : 'ocean_fcl';
};

/**
 * How many containers to plan for.
 *
 * The larger of the two answers: the volume estimate leaves room for loading by hand, and
 * placing the real cartons catches sizes that waste space.
 *
 * @returns {{count: number, name: string, tight: boolean}|null} Null when there is no
 *   container, or some cartons do not fit in one at all.
 */
export const containersNeeded = (realFit, plan) => {
  if (!plan?.applicable || !plan.container || realFit?.left > 0) return null;
  const placed = realFit && !realFit.unsized ? realFit.count : 0;
  const count = Math.max(placed, plan.count);
  if (!count) return null;
  return { count, name: plan.container.short, tight: placed > 0 && placed < plan.count };
};

/** One answer for how the shipment is charged: a headline and why. */
export const shippingAnswer = (freight, realFit) => {
  if (freight.mode === 'ocean_fcl') {
    if (realFit?.left > 0) {
      return { headline: 'Does not fit', why: `${realFit.left.toLocaleString()} cartons do not fit in this container. Try a bigger one.` };
    }
    const need = containersNeeded(realFit, freight.containerPlan);
    if (!need) return { headline: 'Choose a container', why: 'Sea freight is charged by the container.' };
    return {
      headline: `${need.count} × ${need.name} container${need.count === 1 ? '' : 's'}`,
      why: need.tight
        ? 'You pay for the whole container. The cartons may just fit in fewer, but that leaves no spare room.'
        : 'You pay for the whole container, however full it is.',
    };
  }
  const billed = billedFigure(freight);
  if (freight.mode === 'ocean_lcl') {
    return { headline: `${billed.value.toLocaleString()} revenue tons`, why: 'A shared container is charged by size or weight, whichever is more.' };
  }
  return {
    headline: `${billed.value.toLocaleString()} kg`,
    why: freight.basis === 'volumetric'
      ? 'Charged by size, because the cartons are big for their weight.'
      : 'Charged by weight, because the cartons are heavy for their size.',
  };
};

/**
 * Settings made in Advanced that change what Basic shows. Listed on screen, so a number is
 * never different without a reason.
 *
 * @returns {string[]}
 */
export const hiddenSettings = ({ containerType, freightMode, destinationCountry, carrierProfile, ruleOverrides, loading }) => [
  containerType === CUSTOM_CONTAINER && 'your own container size',
  containerType === NO_CONTAINER && 'no container',
  freightMode === 'ocean_lcl' && 'a shared container (LCL)',
  destinationCountry && destinationCountry !== DEFAULT_COUNTRY && `road limits for ${countryLabel(destinationCountry)}`,
  carrierProfile && carrierProfile !== DEFAULT_CARRIER && `${CARRIER_PROFILES[carrierProfile]?.label ?? 'carrier'} rules`,
  Object.keys(ruleOverrides || {}).length > 0 && 'your own freight rules',
  loading?.pallet && 'loading on pallets',
].filter(Boolean);
