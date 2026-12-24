import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import App from './App';

/* Imports a module the PWA plugin only provides to a browser build. */
vi.mock('./components/ui/AppUpdate', () => ({ default: () => null }));

/**
 * App render smoke tests.
 *
 * The export overhaul added four components and rewired ActiveShipment, and none of
 * that is reachable from the util tests. Server rendering catches the class of
 * failure that actually happens when wiring components together: an undefined prop
 * destructured, a missing import, a `.map` over something that is not an array — the
 * three breaks that got through to `npm run build` during this change.
 *
 * `react-dom/server` rather than jsdom + @testing-library on purpose. It is already
 * a dependency, it needs no new devDeps, and it answers "does this render at all",
 * which is the question here. Interaction testing needs jsdom, which the plan
 * schedules alongside `Modal.test.jsx`.
 */
beforeAll(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  const mm = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  globalThis.matchMedia = mm;
  globalThis.window = globalThis;
  globalThis.window.matchMedia = mm;
  if (!globalThis.document) {
    globalThis.document = {
      documentElement: { classList: { toggle() {}, add() {}, remove() {} } },
      body: { classList: { toggle() {} } },
    };
  }
});

describe('App renders', () => {
  // These look for the full app; what Basic shows has its own test below.
  beforeEach(() => localStorage.setItem('cbm-app-mode', 'advanced'));

  it('renders the dashboard without throwing', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('CBM Calculator');
    expect(html).toContain('Active Shipment');
  });

  it('has a main landmark, and says which unit and pack mode are selected', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('<main');
    expect(html).toMatch(/id="unit-cm"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/id="unit-mm"[^>]*aria-pressed="false"/);
    expect(html).toMatch(/id="pack-mode-single"[^>]*aria-pressed="true"/);
  });

  it('renders the company-profile entry point in the header', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('company-profile-btn');
  });

  it('renders with a corrupt localStorage payload', () => {
    localStorage.setItem('cbm-shipment', '{"not":"an array"}');
    localStorage.setItem('cbm-products', 'not json at all');
    localStorage.setItem('cbm-company', '{"parties":"nope"}');
    localStorage.setItem('cbm-shipment-meta', '{"customContainer":{"cbm":"lots"}}');
    expect(() => renderToStaticMarkup(<App />)).not.toThrow();
  });

  it('renders a shipment with items, showing the export button and rules panel', () => {
    localStorage.setItem(
      'cbm-shipment',
      JSON.stringify({
        v: 1,
        data: [
          {
            id: 'i1',
            name: 'Steel Bracket',
            unit: 'cm',
            length: 50,
            width: 40,
            height: 30,
            packSize: 10,
            quantity: 12,
            totalPcs: 118,
            netWeightPerUnit: 0.5,
            grossWeightPerShipper: 6,
            cbmPerShipper: 0.06,
            hsCode: '7326.90',
          },
        ],
      })
    );
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('Steel Bracket');
    expect(html).toContain('export-btn');
    // The freight workings toggle and the trade-details panel both mount.
    expect(html).toContain('freight-workings-toggle');
    expect(html).toContain('shipment-details-toggle');
    // And the per-item trade-field toggle, with its "has data" dot.
    expect(html).toContain('trade-item-0');
  });
});

describe('Basic', () => {
  beforeEach(() => localStorage.clear());

  const withGoods = () => localStorage.setItem('cbm-shipment', JSON.stringify({ v: 1, data: [{
    id: 'i1', name: 'Bracket', unit: 'cm', length: 50, width: 40, height: 30, packSize: 10, quantity: 12, totalPcs: 118, cbmPerShipper: 0.06, grossWeightPerShipper: 6,
  }] }));

  it('is where a new visitor starts, with the toggle and only the simple entry form', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toMatch(/id="mode-basic"[^>]*aria-pressed="true"/);
    expect(html).toContain('carton-count');
    for (const gone of ['pack-mode-single', 'net-weight', 'total-pcs', 'company-profile-btn', 'backup-btn', 'mode-intro'])
      expect(html, gone).not.toContain(gone);
  });

  it('tells someone with saved goods where the rest went, until they choose', () => {
    withGoods();
    expect(renderToStaticMarkup(<App />)).toContain('mode-intro');
    localStorage.setItem('cbm-app-mode', 'basic');
    expect(renderToStaticMarkup(<App />)).not.toContain('mode-intro');
  });
});
