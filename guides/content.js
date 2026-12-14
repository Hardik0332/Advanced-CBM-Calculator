/**
 * What the guides say. Figures come from `numbers.js`; only the words are written here.
 *
 * Each guide answers its question in the first two sentences, then shows the working. A
 * reader who leaves after one paragraph should leave with the right number.
 */
import { CONTAINERS } from '../src/utils/calculations';
import { PALLETS } from '../src/utils/loadPlan';
import { guidePath } from '../src/utils/guideList';
import {
  CARTON_SIZES, CONTAINER_KEYS, CONTAINER_NAMES, billedFor, cartonsIn, cbmOf, exampleLink, palletsIn, payloadKg,
} from './numbers';

const n = (v, dp = 0) => v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
/** Up to `dp` decimals, without trailing zeros. */
const short = (v, dp = 4) => v.toLocaleString('en-US', { maximumFractionDigits: dp });
const sizeName = ([l, w, h]) => `${l} × ${w} × ${h} cm`;
/** Rounded, for figures that are only ever "about". */
const about = (v) => n(Math.round(v / 100) * 100);
const between = ({ exact, spare }) => (exact === spare ? n(exact) : `${n(spare)} to ${n(exact)}`);
const link = (slug, text) => `<a href="${guidePath(slug)}">${text}</a>`;

/** First column is the row's heading. `left` lists the other columns that hold words. */
const table = (caption, heads, rows, left = []) => `
<div class="table"><p>${caption}</p><div class="scroll" tabindex="0" role="region" aria-label="${caption}"><table>
<thead><tr>${heads.map((h, i) => `<th scope="col"${i === 0 || left.includes(i) ? ' class="l"' : ''}>${h}</th>`).join('')}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${c}</th>` : `<td${left.includes(i) ? ' class="l"' : ''}>${c}</td>`)).join('')}</tr>`).join('')}</tbody>
</table></div></div>`;

const tryIt = (href, text, note = '') =>
  `<p class="try"><a class="button" href="${href}">${text}</a>${note ? ` <span>${note}</span>` : ''}</p>`;

const BOX = [60, 40, 30];

export const CONTENT = {
  'how-to-calculate-cbm': async () => {
    const one = cbmOf(BOX);
    const lines = [['Coffee', BOX, 150], ['Brackets', [50, 40, 20], 60], ['Lamps', [70, 50, 45], 40]];
    const total = lines.reduce((sum, [, size, qty]) => sum + cbmOf(size) * qty, 0);
    return {
      title: 'How to calculate CBM: formula and examples',
      heading: 'How to calculate CBM',
      description: 'Multiply length × width × height in metres. The CBM formula for cm, mm, inches and feet, with worked examples and a table of common carton sizes.',
      body: `
<p class="lead">CBM means cubic metre: the space inside a box 1 m long, 1 m wide and 1 m high. To get it, <strong>multiply length × width × height, all in metres</strong>, then multiply by the number of cartons.</p>
<p>A carton of ${sizeName(BOX)} is 0.6 × 0.4 × 0.3 = <strong>${short(one)} CBM</strong>. If you have 150 of them, that is ${short(one)} × 150 = <strong>${n(one * 150, 1)} CBM</strong>.</p>

<h2>The formula for each unit</h2>
${table('Multiply length × width × height, then divide', ['You measured in', 'Divide by', 'Example', 'CBM'], [
    ['Centimetres (cm)', '1,000,000', '60 × 40 × 30', short(one)],
    ['Millimetres (mm)', '1,000,000,000', '600 × 400 × 300', short(one)],
    ['Metres (m)', 'nothing', '0.6 × 0.4 × 0.3', short(one)],
    ['Inches (in)', '61,024', '24 × 16 × 12', short((24 * 16 * 12 * 2.54 ** 3) / 1e6)],
    ['Feet (ft)', '35.315', '2 × 1.5 × 1', short((2 * 1.5 * 1 * 30.48 ** 3) / 1e6)],
  ], [2])}

<h2>More than one product</h2>
<p>Work out each product on its own line, then add the lines up. Never average the sizes.</p>
${table('A shipment of three products', ['Product', 'Carton size', 'Cartons', 'CBM each', 'Total CBM'], [
    ...lines.map(([name, size, qty]) => [name, sizeName(size), n(qty), short(cbmOf(size)), n(cbmOf(size) * qty, 2)]),
    ['Total', '', n(lines.reduce((s, l) => s + l[2], 0)), '', `<strong>${n(total, 2)}</strong>`],
  ], [1])}
${tryIt('/', 'Work out your own shipment', 'Free, no sign-up.')}

<h2>CBM of common carton sizes</h2>
${table('One carton, and how many make 1 CBM by volume', ['Carton size', 'CBM each', 'Cartons in 1 CBM'],
    CARTON_SIZES.map((s) => [sizeName(s), short(cbmOf(s)), n(1 / cbmOf(s), 1)]))}

<h2>Mistakes that change the answer</h2>
<ul>
<li><strong>Measuring the inside of the carton.</strong> Carriers measure the outside. On a ${sizeName(BOX)} carton, 1 cm more in each direction adds ${n((cbmOf([61, 41, 31]) / one - 1) * 100)}% to the CBM.</li>
<li><strong>Rounding too early.</strong> A small carton of 0.0045 CBM rounded to 0.005 is 11% too much. Round only the final total.</li>
<li><strong>Forgetting the pallet.</strong> If goods travel on a pallet, measure the whole thing: pallet length × pallet width × height from the floor to the top.</li>
<li><strong>Odd shapes.</strong> Measure the longest point in each direction, as if the item stood in a box. That is how it will be charged.</li>
</ul>

<h2>CBM per piece</h2>
<p>Divide the carton’s CBM by the pieces inside. A ${short(one)} CBM carton holding 12 pieces is ${short(one / 12)} CBM per piece. Use it to share freight cost between products.</p>

<h2>Can you convert CBM to kilograms?</h2>
<p>Not directly: a cubic metre of pillows and a cubic metre of tiles weigh very different amounts. But carriers do turn volume into a <em>billing</em> weight, so that light, bulky goods still pay for the space they take. See ${link('volumetric-weight', 'how volumetric weight works')}.</p>`,
    };
  },

  'how-many-cartons-fit-in-a-container': async () => {
    const counts = CARTON_SIZES.map((size) => [size, Object.fromEntries(CONTAINER_KEYS.map((k) => [k, cartonsIn(k, size)]))]);
    const box = counts.find(([s]) => s === CARTON_SIZES[5])[1];
    const byVolume = Math.floor(CONTAINERS['40hc'].cbm / cbmOf(BOX));
    const byFull = Math.floor(CONTAINERS['40hc'].geometricCbm / cbmOf(BOX));
    const most = payloadKg('40hc');
    const us = payloadKg('40hc', 'US');
    const open = await exampleLink({
      title: `${sizeName(BOX)} cartons in a 40 ft high cube`, size: BOX, quantity: box['40hc'].exact, kg: 12.5, container: '40hc',
    });
    return {
      title: 'How many cartons fit in a 20 ft or 40 ft container?',
      heading: 'How many cartons fit in a container?',
      description: `About ${n(box['20ft'].spare)} cartons of ${sizeName(BOX)} fit in a 20 ft container and ${n(box['40hc'].spare)} in a 40 ft high cube. Table for common carton sizes, with weight limits.`,
      body: `
<p class="lead">For a common ${sizeName(BOX)} carton, plan on about <strong>${n(box['20ft'].spare)} in a 20 ft container</strong>, <strong>${n(box['40ft'].spare)} in a 40 ft</strong> and <strong>${n(box['40hc'].spare)} in a 40 ft high cube</strong>, if weight allows.</p>

<h2>Cartons per container by size</h2>
${table('Cartons that fit by space. The lower figure leaves 1 cm for bulging; the higher one needs every carton exact.',
    ['Carton size', ...CONTAINER_KEYS.map((k) => CONTAINER_NAMES[k])],
    counts.map(([size, c]) => [sizeName(size), ...CONTAINER_KEYS.map((k) => between(c[k]))]))}
<p>These are not volume sums. The calculator placed the cartons one by one, upright, in the inside space of each container.</p>
<figure><img src="/guides/cartons-in-a-40ft-high-cube.webp" width="1200" height="675" alt="3D drawing of a 40 ft high cube container filled with ${n(box['40hc'].exact)} cartons of ${sizeName(BOX)}" loading="lazy"><figcaption>${n(box['40hc'].exact)} cartons of ${sizeName(BOX)} in a 40 ft high cube, drawn by the calculator.</figcaption></figure>
${tryIt(open, 'Open this example in 3D', 'Turn it, and step through the loading order.')}

<h2>Why dividing the volume gives the wrong number</h2>
<p>A 40 ft high cube has about ${n(CONTAINERS['40hc'].geometricCbm, 1)} CBM inside. Divide that by ${short(cbmOf(BOX))} and you get ${n(byFull)} cartons. Only ${n(box['40hc'].exact)} really fit, because cartons leave gaps at the walls, the doors and the roof that are too small for another one.</p>
<p>Forwarders allow for this by counting a high cube as about ${CONTAINERS['40hc'].cbm} CBM of usable space. That still gives ${n(byVolume)} here, ${n(byVolume - box['40hc'].exact)} too many. The only safe answer for your size is to place the cartons.</p>

<h2>Check the weight too</h2>
<p>Heavy goods reach the weight limit long before the container looks full. A 40 ft high cube usually carries up to about ${n(most)} kg. This is the heaviest carton you can have and still fill the space:</p>
${table('Heaviest carton before weight, not space, is the limit in a 40 ft high cube', ['Carton size', 'Cartons', 'Heaviest carton'],
    counts.map(([size, c]) => [sizeName(size), n(c['40hc'].spare), `${n(most / c['40hc'].spare, 1)} kg`]))}
<p>Roads can be stricter than the container. In the United States, for example, the usual limit for a truck and its load leaves room for only about ${about(us)} kg of cargo in a 40 ft high cube. Ask your forwarder about the country you ship to.</p>

<h2>How to fit more in</h2>
<ul>
<li><strong>Turn some rows.</strong> Mixing cartons lengthways and sideways often closes the last gap along the wall.</li>
<li><strong>Change the height first.</strong> The inside is ${n(CONTAINERS['40ft'].internalCm.h / 100, 2)} m high, or ${n(CONTAINERS['40hc'].internalCm.h / 100, 2)} m in a high cube. A carton ${n(29.9, 1)} cm high makes 9 layers in a high cube; one 30 cm high makes only 8.</li>
<li><strong>Keep heavy cartons at the bottom</strong>, and spread the weight evenly along the floor.</li>
<li><strong>Load loose instead of on pallets</strong> if unloading by hand is acceptable. ${link('how-many-pallets-fit-in-a-container', 'Pallets take up a good share of the space')}.</li>
</ul>
${tryIt('/', 'Check your own carton size', 'Mix several products, and see how many more would fit.')}`,
    };
  },

  'how-many-pallets-fit-in-a-container': async () => {
    const rows = [['euro', 'Euro'], ['standard', 'Standard'], ['asia', 'Asia'], ['us', 'US']].map(([key, name]) => ({
      key, name, label: PALLETS[key].label.split(', ')[1], counts: CONTAINER_KEYS.map((k) => palletsIn(k, key)),
    }));
    const [euro, standard] = rows;
    const loose = cartonsIn('40hc', BOX);
    const perPallet = 4 * 5; // 60 × 40 on 120 × 80 makes 4 a layer; 5 layers of 30 cm is 150 cm plus the pallet
    const onPallets = euro.counts[2].spare * perPallet;
    const open = await exampleLink({
      title: 'Cartons on Euro pallets in a 40 ft', size: BOX, quantity: euro.counts[1].spare * perPallet, kg: 12.5, container: '40ft', pallet: 'euro',
    });
    return {
      title: 'How many pallets fit in a 20 ft or 40 ft container?',
      heading: 'How many pallets fit in a container?',
      description: `A 20 ft container takes ${between(euro.counts[0])} Euro pallets or ${between(standard.counts[0])} standard 120 × 100 cm pallets on the floor. A 40 ft takes ${between(euro.counts[1])} or ${between(standard.counts[1])}.`,
      body: `
<p class="lead">On the floor, in one layer, a <strong>20 ft container takes ${between(euro.counts[0])} Euro pallets</strong> (120 × 80 cm) or ${between(standard.counts[0])} standard pallets (120 × 100 cm). A <strong>40 ft takes ${between(euro.counts[1])} Euro pallets</strong> or ${between(standard.counts[1])} standard ones.</p>

<h2>Pallets per container</h2>
${table('One layer on the floor. The lower figure leaves 2 cm between pallets; the higher one has almost no gap.',
    ['Pallet', 'Size', ...CONTAINER_KEYS.map((k) => CONTAINER_NAMES[k])],
    rows.map((r) => [r.name, r.label, ...r.counts.map(between)]), [1])}
<p>Plan with the lower figure. Cartons often stick out a little over the edge of a pallet, and loaders need a few centimetres to set it down. A high cube is taller, not longer, so it takes the same number on the floor.</p>
<p>These counts need some pallets turned, so that they interlock. Loaded in plain straight rows, a 20 ft takes fewer.</p>
${tryIt(open, 'See Euro pallets in a 40 ft, in 3D')}

<h2>Can you stack them?</h2>
<p>Only if the goods can carry it and the height allows. The inside of a 20 ft or 40 ft container is ${n(CONTAINERS['40ft'].internalCm.h)} cm high, but the door opening is only ${n(CONTAINERS['40ft'].doorCm.h)} cm. A high cube has ${n(CONTAINERS['40hc'].internalCm.h)} cm inside and ${n(CONTAINERS['40hc'].doorCm.h)} cm at the door. Two layers means each loaded pallet, wood included, must stay under about ${n(CONTAINERS['40ft'].internalCm.h / 2 - 5)} cm, or ${n(CONTAINERS['40hc'].internalCm.h / 2 - 5)} cm in a high cube, to leave room for lifting.</p>

<h2>What pallets cost you in space</h2>
<p>A 40 ft high cube holds about ${n(loose.spare)} loose cartons of ${sizeName(BOX)}. On Euro pallets with five layers each, the same container holds ${n(euro.counts[2].spare)} pallets × ${perPallet} cartons = ${n(onPallets)}. That is ${n((1 - onPallets / loose.spare) * 100)}% fewer.</p>
<p>Pallets still make sense when goods are unloaded by forklift, stored on racking, or easily damaged. Compare the extra freight with the hours of hand loading at both ends.</p>

<h2>Wood rules</h2>
<p>Many countries accept wooden pallets only if they are heat-treated and stamped under the ISPM 15 standard. Check this before loading: unstamped wood can be refused at the port.</p>
${tryIt('/', 'Plan your own pallets', 'Choose the pallet, its height limit and its weight limit.')}`,
    };
  },

  'container-sizes': async () => {
    const keys = [...CONTAINER_KEYS, '45hc'];
    const names = { ...CONTAINER_NAMES, '45hc': '45 ft high cube' };
    const m = (cm) => n(cm / 100, 2);
    const of = (pick) => keys.map((k) => pick(CONTAINERS[k], k));
    return {
      title: 'Container sizes: 20 ft, 40 ft and high cube in metres',
      heading: 'Shipping container sizes',
      description: 'Inside length, width and height, door opening, CBM and weight limit for 20 ft, 40 ft, 40 ft high cube and 45 ft shipping containers.',
      body: `
<p class="lead">A <strong>20 ft container</strong> has about ${n(CONTAINERS['20ft'].geometricCbm)} CBM inside, a <strong>40 ft</strong> about ${n(CONTAINERS['40ft'].geometricCbm)} and a <strong>40 ft high cube</strong> about ${n(CONTAINERS['40hc'].geometricCbm)}. In practice you can fill roughly ${CONTAINERS['20ft'].cbm}, ${CONTAINERS['40ft'].cbm} and ${CONTAINERS['40hc'].cbm}.</p>

<h2>Dimensions, volume and weight</h2>
${table('Typical dry containers', ['', ...keys.map((k) => names[k])], [
    ['Inside length', ...of((c) => `${m(c.internalCm.l)} m`)],
    ['Inside width', ...of((c) => `${m(c.internalCm.w)} m`)],
    ['Inside height', ...of((c) => `${m(c.internalCm.h)} m`)],
    ['Door width', ...of((c) => `${m(c.doorCm.w)} m`)],
    ['Door height', ...of((c) => `${m(c.doorCm.h)} m`)],
    ['Volume inside', ...of((c) => `${n(c.geometricCbm, 1)} CBM`)],
    ['Usable in practice', ...of((c) => `${c.cbm} CBM`)],
    ['Most cargo', ...of((c) => `${n(c.maxPayloadKg)} kg`)],
    ['Empty container', ...of((c) => `${n(c.tareKg)} kg`)],
  ])}
<p>Sizes differ by a few centimetres, and weights by a few hundred kilograms, between makers. The exact figures for a container are painted on its door. Use those if your load is tight.</p>

<h2>Which number should you use?</h2>
<ul>
<li><strong>For one large item, use the door.</strong> It is ${n(CONTAINERS['40ft'].internalCm.h - CONTAINERS['40ft'].doorCm.h)} cm lower than the inside. Something ${m(CONTAINERS['40ft'].doorCm.h + 5)} m high fits inside a standard container but cannot get in.</li>
<li><strong>For many cartons, use the usable CBM</strong> for a first estimate, then ${link('how-many-cartons-fit-in-a-container', 'check that the cartons really fit')}.</li>
<li><strong>For heavy goods, use the weight.</strong> A 20 ft carries about as much weight as a 40 ft, so dense goods such as tiles, metal or liquids usually go in a 20 ft.</li>
</ul>

<h2>20 ft, 40 ft or high cube?</h2>
<p>A 40 ft holds about twice the volume of a 20 ft, but carries no more weight. A high cube is 30 cm taller than a standard 40 ft, which gives about ${CONTAINERS['40hc'].cbm - CONTAINERS['40ft'].cbm} more usable CBM. It helps most when that extra height makes room for one more layer of cartons.</p>

<h2>Road limits can be lower</h2>
<p>The container’s own limit is not always the legal one on the road. As an example, the general weight limit for trucks in the United States brings the cargo in a 40 ft high cube down from about ${n(payloadKg('40hc'))} kg to about ${about(payloadKg('40hc', 'US'))} kg. The calculator applies the limits of the country you choose.</p>
${tryIt('/', 'See how full your container would be')}`,
    };
  },

  'lcl-or-fcl': async () => {
    const lcl = { rate: 70, fixed: 250 };
    const fcl = 1650;
    const even = (fcl - lcl.fixed) / lcl.rate;
    return {
      title: 'LCL or FCL: when is a full container cheaper?',
      heading: 'LCL or FCL: which is cheaper?',
      description: 'How to find the CBM at which a full 20 ft container costs less than a shared one, with the formula, a worked example and the costs people forget.',
      body: `
<p class="lead">Small shipments are cheaper in a shared container (LCL), and large ones in your own (FCL). To find the point where they cost the same, <strong>subtract the fixed LCL charges from the full price of a 20 ft container, then divide by the LCL rate per CBM</strong>.</p>

<h2>What the letters mean</h2>
<ul>
<li><strong>LCL, less than container load.</strong> Your cartons share a container with other people’s. You pay for the space you use, usually per “W/M”: per cubic metre or per 1,000 kg, whichever is more.</li>
<li><strong>FCL, full container load.</strong> You pay one price for a whole container, full or not.</li>
</ul>

<h2>A worked example</h2>
<p>These prices are made up, to show the method. Put in your own quotes. Say LCL costs ${lcl.rate} per CBM plus ${lcl.fixed} in fixed charges, and a 20 ft container costs ${n(fcl)} for the same journey.</p>
<p class="sum">(${n(fcl)} − ${lcl.fixed}) ÷ ${lcl.rate} = <strong>${n(even)} CBM</strong></p>
${table('Cost at these example prices', ['Your shipment', 'LCL', '20 ft FCL', 'Cheaper'],
    [5, 10, 15, 20, 25].map((v) => {
      const cost = lcl.fixed + v * lcl.rate;
      return [`${v} CBM`, n(cost), n(fcl), cost === fcl ? 'The same' : cost < fcl ? 'LCL' : 'FCL'];
    }), [3])}
<p>There is no single number for everyone. Routes, seasons and forwarders differ, and a 20 ft only holds about ${CONTAINERS['20ft'].cbm} CBM. Ask for both prices whenever your shipment is above roughly 10 CBM.</p>
${tryIt('/', 'Compare your own quotes', 'Open a shipment and press “Compare shipping costs”.')}

<h2>Costs people forget</h2>
<ul>
<li><strong>Charges at the other end.</strong> LCL often has handling and release fees at the destination that are not in the first quote. Ask for a price to the same place for both.</li>
<li><strong>Returning the container.</strong> With FCL you have a set number of free days to unload and give it back. After that you pay by the day.</li>
<li><strong>The minimum.</strong> LCL usually bills at least 1 W/M, so a 0.3 CBM shipment pays for 1. Below about 1 CBM, get a courier price as well.</li>
<li><strong>Pallets.</strong> Shared cargo is often put on pallets, and the pallet counts in the CBM.</li>
</ul>

<h2>When to choose FCL even if it costs more</h2>
<ul>
<li>The goods are fragile or valuable. A full container is usually opened only at the two ends, while shared cargo is handled more often.</li>
<li>You have a deadline. Shared containers wait to be filled, then to be unpacked.</li>
<li>The goods smell, leak or need to stay apart from others.</li>
</ul>
<p>Not sure of your CBM yet? Start with ${link('how-to-calculate-cbm', 'how to calculate CBM')}.</p>`,
    };
  },

  'volumetric-weight': async () => {
    const kg = 12.5;
    const b = billedFor(BOX, 25, kg);
    const says = (f) => (f.basis === 'volumetric' ? 'Volume' : 'Weight');
    return {
      title: 'Volumetric weight for air freight and courier',
      heading: 'Volumetric weight, explained',
      description: 'Length × width × height in cm, divided by 6,000 for air freight or 5,000 for most couriers. How carriers decide what to bill, with a worked example.',
      body: `
<p class="lead">Planes and vans often run out of space before they reach their weight limit. So carriers work out a <strong>volumetric weight</strong> from the size of your cartons, compare it with the real weight, and <strong>bill whichever is higher</strong>.</p>

<h2>The formula</h2>
${table('Length × width × height in cm, divided by', ['Sent by', 'Divide by', 'The same as'], [
    ['Air freight (the usual IATA figure)', n(b.air.volumetricDivisor), `${n(b.air.volumetricKgPerM3)} kg for each CBM`],
    ['Courier (DHL, FedEx and UPS international)', n(b.courier.volumetricDivisor), `${n(b.courier.volumetricKgPerM3)} kg for each CBM`],
    ['Shared sea container (LCL)', n(b.lcl.volumetricDivisor), '1,000 kg for each CBM'],
  ])}
<p>The number can differ by service and by contract. If you have an account with a carrier, use the figure in your own agreement.</p>

<h2>A worked example</h2>
<p>You send 25 cartons of ${sizeName(BOX)}, each weighing ${kg} kg. The real weight is ${n(b.grossWeight, 1)} kg and the volume is ${n(b.cbm, 1)} CBM.</p>
${table('The same cartons, three bills', ['Sent by', 'Volumetric weight', 'Real weight', 'You are billed for', 'Decided by'], [
    ['Air freight', `${n(b.air.volumetricKg)} kg`, `${n(b.grossWeight, 1)} kg`, `<strong>${short(b.air.chargeableBilled, 1)} kg</strong>`, says(b.air)],
    ['Courier', `${n(b.courier.volumetricKg)} kg`, `${n(b.grossWeight, 1)} kg`, `<strong>${short(b.courier.chargeableBilled, 1)} kg</strong>`, says(b.courier)],
    ['LCL by sea', `${n(b.cbm, 1)} CBM`, `${short(b.grossWeight / 1000, 4)} t`, `<strong>${short(b.lcl.revenueTonsBilled, 2)} W/M</strong>`, says(b.lcl)],
  ], [4])}
<p>By air you pay for the real weight. By courier the same cartons count as ${n(b.courier.chargeableBilled)} kg, because couriers give you less space per kilogram.</p>
${tryIt('/', 'Check what your shipment would be billed for')}

<h2>How to tell which one applies</h2>
<p>Divide the real weight by the CBM. These cartons are ${n(b.grossWeight / b.cbm)} kg per CBM. Above ${n(b.air.volumetricKgPerM3)}, air freight bills the real weight. Below it, the volume. For most couriers the turning point is ${n(b.courier.volumetricKgPerM3)}, and for shared sea freight it is 1,000.</p>

<h2>How to pay less</h2>
<ul>
<li><strong>Use a smaller carton.</strong> If you are billed by volume, every empty centimetre costs money. Taking 5 cm off the height of these cartons would cut the volumetric weight by ${n((5 / 30) * 100)}%.</li>
<li><strong>Mix heavy and light goods</strong> in one consignment. Air freight is normally compared on the total, so heavy items can use up the space the light ones pay for.</li>
<li><strong>Flatten bulges.</strong> Carriers measure the widest point, so an overfilled carton is billed as a larger one.</li>
<li><strong>Keep your own measurements.</strong> If the bill looks high, ask what size was recorded and compare.</li>
</ul>
<p>For the volume itself, see ${link('how-to-calculate-cbm', 'how to calculate CBM')}.</p>`,
    };
  },
};
