/**
 * The guide pages, in the order they are listed. Only names and addresses, so the app's
 * footer can link to them without carrying their text. The pages are in `/guides`.
 */
export const GUIDES = [
  { slug: 'how-to-calculate-cbm', short: 'How to calculate CBM' },
  { slug: 'how-many-cartons-fit-in-a-container', short: 'Cartons in a container' },
  { slug: 'how-many-pallets-fit-in-a-container', short: 'Pallets in a container' },
  { slug: 'container-sizes', short: 'Container sizes' },
  { slug: 'lcl-or-fcl', short: 'LCL or FCL' },
  { slug: 'volumetric-weight', short: 'Volumetric weight' },
];

export const guidePath = (slug) => `/guides/${slug}/`;
