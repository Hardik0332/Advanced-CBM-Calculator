/**
 * Tests for the no-backend email layer.
 *
 * Three things here are worth testing hard, because all three fail silently in
 * production and none of them fail in an obvious way in a browser:
 *
 *  - **`.eml` MIME structure.** A missing close-delimiter, a base64 line over 76
 *    characters or a raw non-ASCII byte in a header produces a file that *opens*
 *    and shows the wrong thing — an empty body, a corrupt attachment, mojibake in
 *    the subject. Only a byte-level assertion catches that.
 *  - **The `mailto:` cap.** Over the limit, Windows truncates the URL without an
 *    error and the user gets half a draft. The test asserts the ceiling holds for a
 *    body far past it.
 *  - **`navigator.share`.** Its two failure modes want opposite responses, and
 *    getting them backwards means either a silent no-op after the user cancels or a
 *    stuck modal after a `NotAllowedError`.
 *
 * The environment is Node, so `navigator` and `document` are stubbed per test.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { prepareExport } from './exporting';
import {
  isValidEmail,
  parseRecipients,
  buildSubject,
  buildMailBody,
  buildEml,
  buildMailtoUrl,
  buildComposeUrl,
  mailtoNote,
  emlNote,
  emlFileName,
  quotedPrintable,
  bytesToBase64,
  blobToBase64,
  artifactsToParts,
  shareCapabilities,
  pickDeliveryMethod,
  shareFiles,
  copyText,
  MAILTO_MAX_LENGTH,
  MAILTO_TRUNCATION_NOTICE,
  MAIL_BODY_ITEM_LIMIT,
} from './share';

afterEach(() => {
  vi.unstubAllGlobals();
});

/* ────────────────────────────── Fixtures ────────────────────────────── */

const item = (i) => ({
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
});

const totals = { cbm: 0.18, grossWeight: 18, netWeight: 15, shippers: 3, totalPcs: 30 };

const ctxOf = ({ count = 2, trade = {}, company = null } = {}) =>
  prepareExport({
    shipment: Array.from({ length: count }, (_, i) => item(i + 1)),
    totals,
    meta: { containerType: '40hc', freightMode: 'ocean_fcl', poNumber: 'PO-2026-014', ...trade },
    company,
  });

/** Split a raw message into its header block and its body. */
const splitEml = (eml) => {
  const at = eml.indexOf('\r\n\r\n');
  return { headers: eml.slice(0, at), body: eml.slice(at + 4) };
};

/**
 * The characters a MIME header may not carry — anything outside 7-bit ASCII.
 *
 * Returned rather than counted so a failure names the offending character instead of
 * reporting `false`. A regex would say the same thing, but `no-control-regex` rightly
 * objects to writing `\x00` inside one.
 */
const nonAscii = (text) => [...String(text)].filter((c) => c.codePointAt(0) > 127);

/* ─────────────────────────── Recipients ─────────────────────────── */

describe('isValidEmail', () => {
  it('accepts ordinary addresses', () => {
    for (const value of ['a@b.co', 'buyer.name+po@example.co.uk', "o'brien@shipping.ie"]) {
      expect(isValidEmail(value)).toBe(true);
    }
  });

  it('rejects the mistakes people actually make', () => {
    for (const value of ['', 'buyer', 'buyer@', '@example.com', 'buyer@example', 'a b@c.com', 'a@b.c']) {
      expect(isValidEmail(value)).toBe(false);
    }
  });

  it('tolerates surrounding whitespace', () => {
    expect(isValidEmail('  buyer@example.com  ')).toBe(true);
  });
});

describe('parseRecipients', () => {
  it('splits on commas, semicolons and newlines alike', () => {
    const out = parseRecipients('a@x.com, b@x.com; c@x.com\nd@x.com');
    expect(out.valid).toEqual(['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com']);
    expect(out.invalid).toEqual([]);
  });

  it('separates the bad ones instead of dropping them', () => {
    const out = parseRecipients('good@x.com, nope, also@bad');
    expect(out.valid).toEqual(['good@x.com']);
    expect(out.invalid).toEqual(['nope', 'also@bad']);
  });

  it('de-duplicates case-insensitively', () => {
    expect(parseRecipients('A@X.com, a@x.com').valid).toEqual(['A@X.com']);
  });

  it('returns nothing for an empty field', () => {
    expect(parseRecipients('   ').valid).toEqual([]);
    expect(parseRecipients(null).all).toEqual([]);
  });
});

/* ───────────────────────────── Subject ───────────────────────────── */

describe('buildSubject', () => {
  it('is the templated form from the plan', () => {
    expect(buildSubject({ docLabel: 'Packing List', reference: 'PO-9', date: '2026-08-22' })).toBe(
      'Packing List — PO-9 — 2026-08-22'
    );
  });

  it('drops the parts that are missing rather than leaving stray dashes', () => {
    expect(buildSubject({ docLabel: 'Packing List', date: '2026-08-22' })).toBe(
      'Packing List — 2026-08-22'
    );
    expect(buildSubject({ docLabel: 'Packing List' })).toBe('Packing List');
  });
});

/* ──────────────────────────── Mail body ──────────────────────────── */

describe('buildMailBody', () => {
  it('carries the totals, the billed weight and the container plan', () => {
    const ctx = ctxOf();
    const body = buildMailBody(ctx);

    expect(body).toContain('Total CBM: 0.18');
    expect(body).toContain('Gross Weight (kg): 18');
    expect(body).toContain(`Billed chargeable: ${ctx.billed.display}`);
    expect(body).toMatch(/Container plan: \d+ × /);
  });

  it('names the attached documents in the intro', () => {
    const body = buildMailBody(ctxOf(), {
      documentLabels: ['Packing List', 'Shipment Summary', 'Commercial Invoice'],
    });
    expect(body).toContain(
      'Please find attached the Packing List, Shipment Summary and Commercial Invoice for PO-2026-014'
    );
  });

  it('lists every item when the shipment is short', () => {
    const body = buildMailBody(ctxOf({ count: 3 }));
    expect(body).toContain('ITEMS (3)');
    expect(body).toContain('3. Widget 3');
    expect(body).not.toContain('and 0 more');
  });

  it('caps the list and states how many it left out', () => {
    const body = buildMailBody(ctxOf({ count: 26 }));
    expect(body).toContain('ITEMS (26)');
    expect(body).toContain(`${MAIL_BODY_ITEM_LIMIT}. Widget ${MAIL_BODY_ITEM_LIMIT}`);
    expect(body).not.toContain(`${MAIL_BODY_ITEM_LIMIT + 1}. Widget`);
    expect(body).toContain(`…and ${26 - MAIL_BODY_ITEM_LIMIT} more items`);
  });

  it('says "1 more item" for exactly one', () => {
    expect(buildMailBody(ctxOf({ count: MAIL_BODY_ITEM_LIMIT + 1 }))).toContain('…and 1 more item');
  });

  it('greets the consignee by name when there is one', () => {
    const company = { name: 'Acme Exports', parties: [{ id: 'p1', name: 'Bharat Traders' }] };
    expect(buildMailBody(ctxOf({ company, trade: { consigneeId: 'p1' } }))).toContain(
      'Dear Bharat Traders,'
    );
    expect(buildMailBody(ctxOf())).toContain('Dear Sir or Madam,');
  });

  it('signs off from the company profile', () => {
    const body = buildMailBody(
      ctxOf({ company: { name: 'Acme Exports', phone: '+91 22 1234', email: 'ops@acme.test' } })
    );
    expect(body).toContain('Acme Exports');
    expect(body).toContain('+91 22 1234 · ops@acme.test');
  });

  it('omits blocks it has no data for', () => {
    const body = buildMailBody(prepareExport({ shipment: [], totals: null }));
    expect(body).not.toContain('ITEMS');
    expect(body).not.toContain('Invoice No.');
  });
});

/* ───────────────────────────── mailto: ───────────────────────────── */

describe('buildMailtoUrl', () => {
  it('encodes recipients, subject and body', () => {
    const { url, truncated } = buildMailtoUrl({
      to: ['a@x.com', 'b@x.com'],
      cc: ['c@x.com'],
      subject: 'Packing List — PO-9',
      body: 'Line one\nLine two',
    });

    expect(url.startsWith('mailto:a%40x.com,b%40x.com?')).toBe(true);
    expect(url).toContain('cc=c%40x.com');
    expect(url).toContain('subject=Packing%20List%20%E2%80%94%20PO-9');
    // Newlines must reach the client as CRLF, or Outlook renders one long line.
    expect(url).toContain('body=Line%20one%0D%0ALine%20two');
    expect(truncated).toBe(false);
  });

  it('leaves out the parts that are empty', () => {
    expect(buildMailtoUrl({ to: ['a@x.com'] }).url).toBe('mailto:a%40x.com');
    expect(buildMailtoUrl({ to: ['a@x.com'], subject: 'Hi' }).url).not.toContain('body=');
    expect(buildMailtoUrl({ to: ['a@x.com'], body: 'Hi' }).url).not.toContain('cc=');
  });

  it('holds the length cap for a body far past it', () => {
    const body = Array.from({ length: 400 }, (_, i) => `Line ${i}: some figures here`).join('\n');
    const out = buildMailtoUrl({ to: ['a@x.com'], subject: 'Long one', body });

    expect(body.length).toBeGreaterThan(MAILTO_MAX_LENGTH);
    expect(out.truncated).toBe(true);
    expect(out.url.length).toBeLessThanOrEqual(MAILTO_MAX_LENGTH);
    expect(out.length).toBe(out.url.length);
  });

  it('says so in the body when it truncates', () => {
    const body = 'x'.repeat(5000);
    const out = buildMailtoUrl({ to: ['a@x.com'], body });
    expect(out.body.endsWith(MAILTO_TRUNCATION_NOTICE)).toBe(true);
    expect(out.body.length).toBeLessThan(body.length);
  });

  it('cuts at a line boundary so a figure is never left half-written', () => {
    const body = Array.from({ length: 300 }, (_, i) => `Gross Weight (kg): ${i}000.00`).join('\n');
    const out = buildMailtoUrl({ to: ['a@x.com'], body });
    const kept = out.body.slice(0, -MAILTO_TRUNCATION_NOTICE.length);
    // Every retained line is whole.
    for (const line of kept.split('\n').filter(Boolean)) {
      expect(line).toMatch(/^Gross Weight \(kg\): \d+000\.00$/);
    }
  });

  it('respects a caller-supplied ceiling', () => {
    const out = buildMailtoUrl({ to: ['a@x.com'], body: 'y'.repeat(2000), maxLength: 400 });
    expect(out.url.length).toBeLessThanOrEqual(400);
  });

  it('drops the body entirely rather than exceed a budget the notice cannot fit', () => {
    const out = buildMailtoUrl({ to: ['a@x.com'], body: 'z'.repeat(500), maxLength: 30 });
    expect(out.url).toBe('mailto:a%40x.com');
    expect(out.url.length).toBeLessThanOrEqual(30);
    expect(out.truncated).toBe(true);
    expect(out.body).toBe('');
    expect(out.dropped).toEqual(['body']);
  });

  it('sheds the subject when dropping the body is not enough', () => {
    /* The regression: the bare fallback used to be `build('')`, which still carried
       the subject and the cc list. A long subject therefore returned a URL over the
       cap while reporting `truncated: true` — the exact silent-truncation failure the
       cap exists to prevent. */
    const out = buildMailtoUrl({
      to: ['a@x.com'],
      subject: 'Packing List and Commercial Invoice — '.repeat(20),
      body: 'figures',
      maxLength: 120,
    });

    expect(out.url.length).toBeLessThanOrEqual(120);
    expect(out.url).not.toContain('subject=');
    expect(out.dropped).toEqual(['body', 'subject']);
  });

  it('sheds cc last, and never the recipients', () => {
    const cc = Array.from({ length: 40 }, (_, i) => `finance-department-${i}@example.com`);
    const out = buildMailtoUrl({
      to: ['buyer@example.com'],
      cc,
      subject: 'Shipment documents',
      body: 'figures',
      maxLength: 200,
    });

    expect(out.url.length).toBeLessThanOrEqual(200);
    expect(out.url).not.toContain('cc=');
    // Addressing the mail to fewer people would make it a different mail, not a shorter one.
    expect(out.url).toContain('buyer%40example.com');
    expect(out.dropped).toEqual(['body', 'subject', 'cc']);
  });

  it('reports the overrun honestly when even the recipients do not fit', () => {
    const to = Array.from({ length: 30 }, (_, i) => `person-${i}@a-rather-long-domain.example`);
    const out = buildMailtoUrl({ to, body: 'figures', maxLength: 100 });

    // Nothing left to shed, so the length is over — and `length` says so rather than lying.
    expect(out.length).toBe(out.url.length);
    expect(out.length).toBeGreaterThan(100);
    expect(out.dropped).toEqual(['body', 'subject', 'cc']);
  });
});

/**
 * The wording for the ladder above — the only place `dropped` becomes something the
 * user reads. It matters because none of the shedding is visible otherwise: the draft
 * just opens with the Cc line they filled in sitting empty.
 */
describe('mailtoNote', () => {
  it('says nothing when the whole message fit', () => {
    expect(mailtoNote(false, [])).toBeNull();
    // And is not fooled by a `dropped` array arriving alongside `truncated: false`.
    expect(mailtoNote(false, ['body'])).toBeNull();
  });

  it('calls a shortened body shortened, not lost', () => {
    /* `dropped` is empty here by design: the text is in the draft, just cut, and
       MAILTO_TRUNCATION_NOTICE inside it already explains that. */
    const note = mailtoNote(true, []);
    expect(note).toContain('shortened');
    expect(note).not.toContain('without');
  });

  it('tolerates a missing `dropped` rather than throwing on the optional field', () => {
    expect(mailtoNote(true, undefined)).toContain('shortened');
  });

  it('names the body when it was given up entirely', () => {
    const note = mailtoNote(true, ['body']);
    expect(note).toContain('without the summary');
    expect(note).toContain('Add it before sending');
  });

  it('names both fields, and pluralises, when the subject went too', () => {
    const note = mailtoNote(true, ['body', 'subject']);
    expect(note).toContain('without the summary and the subject line');
    expect(note).toContain('Add them before sending');
  });

  it('spells out the Cc addresses, which is the loss the user cannot see', () => {
    const note = mailtoNote(true, ['body', 'subject', 'cc']);
    expect(note).toContain('the summary, the subject line and the Cc addresses');
  });

  it('ignores a field it has no wording for instead of saying "undefined"', () => {
    /* `to` is never shed — `buildMailtoUrl` guarantees it — but a field added to the
       ladder without a `MAILTO_LOST` entry must not reach the user as a hole in a
       sentence. Silence about it is a bug; "without undefined" is a worse one. */
    const note = mailtoNote(true, ['cc', 'attachments']);
    expect(note).toContain('without the Cc addresses');
    expect(note).not.toContain('undefined');
  });

  it('names every field buildMailtoUrl actually shed, whichever rung it stops on', () => {
    /* The pairing is the point: assert against real output rather than a hand-written
       `dropped`, so a change to the ladder fails here instead of in a mail draft. Which
       rung is reached depends on how long the addresses are, and that is not the
       invariant — "nothing is shed silently" is. */
    const wording = {
      body: 'the summary',
      subject: 'the subject line',
      cc: 'the Cc addresses',
    };
    const cases = [
      { to: ['buyer@example.com'], cc: ['ops@example.com'], maxLength: 60 },
      { to: ['buyer@example.com'], cc: ['operations-department@a-long-domain.example'], maxLength: 60 },
    ];

    for (const { to, cc, maxLength } of cases) {
      const out = buildMailtoUrl({ to, cc, subject: 'Packing List', body: 'x'.repeat(4000), maxLength });
      const note = mailtoNote(out.truncated, out.dropped);
      expect(out.dropped.length).toBeGreaterThan(0);
      for (const field of out.dropped) expect(note).toContain(wording[field]);
    }
  });

  it('shows the Cc loss once the addresses themselves are what overruns', () => {
    const out = buildMailtoUrl({
      to: ['buyer@example.com'],
      cc: ['operations-department@a-long-domain.example'],
      subject: 'Packing List',
      body: 'x'.repeat(4000),
      maxLength: 60,
    });
    expect(out.dropped).toEqual(['body', 'subject', 'cc']);
    expect(mailtoNote(out.truncated, out.dropped)).toContain('the Cc addresses');
  });
});

/* ───────────────────────── Encoding primitives ───────────────────────── */

describe('bytesToBase64', () => {
  it('matches a known value', () => {
    expect(bytesToBase64(new TextEncoder().encode('Hello, world'))).toBe('SGVsbG8sIHdvcmxk');
  });

  it('survives a payload larger than the argument limit of a spread', () => {
    // The naive `btoa(String.fromCharCode(...bytes))` throws RangeError around here.
    const bytes = new Uint8Array(300_000).fill(65);
    const b64 = bytesToBase64(bytes);
    expect(b64.length).toBe(400_000);
    expect(b64.startsWith('QUFB')).toBe(true);
  });
});

describe('quotedPrintable', () => {
  it('leaves plain ASCII alone', () => {
    expect(quotedPrintable('Total CBM: 0.18')).toBe('Total CBM: 0.18');
  });

  it('encodes the equals sign, which would otherwise read as an escape', () => {
    expect(quotedPrintable('a=b')).toBe('a=3Db');
  });

  it('encodes UTF-8 as bytes, not code points', () => {
    // '—' is E2 80 94; 'm³' is 6D C2 B3.
    expect(quotedPrintable('—')).toBe('=E2=80=94');
    expect(quotedPrintable('m³')).toBe('m=C2=B3');
  });

  it('encodes trailing whitespace, which relays otherwise strip', () => {
    expect(quotedPrintable('value ')).toBe('value=20');
    expect(quotedPrintable('value\t')).toBe('value=09');
  });

  it('normalises line endings to CRLF', () => {
    expect(quotedPrintable('a\nb')).toBe('a\r\nb');
    expect(quotedPrintable('a\r\nb')).toBe('a\r\nb');
  });

  it('soft-wraps at 76 characters without splitting an escape', () => {
    const out = quotedPrintable('é'.repeat(80));
    for (const line of out.split('\r\n')) {
      expect(line.length).toBeLessThanOrEqual(76);
      /* A trailing `=` is the legal soft break. What must never survive is a
         dangling `=` or `=X` *underneath* it — that is a split triplet. */
      const content = line.endsWith('=') ? line.slice(0, -1) : line;
      expect(content).not.toMatch(/=[0-9A-F]?$/);
    }
    expect(out).toContain('=\r\n');
  });
});

/* ──────────────────────────── .eml structure ──────────────────────────── */

describe('buildEml', () => {
  const base = {
    from: { name: 'Acme Exports', address: 'ops@acme.test' },
    to: ['buyer@example.com'],
    cc: ['agent@example.com'],
    subject: 'Packing List — PO-9',
    body: 'Total CBM: 0.18\nGross Weight (kg): 18',
    date: new Date(2026, 7, 22, 14, 30, 0),
    boundary: '----=_TEST_BOUNDARY',
  };

  const attachment = {
    filename: 'packing-list.pdf',
    mime: 'application/pdf',
    base64: bytesToBase64(new TextEncoder().encode('%PDF-1.3 pretend document')),
  };

  it('writes the headers a client needs to treat it as a draft', () => {
    const { headers } = splitEml(buildEml({ ...base, attachments: [attachment] }));
    expect(headers).toContain('From: "Acme Exports" <ops@acme.test>');
    expect(headers).toContain('To: buyer@example.com');
    expect(headers).toContain('Cc: agent@example.com');
    expect(headers).toContain('MIME-Version: 1.0');
    // The header that makes Outlook open a compose window instead of a read window.
    expect(headers).toContain('X-Unsent: 1');
    expect(headers).toContain('Content-Type: multipart/mixed; boundary="----=_TEST_BOUNDARY"');
  });

  it('uses CRLF throughout, never a bare LF', () => {
    const eml = buildEml({ ...base, attachments: [attachment] });
    expect(eml.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('writes an RFC 5322 Date with English names and a numeric offset', () => {
    const { headers } = splitEml(buildEml(base));
    expect(headers).toMatch(/^Date: Sat, 22 Aug 2026 14:30:00 [+-]\d{4}$/m);
  });

  it('encodes a non-ASCII subject as an RFC 2047 word, not raw bytes', () => {
    const { headers } = splitEml(buildEml({ ...base, subject: 'Válido — Ünïcode' }));
    expect(headers).toMatch(/^Subject: =\?UTF-8\?B\?/m);
    expect(headers).not.toContain('Válido');
  });

  it('leaves an ASCII subject readable', () => {
    const { headers } = splitEml(buildEml({ ...base, subject: 'Plain subject' }));
    expect(headers).toContain('Subject: Plain subject');
  });

  it('folds a long non-ASCII subject into several encoded words', () => {
    const { headers } = splitEml(buildEml({ ...base, subject: `Ünïcode ${'é'.repeat(60)}` }));
    const subjectBlock = headers.slice(headers.indexOf('Subject: '));
    for (const line of subjectBlock.split('\r\n')) {
      expect(line.length).toBeLessThanOrEqual(78);
    }
    // Continuation lines must begin with whitespace, or the header ends early.
    expect(subjectBlock).toContain('\r\n =?UTF-8?B?');
  });

  it('never encodes the addr-spec itself', () => {
    const { headers } = splitEml(
      buildEml({ ...base, to: [{ name: 'Bhārat Traders', address: 'buyer@example.com' }] })
    );
    expect(headers).toMatch(/^To: =\?UTF-8\?B\?[^\s]+\?= <buyer@example\.com>$/m);
  });

  it('quotes and escapes an ASCII display name', () => {
    const { headers } = splitEml(
      buildEml({ ...base, to: [{ name: 'Smith, John "JS"', address: 'js@x.com' }] })
    );
    expect(headers).toContain('To: "Smith, John \\"JS\\"" <js@x.com>');
  });

  it('builds a well-formed multipart body', () => {
    const eml = buildEml({ ...base, attachments: [attachment] });
    const boundary = '----=_TEST_BOUNDARY';

    // Two part delimiters, one close delimiter, in that order.
    expect(eml.split(`\r\n--${boundary}\r\n`).length - 1).toBe(2);
    expect(eml.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);

    expect(eml).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(eml).toContain('Content-Transfer-Encoding: quoted-printable');
    expect(eml).toContain('Content-Type: application/pdf; name="packing-list.pdf"');
    expect(eml).toContain('Content-Disposition: attachment; filename="packing-list.pdf"');
    expect(eml).toContain('Content-Transfer-Encoding: base64');
  });

  it('separates every header block from its content with a blank line', () => {
    const eml = buildEml({ ...base, attachments: [attachment] });
    for (const section of eml.split('\r\n------=_TEST_BOUNDARY').slice(1)) {
      if (section.startsWith('--')) continue; // the close delimiter
      expect(section).toContain('\r\n\r\n');
    }
  });

  it('round-trips the attachment bytes', () => {
    const eml = buildEml({ ...base, attachments: [attachment] });
    const part = eml.slice(eml.indexOf('Content-Disposition: attachment'));
    const payload = part.slice(part.indexOf('\r\n\r\n') + 4).split('\r\n--')[0];
    expect(payload.replace(/\r\n/g, '')).toBe(attachment.base64);
  });

  it('wraps base64 to the 76 characters RFC 2045 allows', () => {
    const big = { ...attachment, base64: bytesToBase64(new Uint8Array(4096).fill(7)) };
    const eml = buildEml({ ...base, attachments: [big] });
    const part = eml.slice(eml.indexOf('Content-Disposition: attachment'));
    const payload = part.slice(part.indexOf('\r\n\r\n') + 4).split('\r\n--')[0];
    const lines = payload.split('\r\n');
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(76);
  });

  it('skips the multipart wrapper when there is nothing to attach', () => {
    const eml = buildEml(base);
    expect(eml).not.toContain('multipart/mixed');
    expect(eml).not.toContain('----=_TEST_BOUNDARY');
    expect(eml).toContain('Content-Type: text/plain; charset="UTF-8"');
  });

  it('strips a trailing semicolon from a Blob-style MIME type', () => {
    const eml = buildEml({
      ...base,
      attachments: [{ ...attachment, filename: 'a.csv', mime: 'text/csv;charset=utf-8;' }],
    });
    expect(eml).toContain('Content-Type: text/csv;charset=utf-8; name="a.csv"');
    expect(eml).not.toContain('utf-8;; name');
  });

  it('cannot be broken out of by a quote or newline in a filename', () => {
    const eml = buildEml({
      ...base,
      attachments: [{ ...attachment, filename: 'bad"\r\nX-Evil: 1.pdf' }],
    });
    expect(eml).toContain('filename="badX-Evil: 1.pdf"');
    expect(eml).not.toMatch(/^X-Evil/m);
  });

  it('generates a boundary that does not occur in the content', () => {
    const eml = buildEml({ ...base, boundary: null, attachments: [attachment] });
    const found = eml.match(/boundary="([^"]+)"/)?.[1];
    expect(found).toBeTruthy();
    // Twice as a delimiter, once as the close, once in the header.
    expect(eml.split(found).length - 1).toBe(4);
  });
});

/* ─────────────────────────── Header folding ─────────────────────────── */

describe('buildEml header folding', () => {
  const base = {
    from: { name: 'Acme Exports', address: 'ops@acme.test' },
    subject: 'Shipment documents',
    body: 'Total CBM: 0.18',
    date: new Date(2026, 7, 22, 14, 30, 0),
  };

  /** Every header line, with the continuation lines kept separate. */
  const headerLines = (eml) => splitEml(eml).headers.split('\r\n');

  /** Undo the folding the way RFC 5322 says a parser must: delete the CRLF only. */
  const unfold = (eml) => splitEml(eml).headers.replace(/\r\n(?=[ \t])/g, '');

  const many = (n, prefix = 'accounts-payable') =>
    Array.from({ length: n }, (_, i) => `${prefix}-${i}@buyer-corporation.example`);

  it('keeps every header line inside the 998-character hard limit', () => {
    /* The realistic trigger: `parseRecipients` accepts a column pasted out of a
       spreadsheet, so a 30-address `To:` is an ordinary use of this app — and
       unfolded it is a ~1200 character line, which a relay may reject or cut. */
    const eml = buildEml({ ...base, to: many(30) });
    const raw = `To: ${many(30).join(', ')}`;
    expect(raw.length).toBeGreaterThan(998);

    for (const line of headerLines(eml)) expect(line.length).toBeLessThanOrEqual(998);
  });

  it('folds at the recommended width too, not just the hard limit', () => {
    const eml = buildEml({ ...base, to: many(30) });
    // 78 is a SHOULD, so allow the unsplittable-atom case; no line should be far past it.
    for (const line of headerLines(eml)) expect(line.length).toBeLessThanOrEqual(100);
  });

  it('continues folded lines with whitespace, which is what makes them legal', () => {
    const eml = buildEml({ ...base, to: many(30) });
    const lines = headerLines(eml);
    const start = lines.findIndex((l) => l.startsWith('To: '));
    expect(lines[start + 1]).toMatch(/^ \S/);
  });

  it('unfolds back to exactly the addresses it was given', () => {
    const to = many(30);
    const eml = buildEml({ ...base, to });
    expect(unfold(eml)).toContain(`To: ${to.join(', ')}`);
  });

  it('breaks after the comma, never inside an address', () => {
    const eml = buildEml({ ...base, to: many(30) });
    /* An addr-spec that gains whitespace is a different address, and one that gains a
       fold is two broken ones. Every continuation must therefore begin a new
       address, i.e. the line before it ends in a comma. */
    const lines = headerLines(eml);
    lines.forEach((line, i) => {
      if (i > 0 && /^[ \t]/.test(line) && lines[i - 1].startsWith('To')) {
        expect(lines[i - 1].endsWith(',')).toBe(true);
      }
    });
  });

  it('folds Cc as well as To', () => {
    const cc = many(30, 'cc');
    const eml = buildEml({ ...base, to: ['buyer@example.com'], cc });
    for (const line of headerLines(eml)) expect(line.length).toBeLessThanOrEqual(998);
    expect(unfold(eml)).toContain(`Cc: ${cc.join(', ')}`);
  });

  it('leaves a short header on one line', () => {
    const eml = buildEml({ ...base, to: ['buyer@example.com'], cc: ['agent@example.com'] });
    const { headers } = splitEml(eml);
    expect(headers).toContain('To: buyer@example.com\r\n');
    expect(headers).not.toMatch(/^To:.*\r\n /m);
  });

  it('folds a very long ASCII subject and unfolds to the same text', () => {
    const subject = Array.from({ length: 60 }, (_, i) => `Consignment-${i}`).join(' ');
    const eml = buildEml({ ...base, to: ['buyer@example.com'], subject });
    for (const line of headerLines(eml)) expect(line.length).toBeLessThanOrEqual(998);
    expect(unfold(eml)).toContain(`Subject: ${subject}`);
  });

  it('does not re-fold an encoded subject, which would corrupt its words', () => {
    /* `encodeHeaderWord` already folds between encoded-words. Folding again on a
       space would put whitespace *inside* a word, where it decodes as content. */
    const subject = `Emballage — ${'überlange Beschreibung '.repeat(12)}`;
    const eml = buildEml({ ...base, to: ['buyer@example.com'], subject });
    const { headers } = splitEml(eml);

    for (const line of headers.split('\r\n')) expect(line.length).toBeLessThanOrEqual(998);
    // Every encoded-word survives intact: no `?=` orphaned onto a continuation.
    const words = headers.match(/=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/g) || [];
    expect(words.length).toBeGreaterThan(1);
    expect(headers).not.toMatch(/=\?UTF-8\?B\?[A-Za-z0-9+/=]*\r\n/);
  });

  it('never emits a raw non-ASCII byte in the header block', () => {
    const eml = buildEml({
      ...base,
      to: [{ name: 'Müller Handels GmbH', address: 'einkauf@mueller.example' }],
      subject: 'Packliste — Lieferung für Müller',
    });
    expect(nonAscii(splitEml(eml).headers)).toEqual([]);
  });
});

/* ──────────────────── Attachment filenames (RFC 2231) ──────────────────── */

describe('buildEml attachment filenames', () => {
  const base = {
    to: ['buyer@example.com'],
    subject: 'Shipment documents',
    body: 'Total CBM: 0.18',
    date: new Date(2026, 7, 22, 14, 30, 0),
    boundary: '----=_TEST_BOUNDARY',
  };

  const withName = (filename) =>
    buildEml({
      ...base,
      attachments: [
        {
          filename,
          mime: 'application/pdf',
          base64: bytesToBase64(new TextEncoder().encode('%PDF-1.3 pretend document')),
        },
      ],
    });

  it('leaves a plain ASCII filename in the quoted form alone', () => {
    const eml = withName('packing-list_PO-2026-014_2026-08-22.pdf');
    expect(eml).toContain(
      'Content-Disposition: attachment; filename="packing-list_PO-2026-014_2026-08-22.pdf"'
    );
    // Nothing to escape, so no extended parameter is added.
    expect(eml).not.toContain("filename*=UTF-8''");
  });

  it('adds an RFC 2231 parameter for a non-ASCII filename', () => {
    /* Reachable, not theoretical: `exportFileName` builds the filename from the
       user-typed PO number and strips only the characters Windows forbids in a path,
       so a Turkish or German reference survives into the header — where raw 8-bit
       bytes are illegal and arrive as mojibake or as a nameless attachment. */
    const eml = withName('packing-list_TEKLİF-Ünal_2026-08-22.pdf');

    expect(eml).toContain(
      "filename*=UTF-8''packing-list_TEKL%C4%B0F-%C3%9Cnal_2026-08-22.pdf"
    );
    // And an ASCII fallback for clients that predate the extension.
    expect(eml).toContain('filename="packing-list_TEKL_F-_nal_2026-08-22.pdf"');
  });

  it('keeps the whole header block 7-bit when a filename is not', () => {
    const eml = withName('包装明細_2026-08-22.pdf');
    expect(nonAscii(eml)).toEqual([]);
  });

  it('decodes the extended parameter back to the original filename', () => {
    const original = 'facture_Café-Ámsterdam_2026-08-22.pdf';
    const eml = withName(original);
    const encoded = eml.match(/filename\*=UTF-8''(\S+)/)?.[1];
    expect(decodeURIComponent(encoded)).toBe(original);
  });

  it('escapes the characters RFC 2231 gives its own meaning to', () => {
    const eml = withName("packing (list)*draft'1_Ü.pdf");
    const encoded = eml.match(/filename\*=UTF-8''(\S+)/)?.[1];
    // `*` marks a parameter as extended; leaving it raw in the value is the ambiguity.
    expect(encoded).not.toMatch(/[()*']/);
    expect(decodeURIComponent(encoded)).toBe("packing (list)*draft'1_Ü.pdf");
  });

  it('strips a semicolon, which would end the parameter early', () => {
    const eml = withName('a;filename="evil.exe.pdf');
    expect(eml).toContain('Content-Disposition: attachment; filename="afilename=evil.exe.pdf"');
    expect(eml.match(/Content-Disposition:/g)).toHaveLength(1);
  });

  it('falls back to a name rather than emit an empty one', () => {
    expect(withName('')).toContain('filename="attachment"');
    expect(withName('   ')).toContain('filename="attachment"');
  });
});

describe('emlFileName', () => {
  it('is the subject, sanitised for the filesystem', () => {
    expect(emlFileName('Packing List — PO/9 : draft')).toBe('Packing List — PO-9 - draft.eml');
  });

  it('falls back rather than producing a bare extension', () => {
    expect(emlFileName('')).toBe('message.eml');
    expect(emlFileName('///')).toBe('---.eml');
  });
});

describe('emlNote', () => {
  /* The note is the only place the user is told that a client may swallow the
     attachment, so what it must not do is stay silent about it. */
  it('warns that new Outlook may drop the attachment, and points at the recovery', () => {
    const note = emlNote(1);
    expect(note).toContain('New Outlook');
    expect(note).toContain('refuses the attachment');
    expect(note).toContain('attach it by hand');
  });

  it('agrees with itself about how many files there are', () => {
    expect(emlNote(1)).toContain('download the document here and attach it by hand');
    expect(emlNote(3)).toContain('download the documents here and attach them by hand');
  });

  it('spends no words on a lost attachment when there is no attachment to lose', () => {
    const note = emlNote(0);
    expect(note).not.toContain('New Outlook');
    expect(note).not.toContain('attach');
    // But still says what the file does, which is the part that always applies.
    expect(note).toContain('Classic Outlook opens it ready to send');
  });

  it('treats a missing count as none rather than printing it', () => {
    expect(emlNote()).toBe(emlNote(0));
    expect(emlNote()).not.toContain('undefined');
  });

  it('never promises plain "Outlook", which now means the client that fails', () => {
    /* The wording this replaced said "Outlook opens it ready to send" — true of the
       classic client, false of the one Windows 11 ships by default. So every mention
       must carry a qualifier: count them and require the totals to agree, which an
       unqualified mention at the start of a sentence would break. */
    for (const count of [0, 1, 2]) {
      const note = emlNote(count);
      const all = [...note.matchAll(/Outlook/g)];
      const qualified = [...note.matchAll(/(Classic|New) Outlook/g)];
      expect(all.length).toBeGreaterThan(0);
      expect(qualified.length).toBe(all.length);
    }
  });

  it('still tells Apple Mail and Thunderbird users how to send it on', () => {
    for (const count of [0, 2]) {
      expect(emlNote(count)).toContain('Apple Mail');
      expect(emlNote(count)).toContain('Edit as new');
    }
  });
});

/* ─────────────────────── Blob → attachment plumbing ─────────────────────── */
describe('blobToBase64 / artifactsToParts', () => {
  it('reads a Blob as base64', async () => {
    expect(await blobToBase64(new Blob(['Hello, world']))).toBe('SGVsbG8sIHdvcmxk');
  });

  it('turns export artifacts into MIME parts', async () => {
    const parts = await artifactsToParts([
      { filename: 'a.pdf', mime: 'application/pdf', blob: new Blob(['one']) },
      { filename: 'b.xlsx', mime: null, blob: new Blob(['two'], { type: 'application/x-test' }) },
    ]);

    expect(parts.map((p) => p.filename)).toEqual(['a.pdf', 'b.xlsx']);
    expect(parts[0].mime).toBe('application/pdf');
    // Falls back to the Blob's own type when the artifact does not name one.
    expect(parts[1].mime).toBe('application/x-test');
    expect(parts[0].base64).toBe(bytesToBase64(new TextEncoder().encode('one')));
  });
});

/* ────────────────────────── Capability detection ────────────────────────── */

describe('shareCapabilities', () => {
  const file = () => new File(['x'], 'a.pdf', { type: 'application/pdf' });

  it('reports no file sharing when the API is absent', () => {
    vi.stubGlobal('navigator', {});
    expect(shareCapabilities({ files: [file()] }).shareFiles).toBe(false);
  });

  it('asks canShare about the actual files', () => {
    const canShare = vi.fn(() => true);
    vi.stubGlobal('navigator', { share: vi.fn(), canShare });
    const files = [file()];

    expect(shareCapabilities({ files }).shareFiles).toBe(true);
    expect(canShare).toHaveBeenCalledWith({ files });
  });

  it('believes canShare when it says no', () => {
    vi.stubGlobal('navigator', { share: vi.fn(), canShare: () => false });
    expect(shareCapabilities({ files: [file()] }).shareFiles).toBe(false);
  });

  it('treats a throwing canShare as unsupported rather than crashing', () => {
    vi.stubGlobal('navigator', {
      share: vi.fn(),
      canShare: () => {
        throw new TypeError('nope');
      },
    });
    expect(shareCapabilities({ files: [file()] }).shareFiles).toBe(false);
  });

  it('does not claim file sharing with no files to check', () => {
    vi.stubGlobal('navigator', { share: vi.fn(), canShare: () => true });
    expect(shareCapabilities({ files: [] }).shareFiles).toBe(false);
    expect(shareCapabilities({ files: [] }).shareText).toBe(true);
  });
});

describe('pickDeliveryMethod', () => {
  const pick = (opts, shareFiles = false) => pickDeliveryMethod({ shareFiles }, opts);

  it('uses the share sheet on a phone, the only route there that attaches the file', () => {
    expect(pick({ touch: true }, true)).toBe('share');
    expect(pick({ touch: true, hasAttachments: false }, true)).toBe('mailto');
    expect(pick({ touch: false }, true)).toBe('mailto');
  });

  it('opens the service the sender’s address belongs to, never a download', () => {
    expect(pick({ sender: 'me@gmail.com' })).toBe('gmail');
    expect(pick({ sender: 'me@Hotmail.com' })).toBe('outlookLive');
    expect(pick({ sender: 'sales@acme.example' })).toBe('mailto');
    expect(pick({})).toBe('mailto');
  });

  it('remembers what was used last, while it is still possible', () => {
    expect(pick({ last: 'outlook', sender: 'me@gmail.com', touch: true }, true)).toBe('outlook');
    expect(pick({ last: 'share' }, false)).toBe('mailto');
    expect(pick({ last: 'fax' })).toBe('mailto');
  });
});

describe('buildComposeUrl', () => {
  const message = {
    to: ['a@x.com', 'b@y.com'], cc: ['boss@z.com'], subject: 'PO & Müller 100%', body: 'Dear Anna,\n\nTotal = 5 + 1',
  };
  const read = (url) => {
    const u = new URL(url);
    return { at: u.origin + u.pathname, ...Object.fromEntries(u.searchParams) };
  };

  it('fills in every field for Gmail', () => {
    expect(read(buildComposeUrl('gmail', message).url)).toEqual({
      at: 'https://mail.google.com/mail/', view: 'cm', fs: '1',
      to: 'a@x.com,b@y.com', cc: 'boss@z.com', su: message.subject, body: message.body,
    });
  });

  it.each([
    ['outlook', 'https://outlook.office.com/mail/deeplink/compose'],
    ['outlookLive', 'https://outlook.live.com/mail/0/deeplink/compose'],
  ])('fills in every field for %s', (service, at) => {
    expect(read(buildComposeUrl(service, message).url)).toEqual({
      at, to: 'a@x.com,b@y.com', cc: 'boss@z.com', subject: message.subject, body: message.body,
    });
  });

  it('gives Gmail the longer message it can take', () => {
    const body = 'A line of figures\n'.repeat(180);
    expect(buildComposeUrl('gmail', { ...message, body }).truncated).toBe(false);
    expect(buildComposeUrl('outlook', { ...message, body })).toMatchObject({ truncated: true, dropped: [] });
    expect(buildComposeUrl('gmail', { ...message, body: body.repeat(5) }).length).toBeLessThanOrEqual(6000);
  });

  it('promises an attachment only when there is one', () => {
    const body = 'figures\n'.repeat(500);
    expect(buildComposeUrl('outlook', { ...message, body }).body).toContain('attached document');
    expect(buildComposeUrl('outlook', { ...message, body, attached: false }).body).not.toContain('attach');
    expect(mailtoNote(true, [], false)).not.toContain('attach');
  });

  it('can shorten a message full of emoji without breaking one in half', () => {
    for (let pad = 0; pad < 4; pad++) {
      const body = 'x'.repeat(pad) + '📦'.repeat(2000);
      expect(() => buildComposeUrl('mailto', { to: ['a@x.com'], body })).not.toThrow();
    }
  });
});

/* ───────────────────────────── navigator.share ───────────────────────────── */

describe('shareFiles', () => {
  const files = [new File(['x'], 'a.pdf', { type: 'application/pdf' })];

  it('passes the files, title and text through', async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { share, canShare: () => true });

    const result = await shareFiles({ files, title: 'Subject', text: 'Body' });
    expect(result).toEqual({ ok: true, cancelled: false, error: null });
    expect(share).toHaveBeenCalledWith({ files, title: 'Subject', text: 'Body' });
  });

  it('treats AbortError as a finished interaction, not a failure', async () => {
    const err = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    vi.stubGlobal('navigator', { share: vi.fn(async () => { throw err; }) });

    const result = await shareFiles({ files });
    // Cancelled, no error surfaced — the caller must not fall through and download.
    expect(result).toEqual({ ok: false, cancelled: true, error: null });
  });

  it('reports NotAllowedError so the caller can fall through', async () => {
    const err = Object.assign(new Error('gesture'), { name: 'NotAllowedError' });
    vi.stubGlobal('navigator', { share: vi.fn(async () => { throw err; }) });

    const result = await shareFiles({ files });
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(false);
    expect(result.error?.name).toBe('NotAllowedError');
  });

  it('wraps a non-Error rejection', async () => {
    vi.stubGlobal('navigator', { share: vi.fn(async () => { throw 'string thrown'; }) });
    const result = await shareFiles({ files });
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error.message).toBe('string thrown');
  });
});

/* ─────────────────────────────── Clipboard ─────────────────────────────── */

describe('copyText', () => {
  it('uses the async Clipboard API when it works', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    expect(await copyText('summary')).toEqual({ ok: true, method: 'clipboard' });
    expect(writeText).toHaveBeenCalledWith('summary');
  });

  it('falls back to execCommand when the Clipboard API is denied', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) },
    });

    const area = { setAttribute: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn(), style: {} };
    const execCommand = vi.fn(() => true);
    vi.stubGlobal('document', {
      createElement: () => area,
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
      execCommand,
    });

    expect(await copyText('summary')).toEqual({ ok: true, method: 'execCommand' });
    expect(area.value).toBe('summary');
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('reports failure rather than throwing when nothing is available', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', undefined);
    expect(await copyText('summary')).toEqual({ ok: false, method: null });
  });

  it('removes the scratch textarea even when the copy fails', async () => {
    vi.stubGlobal('navigator', {});
    const removeChild = vi.fn();
    vi.stubGlobal('document', {
      createElement: () => ({
        setAttribute: vi.fn(),
        select: () => {
          throw new Error('cannot select');
        },
        setSelectionRange: vi.fn(),
        style: {},
      }),
      body: { appendChild: vi.fn(), removeChild },
      execCommand: vi.fn(),
    });

    expect(await copyText('x')).toEqual({ ok: false, method: null });
    expect(removeChild).toHaveBeenCalled();
  });
});

describe('figures in the message', () => {
  it('are rounded for reading, not raw spreadsheet values', () => {
    const body = buildMailBody({
      totalsPairs: [['Total CBM', 2.69664425], ['Net Weight (kg)', 498], ['Gross Weight (kg)', 12567.6], ['Total Pieces', 716]],
      records: [{ idx: 1, name: 'Tea', quantity: 14, packSize: 24, cbmTotal: 0.57664425, grossTotal: 101.5 }],
    });
    expect(body).toContain('Total CBM: 2.70');
    expect(body).toContain('Net Weight (kg): 498.00');
    expect(body).toContain('Gross Weight (kg): 12,567.60');
    expect(body).toContain('Total Pieces: 716');
    expect(body).toContain('0.5766 m³ · 101.50 kg gross');
  });
});
