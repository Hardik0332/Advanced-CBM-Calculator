import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { GUIDES, guidePath } from '../src/utils/guideList';
import { readShareHash } from '../src/utils/shareLink';
import { CONTAINERS, resolveContainer } from '../src/utils/calculations';
import { buildLoadPlan } from '../src/utils/loadPlan';
import { CONTENT } from './content';
import { cartonsIn, cbmOf, palletsIn, payloadKg } from './numbers';
import { SITE, renderAll } from './render';

let files;
beforeAll(async () => {
  files = await renderAll({ fontUrl: '/font.woff2' });
}, 60000);
const guide = (slug) => files[`guides/${slug}/index.html`];
const text = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('every page', () => {
  it('has a guide behind each name in the list, and no others', () => {
    expect(Object.keys(CONTENT).sort()).toEqual(GUIDES.map((g) => g.slug).sort());
  });

  it('reads well in a search result', () => {
    const titles = new Set();
    for (const [name, html] of Object.entries(files)) {
      if (!name.endsWith('.html')) continue;
      const title = /<title>(.*?)<\/title>/.exec(html)[1];
      const description = /name="description" content="(.*?)"/.exec(html)[1];
      expect(title.length, title).toBeLessThanOrEqual(60);
      expect(description.length, description).toBeGreaterThan(80);
      expect(description.length, description).toBeLessThanOrEqual(170);
      expect(html.match(/<h1>/g), name).toHaveLength(1);
      titles.add(title);
    }
    expect(titles.size).toBe(GUIDES.length + 1);
  });

  it('names its own address, which the sitemap lists', () => {
    for (const { slug } of GUIDES) {
      expect(guide(slug)).toContain(`<link rel="canonical" href="${SITE}${guidePath(slug)}">`);
      expect(files['sitemap.xml']).toContain(`<loc>${SITE}${guidePath(slug)}</loc>`);
    }
    expect(files['robots.txt']).toContain(`Sitemap: ${SITE}/sitemap.xml`);
  });

  it('has no gaps where a number should be', () => {
    for (const [name, html] of Object.entries(files)) {
      expect(text(html), name).not.toMatch(/undefined|NaN|Infinity|\[object|\bnull\b/);
    }
  });

  it('links only to pages and pictures that exist', () => {
    for (const [name, html] of Object.entries(files)) {
      if (!name.endsWith('.html')) continue;
      for (const [, to] of html.matchAll(/(?:href|src)="(\/[^"#]*)/g)) {
        const known =
          to === '/' || to === '/font.woff2' || files[`${to.slice(1)}index.html`] || existsSync(`public${to}`);
        expect(Boolean(known), `${name} → ${to}`).toBe(true);
      }
    }
  });

  it('carries valid data for search engines', () => {
    for (const { slug } of GUIDES) {
      const data = JSON.parse(/ld\+json">(.*?)<\/script>/.exec(guide(slug))[1]);
      expect(data.itemListElement.at(-1).item).toBe(`${SITE}${guidePath(slug)}`);
    }
  });
});

describe('the figures', () => {
  it('never claim more cartons than the space or the calculator allows', () => {
    const size = [60, 40, 30];
    for (const key of ['20ft', '40ft', '40hc']) {
      const { exact, spare } = cartonsIn(key, size);
      expect(spare).toBeLessThanOrEqual(exact);
      expect(exact * cbmOf(size)).toBeLessThan(CONTAINERS[key].geometricCbm);
      expect(text(guide('how-many-cartons-fit-in-a-container'))).toContain(exact.toLocaleString('en-US'));
    }
  });

  it('agree with the usual count of Euro pallets', () => {
    expect(palletsIn('20ft', 'euro')).toEqual({ exact: 11, spare: 11 });
    expect(palletsIn('40ft', 'euro').spare).toBeLessThanOrEqual(24);
    expect(palletsIn('40ft', 'euro').exact).toBeGreaterThanOrEqual(24);
  });

  it('show a lower limit for a country whose roads are stricter', () => {
    expect(payloadKg('40hc', 'US')).toBeLessThan(payloadKg('40hc'));
  });

  it('work the break-even example out correctly', () => {
    const page = text(guide('lcl-or-fcl'));
    expect(page).toContain('= 20 CBM');
    expect(page).toMatch(/20 CBM 1,650 1,650 The same/);
  });

  it('are the sums the CBM guide says they are', () => {
    const page = text(guide('how-to-calculate-cbm'));
    expect(page).toContain('0.6 × 0.4 × 0.3 = 0.072 CBM');
    // The divisors printed for inches and feet, checked against the metric size.
    expect((24 * 16 * 12) / 61024).toBeCloseTo((24 * 16 * 12 * 2.54 ** 3) / 1e6, 4);
    expect((2 * 1.5 * 1) / 35.315).toBeCloseTo((2 * 1.5 * 1 * 30.48 ** 3) / 1e6, 4);
  });
});

describe('the 3D examples', () => {
  it('open, and fit in the one container the text promises', async () => {
    let checked = 0;
    for (const { slug } of GUIDES) {
      for (const [, hash] of guide(slug).matchAll(/href="\/(#s=[^"]+)"/g)) {
        const { ok, shared } = await readShareHash(hash);
        expect(ok, slug).toBe(true);
        const { containerType, loading } = shared.meta;
        const plan = buildLoadPlan({
          items: shared.items, container: resolveContainer(containerType), payloadKg: payloadKg(containerType), loading,
        });
        expect(plan.leftOut, slug).toEqual([]);
        expect(plan.containers, slug).toHaveLength(1);
        checked++;
      }
    }
    expect(checked).toBe(2);
  });
});

describe('the front page', () => {
  it('points search engines at itself', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/" />`);
    expect(JSON.parse(/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1])['@type']).toBe('WebApplication');
  });
});
