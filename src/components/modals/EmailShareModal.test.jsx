/**
 * Render smoke tests for the email panel.
 *
 * Deliberately server-rendered rather than mounted in a DOM, matching the rest of the
 * component tests here: `react-dom/server` ships with the app already, so this catches
 * the failure mode that matters — a crash while rendering, or a field that comes up
 * empty — without pulling in jsdom and @testing-library, which the plan schedules for
 * a later phase.
 *
 * What that cannot check is interaction, and in this panel the interaction is most of
 * the behaviour: clicking Prepare, the two-tap share, the truncation notice, the
 * fallback when `navigator.share` refuses. Those are covered as pure functions in
 * `utils/share.test.js` and end-to-end by hand.
 *
 * What it does check is the part with no unit-test seam at all: that the derived state
 * introduced when the synchronising effects were removed actually produces the right
 * first render. `subject`, `body`, the prefilled recipient, the delivery-method list
 * and the primary button label are all computed during render from props — so if any
 * of that derivation is wrong, it is wrong here, on the first paint, before the user
 * has touched anything.
 *
 * The environment is Node, which is also the honest case to assert: there is no
 * `navigator.share`, so the share tier is withdrawn and the panel must fall back to
 * the `.eml` route on its own.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import EmailShareModal from './EmailShareModal';

const item = (i, priced = true) => ({
  id: `i${i}`,
  name: `Widget ${i}`,
  unit: 'cm',
  length: 50,
  width: 40,
  height: 30,
  packSize: 10,
  quantity: 3,
  totalPcs: 30,
  netWeightPerUnit: 0.5,
  grossWeightPerShipper: 6,
  cbmPerShipper: 0.06,
  ...(priced ? { unitPrice: 4.25 } : {}),
});

const totals = { cbm: 0.18, grossWeight: 18, netWeight: 15, shippers: 3, totalPcs: 30 };

const company = {
  name: 'Acme Exports Pvt Ltd',
  email: 'export@acme.test',
  defaultCurrency: 'USD',
  parties: [
    {
      id: 'p1',
      label: 'Buyer GmbH',
      name: 'Buyer GmbH',
      address: 'Hafenstr 4\nHamburg',
      email: 'einkauf@buyer.example',
    },
  ],
};

const render = ({ priced = true, meta = {}, ...props } = {}) =>
  renderToStaticMarkup(
    <EmailShareModal
      isOpen
      onClose={() => {}}
      hasPrices={priced}
      exportArgs={{
        shipment: [item(1, priced), item(2, priced)],
        totals,
        company,
        meta: {
          poNumber: 'PO-2026-014',
          containerType: '40hc',
          freightMode: 'ocean_fcl',
          consigneeId: 'p1',
          ...meta,
        },
      }}
      initialDocuments={{ packingList: true, shipmentSummary: false, commercialInvoice: false }}
      initialCombined={false}
      {...props}
    />
  );

describe('EmailShareModal renders', () => {
  it('nothing at all when closed', () => {
    /* Not a formality: the form is mounted only while the panel is open, and that
       mounting *is* the reset — an abandoned draft must not survive to the next open.
       If this ever returns markup, the state has outlived the panel. */
    expect(render({ isOpen: false })).toBe('');
  });

  it('the panel chrome and its no-upload promise', () => {
    const html = render();
    expect(html).toContain('Email documents');
    expect(html).toContain('nothing is uploaded');
    expect(html).toContain('Nothing leaves this browser on its own.');
  });

  it('prefills the recipient from the consignee on the shipment', () => {
    const html = render();
    expect(html).toContain('value="einkauf@buyer.example"');
  });

  it('leaves the recipient empty when there is no consignee to read', () => {
    const html = render({ meta: { consigneeId: '' } });
    expect(html).toContain('placeholder="buyer@example.com"');
    expect(html).not.toContain('einkauf@buyer.example');
  });

  it('pulls an address out of a contact field that also holds a phone number', () => {
    /* A party's contact details are one free-text field in the profile form, so
       "Ms Lang +49 40 1234 · orders@buyer.example" is what is actually stored. */
    const html = renderToStaticMarkup(
      <EmailShareModal
        isOpen
        onClose={() => {}}
        hasPrices
        exportArgs={{
          shipment: [item(1)],
          totals,
          company: {
            ...company,
            parties: [
              {
                id: 'p1',
                label: 'Buyer GmbH',
                name: 'Buyer GmbH',
                contact: 'Ms Lang +49 40 1234 · orders@buyer.example',
              },
            ],
          },
          meta: { poNumber: 'PO-1', consigneeId: 'p1' },
        }}
        initialDocuments={{ packingList: true }}
      />
    );
    expect(html).toContain('value="orders@buyer.example"');
  });

  it('derives a subject from the selected document and the reference', () => {
    const html = render();
    expect(html).toMatch(/value="Packing List[^"]*PO-2026-014/);
  });

  it('calls the subject "Shipment documents" once more than one is selected', () => {
    const html = render({
      initialDocuments: { packingList: true, shipmentSummary: true, commercialInvoice: false },
    });
    expect(html).toContain('Shipment documents');
    // And offers the combine option, which only makes sense for two or more.
    expect(html).toContain('Attach as one PDF');
  });

  it('derives a body carrying the figures the documents were built from', () => {
    const html = render();
    // The summary must agree with the attachment, so both come from one context.
    expect(html).toContain('Total CBM: 0.18');
    expect(html).toContain('Gross Weight (kg): 18');
    expect(html).toContain('Shippers / Cartons: 3');
    expect(html).toContain('PO-2026-014');
    // Addressed to the consignee by name, and signed with the company profile.
    expect(html).toContain('Dear Buyer GmbH');
    expect(html).toContain('Acme Exports Pvt Ltd');
  });

  it('offers all three documents, and blocks the invoice when nothing is priced', () => {
    const html = render({ priced: false });
    expect(html).toContain('Packing List');
    expect(html).toContain('Commercial Invoice');
    expect(html).toContain('disabled=""');
    expect(html).toContain('No unit prices on the shipment items');
  });

  it('does not block the invoice when the lines are priced', () => {
    const html = render({ priced: true });
    expect(html).not.toContain('No unit prices on the shipment items');
  });

  it('says the message will be text-only when no document is selected', () => {
    const html = render({
      initialDocuments: { packingList: false, shipmentSummary: false, commercialInvoice: false },
    });
    expect(html).toContain('Nothing selected');
  });

  it('withdraws the share tier where the platform has no file sharing', () => {
    /* Node has no `navigator.share`, which is the same shape as desktop Chrome — the
       majority case. The panel must not offer a button whose action cannot run. */
    const html = render();
    expect(html).toContain('Open in mail app');
    expect(html).toContain('Draft + download');
    expect(html).not.toContain('Share sheet');
  });

  it('marks the fallback route as the best one available here', () => {
    const html = render();
    expect(html).toContain('Best here');
    // And the primary action names what will actually happen, not a generic "Send".
    expect(html).toContain('Download mail draft');
  });

  it('points at the clipboard for the webmail clients no tier can reach', () => {
    const html = render();
    expect(html).toContain('Copy summary');
    expect(html).toContain('Gmail web');
  });

  it('survives an empty shipment rather than throwing on a missing total', () => {
    const html = renderToStaticMarkup(
      <EmailShareModal
        isOpen
        onClose={() => {}}
        hasPrices={false}
        exportArgs={{ shipment: [], totals: null, company: null, meta: {} }}
        initialDocuments={{ packingList: true }}
      />
    );
    expect(html).toContain('Email documents');
  });

  it('survives no company profile, no consignee and no reference', () => {
    const html = renderToStaticMarkup(
      <EmailShareModal
        isOpen
        onClose={() => {}}
        hasPrices
        exportArgs={{ shipment: [item(1)], totals, company: null, meta: {} }}
        initialDocuments={{ packingList: true }}
      />
    );
    expect(html).toContain('Email documents');
    expect(html).toContain('placeholder="buyer@example.com"');
  });
});
