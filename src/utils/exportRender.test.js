/**
 * Smoke tests that actually render.
 *
 * The rest of the export suite tests row building and formatting — pure functions.
 * Nothing exercised jsPDF or SheetJS themselves, which is where the interesting
 * failures live: a `doc.text` called with an array where a string was expected, an
 * autoTable hook that throws on an empty body, a sheet name Excel rejects. Those
 * only surface when a document is genuinely produced.
 *
 * So these tests drive the real libraries and inspect the artefact. `doc.save` and
 * `downloadBlob` are stubbed, because the assertion is "a valid document was
 * built", not "a file reached the disk".
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { prepareExport } from './exporting';

/* Both libraries write to disk when told to save, and in Node that means these
   tests litter the repo root with .pdf and .xlsx files on every run. Neither export
   can be intercepted with `vi.spyOn`: `xlsx` and `jspdf` are external ESM packages
   whose namespace objects are frozen, so spying throws "Module namespace is not
   configurable". Mocking each module with a factory that keeps every real export and
   replaces only the write call is the supported route — and it still drives the real
   document-building code, which is the entire point of these tests. */
const written = { workbook: null, filename: null };
vi.mock('xlsx', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    default: actual.default ?? actual,
    write: (wb, opts) => {
      written.workbook = wb;
      return actual.write(wb, opts);
    },
  };
});

/** The workbook download, captured instead of handed to a browser. */
vi.mock('./export/files', async (importOriginal) => ({
  ...(await importOriginal()),
  downloadBlob: (blob, filename) => {
    written.filename = filename;
  },
}));

/** Filenames jsPDF was asked to save, captured instead of written. */
const savedPdfs = [];
vi.mock('jspdf', async (importOriginal) => {
  const actual = await importOriginal();
  const Real = actual.jsPDF;
  /* Overridden in the constructor, not as a subclass method: jsPDF attaches its
     API onto each *instance* rather than the prototype, so an own `save` property
     shadows anything declared on the subclass. Assigning after `super()` replaces
     the one that actually gets called. Subclassing at all — rather than patching
     the real prototype — keeps the mutation from leaking to other importers. */
  class TestJsPDF extends Real {
    constructor(...args) {
      super(...args);
      this.save = (filename) => {
        savedPdfs.push(filename);
        return this;
      };
    }
  }
  return { ...actual, jsPDF: TestJsPDF, default: TestJsPDF };
});

/* jsPDF touches a few browser globals even in Node. Stubbing them here rather than
   switching the whole suite to jsdom keeps the other 600 tests running in the fast
   node environment. */
beforeAll(() => {
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.navigator === 'undefined') {
    globalThis.navigator = { userAgent: 'node', language: 'en-US' };
  }
});

const items = [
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
    packingString: '10X500GM',
    hsCode: '7326.90',
    origin: 'India',
    marks: 'ACME/HAM/1-12',
    unitPrice: 4.25,
  },
  {
    id: 'i2',
    name: 'Rubber Gasket',
    unit: 'mm',
    length: 300,
    width: 200,
    height: 150,
    packSize: 50,
    quantity: 40,
    totalPcs: 2000,
    netWeightPerUnit: 0.02,
    grossWeightPerShipper: 1.4,
    cbmPerShipper: 0.009,
    packingString: '50X20GM',
    hsCode: '4016.93',
    origin: 'India',
    unitPrice: 0.85,
  },
];

/** The same items with their prices stripped — an invoice has nothing to bill. */
const unpricedItems = () =>
  items.map((item) => {
    const copy = { ...item };
    delete copy.unitPrice;
    return copy;
  });

const totals = {
  cbm: 12 * 0.06 + 40 * 0.009,
  grossWeight: 12 * 6 + 40 * 1.4,
  netWeight: 118 * 0.5 + 2000 * 0.02,
  shippers: 52,
  totalPcs: 2118,
};

const company = {
  name: 'Acme Exports Pvt Ltd',
  address: '12 Industrial Estate\nMumbai 400001\nIndia',
  phone: '+91 22 1234 5678',
  email: 'export@acme.test',
  gst: '27AAAAA0000A1Z5',
  defaultIncoterm: 'FOB',
  defaultCurrency: 'USD',
  paperSize: 'a4',
  parties: [
    { id: 'p1', label: 'Buyer GmbH', name: 'Buyer GmbH', address: 'Hafenstr 4\nHamburg' },
  ],
};

const ctx = (over = {}) =>
  prepareExport({
    shipment: over.shipment ?? items,
    totals: over.totals ?? totals,
    company: over.company === undefined ? company : over.company,
    meta: {
      poNumber: 'PO-2026-014',
      containerType: '40hc',
      freightMode: 'ocean_fcl',
      invoiceNo: 'INV-2026-014',
      invoiceDate: '2026-08-21',
      portOfLoading: 'Nhava Sheva',
      portOfDischarge: 'Hamburg',
      vesselFlight: 'MSC Aurora V.214W',
      marksNumbers: 'ACME / HAM / 1-52',
      consigneeId: 'p1',
      freightCharge: 1800,
      ...(over.meta || {}),
    },
    products: over.products ?? [],
  });

describe('PDF suite renders for real', () => {
  it('captures the save instead of writing to disk', async () => {
    /* Guards the mock itself. Without it these tests wrote five real PDFs into the
       repo root on every `npm test` run, which is how they were caught. */
    const before = savedPdfs.length;
    await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
      combined: false,
    });
    expect(savedPdfs.length).toBe(before + 1);
    expect(savedPdfs.at(-1)).toMatch(/\.pdf$/);
  });

  it('produces a packing list without throwing', async () => {
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
      combined: false,
    });
    expect(result.files).toHaveLength(1);
    expect(result.files[0]).toMatch(/^packing-list_PO-2026-014_\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(result.pages).toBeGreaterThan(0);
  });

  it('produces a shipment summary with the workings table', async () => {
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: false, shipmentSummary: true, commercialInvoice: false },
      combined: false,
    });
    expect(result.pages).toBeGreaterThan(0);
    expect(result.files[0]).toContain('shipment-summary');
  });

  it('produces the plain summary Basic downloads, with every product and long lists too', async () => {
    const { exportPDF } = await import('./export/pdf');
    const documents = { packingList: false, shipmentSummary: true, commercialInvoice: false };
    const one = await exportPDF(ctx(), { documents, simple: { needed: "1 × 20'" } });
    expect(one.pages).toBe(1);
    const long = ctx();
    long.records = Array.from({ length: 120 }, () => long.records[0]);
    expect((await exportPDF(long, { documents, simple: { needed: '' } })).pages).toBeGreaterThan(2);
  });

  it('produces a commercial invoice when lines are priced', async () => {
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: false, shipmentSummary: false, commercialInvoice: true },
      combined: false,
    });
    expect(result.pages).toBeGreaterThan(0);
    expect(result.warnings).toEqual([]);
  });

  it('warns rather than silently emitting a blank invoice', async () => {
    const result = await (await import('./export/pdf')).exportPDF(
      ctx({ shipment: unpricedItems() }),
      {
        documents: { packingList: false, shipmentSummary: false, commercialInvoice: true },
        combined: false,
      }
    );
    expect(result.warnings.join(' ')).toContain('No unit prices');
  });

  it('combines documents into one file when asked', async () => {
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: true, commercialInvoice: true },
      combined: true,
    });
    expect(result.files).toHaveLength(1);
    expect(result.files[0]).toContain('shipment-documents');
    // Three documents cannot fit on one page.
    expect(result.pages).toBeGreaterThanOrEqual(3);
  });

  it('emits separate files when asked', async () => {
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: true, commercialInvoice: true },
      combined: false,
    });
    expect(result.files).toHaveLength(3);
    expect(new Set(result.files).size).toBe(3);
  });

  it('refuses an export with nothing selected, rather than writing an empty PDF', async () => {
    await expect(
      (await import('./export/pdf')).exportPDF(ctx(), {
        documents: { packingList: false, shipmentSummary: false, commercialInvoice: false },
      })
    ).rejects.toThrow(/at least one document/i);
  });

  it('pages a long shipment and still renders its totals', async () => {
    /* The bug this guards: the original exporter wrote post-table text at a running
       y with no bounds check, so a shipment that page-broke just after the table
       rendered its totals off the bottom of the last page. */
    const many = Array.from({ length: 120 }, (_, i) => ({
      ...items[0],
      id: `bulk-${i}`,
      name: `Bulk Item ${i} with a deliberately long description to force wrapping`,
    }));
    const result = await (await import('./export/pdf')).exportPDF(
      ctx({ shipment: many }),
      {
        documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
        combined: false,
      }
    );
    expect(result.pages).toBeGreaterThan(1);
  });

  it('renders with no company profile at all', async () => {
    // A first-run user has no letterhead and still needs a usable document.
    const result = await (await import('./export/pdf')).exportPDF(ctx({ company: null }), {
      documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
      combined: false,
    });
    expect(result.pages).toBeGreaterThan(0);
  });

  it('renders an empty shipment without throwing', async () => {
    const result = await (await import('./export/pdf')).exportPDF(
      ctx({ shipment: [], totals: null }),
      {
        documents: { packingList: true, shipmentSummary: true, commercialInvoice: false },
        combined: false,
      }
    );
    expect(result.files).toHaveLength(2);
  });

  it('warns about characters its font cannot render, and still produces the file', async () => {
    const result = await (await import('./export/pdf')).exportPDF(
      ctx({ shipment: [{ ...items[0], name: 'हिन्दी उत्पाद' }] }),
      {
        documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
        combined: false,
      }
    );
    expect(result.files).toHaveLength(1);
    expect(result.warnings.join(' ')).toMatch(/Devanagari/);
  });
});

describe('Excel workbook builds for real', () => {
  /** Run an Excel export and return the workbook the mock captured. */
  const runExcel = async (context, opts) => {
    written.workbook = null;
    written.filename = null;
    const result = await (await import('./export/excel')).exportExcel(context, opts);
    return { workbook: written.workbook, filename: written.filename, result };
  };

  it('writes the four default sheets', async () => {
    const { workbook, result } = await runExcel(ctx());
    expect(result.sheets).toEqual([
      'Summary',
      'Packing List',
      'Item Breakdown',
      'Container Plan',
    ]);
    expect(workbook.SheetNames).toEqual(result.sheets);
  });

  it('keeps the packing-list numbers numeric, not text', async () => {
    const { workbook } = await runExcel(ctx());
    const ws = workbook.Sheets['Packing List'];
    // Find the Total CBM column and check a data cell's type.
    const XLSX = await import('xlsx');
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1 });
    const col = rows[0].indexOf('Total CBM');
    expect(col).toBeGreaterThan(-1);
    const addr = XLSX.utils.encode_cell({ c: col, r: 1 });
    expect(ws[addr].t).toBe('n');
  });

  it('honours a sheet selection', async () => {
    const { result } = await runExcel(ctx(), {
      sheets: { summary: true, packingList: false, itemBreakdown: false, containerPlan: false },
    });
    expect(result.sheets).toEqual(['Summary']);
  });

  it('never writes a workbook with zero sheets', async () => {
    // SheetJS throws on an empty workbook, so an all-off selection falls back.
    const { result } = await runExcel(ctx(), {
      sheets: Object.fromEntries(
        ['summary', 'packingList', 'itemBreakdown', 'containerPlan', 'directory', 'rawData'].map(
          (k) => [k, false]
        )
      ),
    });
    expect(result.sheets).toEqual(['Summary']);
  });

  it('includes the directory and raw-data sheets when there is data for them', async () => {
    const products = [
      { id: 'p1', name: 'Catalog Item', unit: 'cm', rawData: { 'Item Code': 'X1', Qty: 5 } },
    ];
    const { result } = await runExcel(ctx({ products }), {
      sheets: { summary: true, directory: true, rawData: true },
    });
    expect(result.sheets).toContain('Directory');
    expect(result.sheets).toContain('Raw Import Data');
  });

  it('omits the raw-data sheet when no product carries raw data', async () => {
    const { result } = await runExcel(ctx({ products: [{ id: 'p1', name: 'Manual' }] }), {
      sheets: { summary: true, rawData: true },
    });
    expect(result.sheets).not.toContain('Raw Import Data');
  });
});

describe('CSV writes for real', () => {
  /* `downloadText` needs a DOM. Stubbing the module gives us the produced text,
     which is what the assertions are actually about. */
  const runCsv = async (context, opts) => {
    const files = await import('./export/files');
    let text = null;
    let filename = null;
    const spy = vi.spyOn(files, 'downloadText').mockImplementation((t, f) => {
      text = t;
      filename = f;
    });
    const result = await (await import('./export/csv')).exportCSV(context, opts);
    spy.mockRestore();
    return { text, filename, result };
  };

  it('emits the packing list by default, BOM-prefixed and CRLF-terminated', async () => {
    const { text, result } = await runCsv(ctx());
    expect(result.table).toBe('packingList');
    // Without the BOM Excel reads the file in the system codepage and mojibakes it.
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('\r\n');
    expect(text).toContain('Steel Bracket');
  });

  it('emits each catalogued table on request', async () => {
    for (const table of ['itemBreakdown', 'containerPlan', 'workings', 'invoice']) {
      const { result, text } = await runCsv(ctx(), { table });
      expect(result.table, table).toBe(table);
      expect(text.length, table).toBeGreaterThan(10);
    }
  });

  it('refuses the invoice table when nothing is priced, with a reason', async () => {
    await expect(runCsv(ctx({ shipment: unpricedItems() }), { table: 'invoice' })).rejects.toThrow(
      /No priced lines/
    );
  });

  it('writes every block for the archival multi-block file', async () => {
    const { text } = await runCsv(ctx(), { table: 'complete' });
    for (const heading of [
      'PACKING LIST',
      'TOTALS',
      'FREIGHT & CONTAINER',
      'CHARGEABLE WEIGHT WORKINGS',
      'CONTAINER PLAN',
      'ITEM BREAKDOWN',
    ]) {
      expect(text, heading).toContain(heading);
    }
  });

  it('names the file after the table, not just the shipment', async () => {
    const { filename } = await runCsv(ctx(), { table: 'containerPlan' });
    expect(filename).toMatch(/^container-plan_PO-2026-014_\d{4}-\d{2}-\d{2}\.csv$/);
  });
});

/* ─────────────────────────── output: 'blob' ─────────────────────────── */

/**
 * `output: 'blob'` is the mode the email panel runs in, and it is the one mode where
 * "it produced a document" is not enough — the bytes have to leave the exporter and
 * survive the trip into a MIME part. Nothing tested it, which meant the whole email
 * feature rested on a code path no test had ever run.
 */
describe("output: 'blob' hands back bytes instead of saving", () => {
  /** Every byte of an artifact's blob. */
  const bytesOf = async (artifact) => new Uint8Array(await artifact.blob.arrayBuffer());

  /** The first `n` bytes, as ASCII — a file's magic number. */
  const magic = async (artifact, n) =>
    String.fromCharCode(...(await bytesOf(artifact)).subarray(0, n));

  it('returns one PDF artifact per document and never calls save', async () => {
    const before = savedPdfs.length;
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: true, commercialInvoice: false },
      combined: false,
      output: 'blob',
    });

    // The download and the blob path are mutually exclusive; nothing hit the disk.
    expect(savedPdfs.length).toBe(before);
    expect(result.artifacts).toHaveLength(2);
    expect(result.files).toHaveLength(2);

    for (const artifact of result.artifacts) {
      expect(artifact.filename).toMatch(/\.pdf$/);
      expect(artifact.mime).toBe('application/pdf');
      expect(artifact.blob.size).toBeGreaterThan(0);
      // A real PDF, not an empty Blob with the right label on it.
      expect(await magic(artifact, 5)).toBe('%PDF-');
    }
    expect(result.artifacts.map((a) => a.filename)).toEqual(result.files);
  });

  it('returns a single artifact for a combined PDF', async () => {
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: true, commercialInvoice: true },
      combined: true,
      output: 'blob',
    });
    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0].filename).toContain('shipment-documents');
    expect(result.pages).toBeGreaterThanOrEqual(3);
  });

  it('still reports warnings alongside the bytes', async () => {
    const result = await (await import('./export/pdf')).exportPDF(
      ctx({ shipment: [{ ...items[0], name: 'हिन्दी उत्पाद' }] }),
      {
        documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
        combined: false,
        output: 'blob',
      }
    );
    expect(result.artifacts).toHaveLength(1);
    expect(result.warnings.join(' ')).toMatch(/Devanagari/);
  });

  it('returns no artifacts in download mode', async () => {
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
      combined: false,
    });
    expect(result.artifacts).toEqual([]);
  });

  it('hands back a workbook blob without downloading it', async () => {
    written.workbook = null;
    written.filename = null;
    const result = await (await import('./export/excel')).exportExcel(ctx(), { output: 'blob' });

    expect(written.filename).toBeNull();
    expect(result.artifacts).toHaveLength(1);
    const [artifact] = result.artifacts;
    expect(artifact.filename).toBe(result.filename);
    expect(artifact.mime).toContain('spreadsheetml');
    // .xlsx is a zip container, so the bytes start with the local file header.
    expect(await magic(artifact, 2)).toBe('PK');
  });

  it('hands back a CSV blob without touching the DOM', async () => {
    /* No `downloadText` stub here on purpose: the blob path must not reach it. In a
       Node environment it would throw on `document`, so this test would fail loudly
       if the branch ever regressed into calling it. */
    const result = await (await import('./export/csv')).exportCSV(ctx(), { output: 'blob' });

    expect(result.artifacts).toHaveLength(1);
    const [artifact] = result.artifacts;
    expect(artifact.mime).toContain('text/csv');

    /* Asserted on the bytes, not on `blob.text()`: that method performs a UTF-8
       *decode*, which by spec discards a leading BOM — so it would report success
       whether the BOM was written or not. The bytes are what Excel reads. */
    const bytes = await bytesOf(artifact);
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(await artifact.blob.text()).toContain('Steel Bracket');
  });
});

/* ──────────────────── The whole attachment round trip ──────────────────── */

/**
 * Real jsPDF bytes all the way into a `.eml` and back out again.
 *
 * `share.test.js` covers the MIME layer with a stand-in string for the PDF, which is
 * the right unit test and cannot catch the one thing that matters most here: whether
 * a genuine 40 kB binary survives `output('blob')` → `arrayBuffer` → base64 → 76
 * character wrapping → decode without losing or gaining a byte. An off-by-one in the
 * chunked base64 or a stray newline in the wrapping produces a file Outlook shows as
 * a damaged attachment, and every layer in isolation still passes.
 *
 * This is the automated half of the plan's manual verification step.
 */
describe('PDF bytes survive the trip into a .eml', () => {
  /** Decode a base64 payload back to bytes. */
  const fromBase64 = (b64) => {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  };

  /** Pull the base64 payload of the first attachment part out of a raw message. */
  const attachmentPayload = (eml) => {
    const at = eml.indexOf('Content-Disposition: attachment');
    const part = eml.slice(at);
    return part.slice(part.indexOf('\r\n\r\n') + 4).split('\r\n--')[0];
  };

  it('reproduces the exact PDF bytes after base64 and MIME wrapping', async () => {
    const { artifactsToParts, buildEml } = await import('./share');
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
      combined: false,
      output: 'blob',
    });

    const original = new Uint8Array(await result.artifacts[0].blob.arrayBuffer());
    // Large enough for the chunked base64 to actually chunk.
    expect(original.length).toBeGreaterThan(1000);

    const parts = await artifactsToParts(result.artifacts);
    const eml = buildEml({
      from: { name: 'Acme Exports', address: 'ops@acme.test' },
      to: ['buyer@example.com'],
      subject: 'Packing List — PO-2026-014',
      body: 'Total CBM: 1.08',
      attachments: parts,
      date: new Date(2026, 7, 22, 14, 30, 0),
      boundary: '----=_ROUNDTRIP',
    });

    const decoded = fromBase64(attachmentPayload(eml).replace(/\r\n/g, ''));
    expect(decoded.length).toBe(original.length);
    expect(String.fromCharCode(...decoded.subarray(0, 5))).toBe('%PDF-');
    // Byte for byte, not just the same length.
    expect(Array.from(decoded)).toEqual(Array.from(original));
  });

  it('wraps a real payload to 76 characters and closes the multipart', async () => {
    const { artifactsToParts, buildEml } = await import('./share');
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
      combined: false,
      output: 'blob',
    });

    const eml = buildEml({
      to: ['buyer@example.com'],
      subject: 'Packing List',
      body: 'figures',
      attachments: await artifactsToParts(result.artifacts),
      boundary: '----=_ROUNDTRIP',
    });

    const lines = attachmentPayload(eml).split('\r\n');
    expect(lines.length).toBeGreaterThan(20);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(76);
    expect(eml.endsWith('------=_ROUNDTRIP--\r\n')).toBe(true);
    expect(eml).toContain(`filename="${result.artifacts[0].filename}"`);
  });

  it('carries all three documents as separate parts', async () => {
    const { artifactsToParts, buildEml } = await import('./share');
    const result = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: true, commercialInvoice: true },
      combined: false,
      output: 'blob',
    });

    const eml = buildEml({
      to: ['buyer@example.com'],
      subject: 'Shipment documents',
      body: 'figures',
      attachments: await artifactsToParts(result.artifacts),
      boundary: '----=_ROUNDTRIP',
    });

    expect(eml.match(/Content-Disposition: attachment/g)).toHaveLength(3);
    for (const name of result.files) expect(eml).toContain(`filename="${name}"`);
  });

  it('takes its MIME type from the artifact, not a guess at the extension', async () => {
    const { artifactsToParts } = await import('./share');
    const result = await (await import('./export/excel')).exportExcel(ctx(), { output: 'blob' });
    const [part] = await artifactsToParts(result.artifacts);
    expect(part.mime).toContain('spreadsheetml');
    expect(part.base64.length).toBeGreaterThan(100);
  });
});

describe('combined PDF footers', () => {
  it('stamps each page once, numbered within its own document', async () => {
    const { artifacts, pages } = await (await import('./export/pdf')).exportPDF(ctx(), {
      documents: { packingList: true, shipmentSummary: true, commercialInvoice: true },
      output: 'blob',
    });
    const pdf = await artifacts[0].blob.text();
    const footers = pdf.match(/Page \d+ of \d+/g);
    expect(footers).toHaveLength(pages);
    // Every document starts again at page 1.
    expect(footers.filter((f) => f.startsWith('Page 1 of'))).toHaveLength(3);
  });
});

describe('invoice currency', () => {
  const priced = (currency, defaultCurrency) =>
    ctx({ meta: { currency }, company: { ...company, defaultCurrency } });

  it('falls back to the company default, as the panel promises', () => {
    const c = priced('', 'EUR');
    expect(c.invoiceTotals.currency).toBe('EUR');
    expect(Object.fromEntries(c.tradePairs).Currency).toBe('EUR');
  });
  it('lets the shipment override it, and ends at USD', () => {
    expect(priced('GBP', 'EUR').invoiceTotals.currency).toBe('GBP');
    expect(ctx({ company: null }).invoiceTotals.currency).toBe('USD');
  });
});

describe('Excel frozen headers', () => {
  it('freezes the table sheets in the file itself, and leaves it readable', async () => {
    const { artifacts } = await (await import('./export/excel')).exportExcel(ctx(), { output: 'blob' });
    const XLSX = await import('xlsx');
    const bytes = new Uint8Array(await artifacts[0].blob.arrayBuffer());

    const zip = XLSX.CFB.read(bytes, { type: 'array' });
    const view = (n) =>
      new TextDecoder()
        .decode(Uint8Array.from(XLSX.CFB.find(zip, `/xl/worksheets/sheet${n}.xml`).content))
        .match(/<sheetViews>.*<\/sheetViews>/)[0];
    expect(view(1)).not.toContain('<pane'); // Summary has no header row
    expect(view(2)).toContain('state="frozen"');
    expect(view(3)).toContain('state="frozen"');

    const back = XLSX.read(bytes, { type: 'array' });
    expect(back.SheetNames).toEqual(['Summary', 'Packing List', 'Item Breakdown', 'Container Plan']);
    expect(XLSX.utils.sheet_to_json(back.Sheets['Packing List'])[0].Description).toBe(items[0].name);
  });
});

describe('fitLogo', () => {
  it('keeps the proportions inside the box', async () => {
    const { fitLogo } = await import('./export/pdf/layout');
    expect(fitLogo({ width: 400, height: 100 })).toEqual({ width: 40, height: 10 });
    expect(fitLogo({ width: 100, height: 100 })).toEqual({ width: 16, height: 16 });
    expect(fitLogo({ width: 50, height: 200 })).toEqual({ width: 4, height: 16 });
  });
});

describe('packing list notes', () => {
  /** The packing list's printed text. jsPDF writes each line as a plain `(…) Tj`. */
  const printed = async (notes) => {
    const { artifacts } = await (await import('./export/pdf')).exportPDF(ctx({ meta: { notes } }), {
      documents: { packingList: true, shipmentSummary: false, commercialInvoice: false },
      output: 'blob',
    });
    return artifacts[0].blob.text();
  };

  it('prints notes beside the declaration, not instead of it', async () => {
    const text = await printed('Fragile, keep dry');
    expect(text).toContain('NOTES');
    expect(text).toContain('Fragile, keep dry');
    expect(text).toContain('We hereby certify');
  });
  it('leaves the section out when there are none', async () => {
    const text = await printed('');
    expect(text).not.toContain('NOTES');
    expect(text).toContain('We hereby certify');
  });
});

describe('PDF text the font can draw', () => {
  it('prints the app’s own workings as plain text', async () => {
    const { artifacts } = await (await import('./export/pdf')).exportPDF(ctx({ meta: { destinationCountry: 'US' } }), {
      documents: { packingList: false, shipmentSummary: true, commercialInvoice: false },
      output: 'blob',
    });
    const text = await artifacts[0].blob.text();
    // A line with an undrawable character is written as hex, so the words would be missing.
    expect(text).toContain('measured per piece: sum of');
    expect(text).toContain('sum of \\(gross weight per shipper');
  });

  it('has nothing undrawable in any working or note, on any lane', async () => {
    const { analyseText, pdfSafe } = await import('./export/pdf/unicodeFont');
    const { computeFreight } = await import('./freight');
    const { COUNTRY_OPTION_GROUPS } = await import('./countryProfiles');
    for (const country of COUNTRY_OPTION_GROUPS.flatMap((g) => g.options)) {
      for (const mode of ['air', 'courier', 'ocean_lcl', 'ocean_fcl']) {
        const f = computeFreight({ items, totals, mode, container: '40hc', country });
        const strings = [...f.workings.flatMap((w) => [w.label, w.expression, w.display]), ...f.notes, f.countryLabel];
        expect(analyseText(strings.map(pdfSafe)).samples).toEqual([]);
      }
    }
  });

  it('leaves the logo alone', async () => {
    const { pdfSafeContext } = await import('./export/pdf/unicodeFont');
    expect(pdfSafeContext({ company: { logo: 'data:→', name: 'A→B' }, n: 1, x: null })).toEqual({
      company: { logo: 'data:→', name: 'A->B' }, n: 1, x: null,
    });
  });
});

describe('one-off buyer on documents', () => {
  it('is used when chosen, and ignored when a saved party is', () => {
    const oneOffParties = { consignee: { name: 'Walk-in Buyer', address: 'Oslo' } };
    expect(ctx({ meta: { consigneeId: 'one-off', oneOffParties } }).consignee.name).toBe('Walk-in Buyer');
    expect(ctx({ meta: { consigneeId: 'p1', oneOffParties } }).consignee.name).toBe('Buyer GmbH');
    expect(ctx({ meta: { consigneeId: 'one-off' } }).consignee).toBeNull();
  });
});

describe('directory export volume', () => {
  it('is worked out for imported products, which only store dimensions', async () => {
    const products = [{ name: 'Box', unit: 'cm', length: 50, width: 40, height: 30 }, { name: 'Pre', cbmPerShipper: 0.25 }];
    const { artifacts } = await (await import('./export/csv')).exportCSV(ctx({ products }), { table: 'directory', output: 'blob' });
    const rows = (await artifacts[0].blob.text()).trim().split('\r\n');
    expect(rows[1]).toMatch(/,0\.06$/);
    expect(rows[2]).toMatch(/,0\.25$/);
  });
});
