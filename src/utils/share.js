/**
 * Email and share, with no backend.
 *
 * The app has no server, no mail relay and no API key, and adding one for the sake
 * of "Send" would mean routing a customer's commercial invoice through a third
 * party. Everything here therefore hands the message to software the user already
 * has, and it degrades in three tiers, chosen automatically:
 *
 *   1. `navigator.share({ files })` — mobile and Safari pass the PDF straight to
 *      Gmail, Mail or WhatsApp. Best experience by far, but only exists on a secure
 *      origin, only on some platforms, and only for file types the OS accepts.
 *   2. **`.eml` download** — a complete RFC 5322 message with the PDF as a base64
 *      MIME part. Opening it launches Outlook, Apple Mail or Thunderbird *with the
 *      attachment already attached*. This is the desktop primary.
 *   3. **`mailto:` draft + a PDF download** — universal. The body is capped because
 *      the OS mailto handler, not the browser, imposes a URL length limit, and the
 *      user attaches the downloaded file themselves. One manual step, but it works
 *      on a locked-down machine with webmail.
 *
 * And underneath all three, `copyText` — plain text on the clipboard pastes into
 * Gmail web and Outlook Web, which neither of the first two tiers can reach.
 *
 * The whole module is pure and synchronous apart from the three functions that
 * actually talk to a browser API, which keeps it testable without a DOM.
 */
import { fmtCBM } from './calculations';
import { fmtNum } from './freight';

/* ────────────────────────────── Recipients ────────────────────────────── */

/**
 * Deliberately liberal address check.
 *
 * Not RFC 5322 — a complete implementation of that grammar accepts things no mail
 * provider will, and rejecting a valid-but-unusual address is a worse failure here
 * than accepting a typo the mail client will bounce. It catches the mistakes people
 * actually make: no `@`, no dot in the domain, a stray space, a trailing comma.
 */
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;

/** @returns {boolean} Whether one address looks deliverable. */
export const isValidEmail = (value) => EMAIL_RE.test(String(value ?? '').trim());

/**
 * Split a recipient field into good and bad addresses.
 *
 * Accepts commas, semicolons and newlines as separators, because people paste from
 * Outlook (semicolons), from a spreadsheet column (newlines) and from Gmail
 * (commas), and being strict about which would only ever produce a false error.
 *
 * @param {string} value
 * @returns {{valid: string[], invalid: string[], all: string[]}}
 */
export const parseRecipients = (value) => {
  const parts = String(value ?? '')
    .split(/[,;\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const valid = [];
  const invalid = [];
  const seen = new Set();
  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue; // Cc'ing someone twice is never intended.
    seen.add(key);
    (isValidEmail(part) ? valid : invalid).push(part);
  }
  return { valid, invalid, all: [...valid, ...invalid] };
};

/* ──────────────────────────── Capabilities ──────────────────────────── */

/** Wrap a Blob as a File, which is what `navigator.share` requires. */
const toFile = ({ blob, filename, mime }) => {
  if (typeof File === 'undefined') return null;
  try {
    return new File([blob], filename, { type: mime || blob?.type || 'application/octet-stream' });
  } catch {
    return null;
  }
};

/**
 * Convert export artifacts to `File`s, dropping any the platform cannot construct.
 *
 * @param {Array<{filename: string, blob: Blob, mime: string}>} artifacts
 * @returns {File[]}
 */
export const artifactsToFiles = (artifacts = []) => artifacts.map(toFile).filter(Boolean);

/**
 * What this browser can actually do.
 *
 * Feature-detected on every call rather than cached at module load: a page can be
 * loaded before a permission is granted, and `navigator.canShare` for *these
 * specific files* is the only question worth asking — Web Share Level 2 rejects
 * file types the OS has no handler for, so a bare `'share' in navigator` check
 * would promise a tier that then fails.
 *
 * @param {object} [opts]
 * @param {File[]} [opts.files] - The files that would be shared.
 * @returns {{shareFiles: boolean, shareText: boolean, clipboard: boolean,
 *   secureContext: boolean}}
 */
export const shareCapabilities = ({ files = [] } = {}) => {
  const nav = typeof navigator === 'undefined' ? null : navigator;
  const secureContext = typeof window !== 'undefined' ? window.isSecureContext !== false : true;

  let shareFiles = false;
  if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && files.length) {
    try {
      shareFiles = nav.canShare({ files });
    } catch {
      shareFiles = false;
    }
  }

  return {
    shareFiles,
    shareText: Boolean(nav && typeof nav.share === 'function'),
    clipboard: Boolean(
      (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') ||
        (typeof document !== 'undefined' && typeof document.execCommand === 'function')
    ),
    secureContext,
  };
};

/**
 * The ways to send, in the order they are offered.
 *
 * `direct` ones open a message that is already written: address, subject and text go in
 * a link. No link can carry a file — browsers and mail services both forbid it — so the
 * document is downloaded beside it for the user to drop in. `share` and `eml` are the
 * two that do carry the file.
 */
export const DELIVERY_METHODS = [
  { key: 'share', label: 'Share', action: 'Share', hint: 'Passes the PDF to an app on this device' },
  { key: 'gmail', label: 'Gmail', action: 'Open Gmail', hint: 'Opens in your browser', direct: true },
  { key: 'outlook', label: 'Outlook', action: 'Open Outlook', hint: 'Work or school account, in your browser', direct: true },
  { key: 'outlookLive', label: 'Outlook.com', action: 'Open Outlook.com', hint: 'Personal account, in your browser', direct: true },
  { key: 'mailto', label: 'Mail app', action: 'Open mail app', hint: 'Outlook, Apple Mail or another app on this device', direct: true },
  { key: 'eml', label: 'Draft file', action: 'Download draft file', hint: 'A file to open in classic Outlook, PDF already inside' },
];

export const isDirect = (key) => Boolean(DELIVERY_METHODS.find((m) => m.key === key)?.direct);

/** Guess the mail service from the sender's own address. */
const serviceFor = (email) => {
  const domain = String(email || '').toLowerCase().split('@')[1] || '';
  if (/^(gmail|googlemail)\.com$/.test(domain)) return 'gmail';
  if (/^(outlook|hotmail|live|msn)\./.test(domain)) return 'outlookLive';
  // A company domain could be on either service, but the device's own app knows which.
  return 'mailto';
};

/**
 * Which way to send, until the user says otherwise.
 *
 * What they used last wins. After that, the share sheet on a phone — the only route there
 * that attaches the file — and on a computer whichever service their address points to.
 *
 * @param {{shareFiles?: boolean}} caps
 * @param {object} [opts]
 * @param {boolean} [opts.hasAttachments=true]
 * @param {string|null} [opts.last] - The method used last time.
 * @param {boolean} [opts.touch] - A phone or tablet.
 * @param {string} [opts.sender] - The sender's address.
 */
export const pickDeliveryMethod = (
  caps,
  { hasAttachments = true, last = null, touch = false, sender = '' } = {}
) => {
  const canShare = Boolean(caps?.shareFiles) && hasAttachments;
  const known = DELIVERY_METHODS.some((m) => m.key === last);
  if (known && (last !== 'share' || canShare)) return last;
  if (canShare && touch) return 'share';
  return serviceFor(sender);
};

/* ───────────────────────────── Message text ───────────────────────────── */

/** `Packing List — PO-2026-014 — 2026-08-22`, em dashes and all. */
export const buildSubject = ({ docLabel = 'Shipment documents', reference = '', date = '' } = {}) =>
  [docLabel, String(reference || '').trim(), String(date || '').trim()].filter(Boolean).join(' — ');

/** A `Label: value` line, or nothing when the value is empty. */
const line = (label, value) => {
  const v = value === null || value === undefined ? '' : String(value).trim();
  return v ? `${label}: ${v}` : null;
};

/** How many item lines the body lists before it summarises the rest. */
export const MAIL_BODY_ITEM_LIMIT = 20;

/** Spreadsheets carry raw figures; a person reading 2.69664425 m³ in a mail should not. */
const TOTALS_FORMAT = {
  'Total CBM': fmtCBM,
  'Net Weight (kg)': (v) => fmtNum(v),
  'Gross Weight (kg)': (v) => fmtNum(v),
};

/** `a`, `a and b`, `a, b and c`. */
const listPhrase = (items) => {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
};

/**
 * A readable plain-text summary of the shipment.
 *
 * Plain text with no column alignment on purpose: mail clients render bodies in a
 * proportional font, so space-padded columns that look like a table in the composer
 * arrive as ragged nonsense. `Label: value` survives every client, every width and
 * every quote level.
 *
 * The figures come off the export context, never recomputed — the email and the
 * attached PDF must agree, and the only way to guarantee that is to read the same
 * object the renderer read.
 *
 * @param {object} ctx - A `buildExportContext` result.
 * @param {object} [opts]
 * @param {string[]} [opts.documentLabels] - What is attached, named in the intro.
 * @param {number} [opts.itemLimit]
 * @returns {string}
 */
export const buildMailBody = (ctx, { documentLabels = [], itemLimit = MAIL_BODY_ITEM_LIMIT } = {}) => {
  const meta = ctx?.meta || {};
  const records = ctx?.records || [];
  const consigneeName = ctx?.consignee?.name?.trim();
  const attached = documentLabels.filter(Boolean);

  const reference = String(meta.poNumber || '').trim();
  const blocks = [];

  /* ── Greeting and intro ── */
  blocks.push(consigneeName ? `Dear ${consigneeName},` : 'Dear Sir or Madam,');
  blocks.push(
    [
      attached.length ? `Please find attached the ${listPhrase(attached)}` : 'Please find the shipment details',
      reference ? ` for ${reference}` : '',
      '. A summary follows for reference.',
    ].join('')
  );

  /* ── Shipment block ── */
  const shipment = [
    line('Reference', reference),
    line('Invoice No.', meta.invoiceNo),
    line('Incoterm', meta.incoterm),
    line('Port of loading', meta.portOfLoading),
    line('Port of discharge', meta.portOfDischarge),
    line('Vessel / flight', meta.vesselFlight),
  ].filter(Boolean);
  if (shipment.length) blocks.push(['SHIPMENT', ...shipment].join('\n'));

  /* ── Totals, straight off the same pairs the documents print ── */
  const totals = (ctx?.totalsPairs || [])
    .map(([label, value]) => line(label, TOTALS_FORMAT[label]?.(value) ?? value))
    .filter(Boolean);
  if (totals.length) blocks.push(['TOTALS', ...totals].join('\n'));

  /* ── Freight: the billed figure and why, which is the number that gets queried ── */
  const freight = ctx?.freight;
  if (freight) {
    const rows = [
      line('Freight mode', freight.modeLabel),
      line('Chargeable basis', freight.basis === 'volumetric' ? 'Volumetric / volume' : 'Gross weight'),
      line('Billed chargeable', ctx?.billed?.display),
    ].filter(Boolean);

    const plan = freight.containerPlan;
    if (plan?.applicable) {
      rows.push(
        `Container plan: ${plan.count} × ${plan.container?.label ?? 'container'} (limited by ${plan.limitedBy})`
      );
    } else {
      rows.push('Container plan: LCL / loose cargo');
    }
    blocks.push(['FREIGHT', ...rows].join('\n'));
  }

  /* ── Items, capped ── */
  if (records.length) {
    const shown = records.slice(0, Math.max(0, itemLimit));
    const rows = shown.map((r) => {
      const bits = [
        r.dimsLabel,
        r.cbmTotal ? `${fmtCBM(r.cbmTotal)} m³` : null,
        r.grossTotal ? `${fmtNum(r.grossTotal)} kg gross` : null,
      ].filter(Boolean);
      const qty = `${r.quantity} × ${r.packSize} pcs`;
      return `${r.idx}. ${r.name || 'Unnamed item'} — ${qty}${bits.length ? ` · ${bits.join(' · ')}` : ''}`;
    });

    const remaining = records.length - shown.length;
    /* Truncated rather than complete, because a 400-line shipment would blow past
       every mailto limit and make the body unreadable anyway. The count is always
       stated: a silently short list reads as the whole shipment. */
    if (remaining > 0) rows.push(`…and ${remaining} more item${remaining === 1 ? '' : 's'}`);
    blocks.push([`ITEMS (${records.length})`, ...rows].join('\n'));
  }

  if (meta.notes) blocks.push(['NOTES', String(meta.notes).trim()].join('\n'));

  /* ── Sign-off from the company profile ── */
  const company = ctx?.company;
  const signoff = ['Kind regards,', company?.name, [company?.phone, company?.email].filter(Boolean).join(' · ')]
    .filter(Boolean)
    .join('\n');
  blocks.push(signoff);

  return blocks.join('\n\n');
};

/* ─────────────────────────────── mailto: ─────────────────────────────── */

/**
 * Practical ceiling for a `mailto:` URL.
 *
 * The browser is not the constraint — Chrome will happily build a megabyte-long
 * URL. The constraint is the OS handing the URL to the mail client: Windows passes
 * it through a command line capped near 2048 characters and silently truncates or
 * drops it beyond that, which produces a draft with half a body and no error. 1900
 * leaves room for the scheme, the recipients and the encoded subject.
 */
export const MAILTO_MAX_LENGTH = 1900;

/** Appended when the body had to be cut, so a short summary is never mistaken for the whole one. */
export const MAILTO_TRUNCATION_NOTICE =
  '\n\n[Summary shortened to fit your mail app. The full figures are in the attached document.]';
const TRUNCATION_NOTICE_NO_FILE = '\n\n[Summary shortened to fit the message.]';

/** Percent-encode one address, leaving the `,` that separates a list alone. */
const encodeAddressList = (addresses) => addresses.map((a) => encodeURIComponent(a)).join(',');

/**
 * How each direct route writes its link.
 *
 * `maxLength` is the whole URL. Gmail answers up to about 8,000 characters and refuses
 * 12,000, and being signed out wraps the link inside another, hence the margin. Outlook
 * on the web passes a long link through its sign-in page, where only short ones came out
 * the other side in testing.
 */
const COMPOSE = {
  mailto: {
    maxLength: MAILTO_MAX_LENGTH,
    base: (to) => `mailto:${to}`,
    fields: { cc: 'cc', subject: 'subject', body: 'body' },
    /* RFC 6068 requires CRLF for a line break in the body. A bare `%0A` is what
       `encodeURIComponent` produces from a JS newline, and Outlook renders the
       whole body as one run-on line when it gets one. */
    newline: '\r\n',
  },
  gmail: {
    maxLength: 6000,
    base: (to) => `https://mail.google.com/mail/?view=cm&fs=1&to=${to}`,
    fields: { cc: 'cc', subject: 'su', body: 'body' },
    newline: '\n',
  },
  outlook: {
    maxLength: MAILTO_MAX_LENGTH,
    base: (to) => `https://outlook.office.com/mail/deeplink/compose?to=${to}`,
    fields: { cc: 'cc', subject: 'subject', body: 'body' },
    newline: '\n',
  },
  outlookLive: {
    maxLength: MAILTO_MAX_LENGTH,
    base: (to) => `https://outlook.live.com/mail/0/deeplink/compose?to=${to}`,
    fields: { cc: 'cc', subject: 'subject', body: 'body' },
    newline: '\n',
  },
};

/**
 * Build the link that opens a written message, shortening the body until it fits.
 *
 * @param {'mailto'|'gmail'|'outlook'|'outlookLive'} service
 * @param {object} args
 * @param {string[]} [args.to]
 * @param {string[]} [args.cc]
 * @param {string} [args.subject]
 * @param {string} [args.body]
 * @param {number} [args.maxLength]
 * @param {boolean} [args.attached=true] - Whether a document goes with it, which decides
 *   what a shortened message may promise.
 * @returns {{url: string, truncated: boolean, length: number, body: string,
 *   dropped: string[]}} `dropped` names the fields shed to make the cap, in the
 *   order they were given up: `'body'`, then `'subject'`, then `'cc'`.
 */
export const buildComposeUrl = (
  service,
  { to = [], cc = [], subject = '', body = '', maxLength, attached = true } = {}
) => {
  const { base, fields, newline, maxLength: serviceMax } = COMPOSE[service];
  const cap = maxLength ?? serviceMax;
  const notice = attached ? MAILTO_TRUNCATION_NOTICE : TRUNCATION_NOTICE_NO_FILE;

  const build = (text, { withSubject = true, withCc = true } = {}) => {
    const params = [];
    if (cc.length && withCc) params.push(`${fields.cc}=${encodeAddressList(cc)}`);
    if (subject && withSubject) params.push(`${fields.subject}=${encodeURIComponent(subject)}`);
    if (text) {
      params.push(`${fields.body}=${encodeURIComponent(text.replace(/\r\n?|\n/g, newline))}`);
    }
    const start = base(encodeAddressList(to));
    return params.length ? `${start}${start.includes('?') ? '&' : '?'}${params.join('&')}` : start;
  };

  const full = build(body);
  if (full.length <= cap) {
    return { url: full, truncated: false, length: full.length, body, dropped: [] };
  }

  /* Binary search on the character count. Encoding is not a fixed ratio — one
     newline costs six characters, a plain letter one — so the only reliable way to
     hit a URL budget is to measure the encoded result. ~11 iterations for any
     realistic body. */
  let low = 0;
  let high = body.length;
  let best = '';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    // Never between the two halves of an emoji: half of one cannot be encoded at all.
    const start = body.slice(0, mid).replace(/[\uD800-\uDBFF]$/, '');
    const candidate = `${start}${notice}`;
    if (build(candidate).length <= cap) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  /* Cut back to a line boundary so the body never ends mid-figure — "Gross Weight
     (kg): 14" is worse than stopping one line earlier. */
  const kept = best.slice(0, best.length - notice.length);
  const lastBreak = kept.lastIndexOf('\n');
  const trimmed = lastBreak > 0 ? kept.slice(0, lastBreak) : kept;
  const finalBody = `${trimmed}${notice}`;
  const url = build(finalBody);
  if (url.length <= cap) {
    /* Nothing is in `dropped`: the body was shortened, not given up, and `truncated`
       already says so. Overstating it here would have the UI tell the user a field
       vanished when it is sitting in front of them. */
    return { url, truncated: true, length: url.length, body: finalBody, dropped: [] };
  }

  /* An absurdly small budget — or a very long recipient list — can leave no room
     even for the notice. The cap is an invariant, so shed fields rather than return
     a URL the OS will silently cut: an empty draft addressed correctly is
     recoverable, half a truncated figure is not.

     The order is what the recipient can least afford to lose. The body goes first
     because the figures are also in the attachment. The subject next. Cc last, and
     only because a Cc that silently vanishes at the OS boundary is no better. `to`
     is never shed — a mailto with no recipient is not a smaller draft, it is a
     different one. */
  const fallbacks = [
    { opts: {}, dropped: ['body'] },
    { opts: { withSubject: false }, dropped: ['body', 'subject'] },
    { opts: { withSubject: false, withCc: false }, dropped: ['body', 'subject', 'cc'] },
  ];
  let last = null;
  for (const step of fallbacks) {
    const candidate = build('', step.opts);
    last = { url: candidate, truncated: true, length: candidate.length, body: '', dropped: step.dropped };
    if (candidate.length <= cap) return last;
  }

  /* Even `mailto:` plus the bare recipient list overruns. Nothing is left to shed
     that would not address the mail to the wrong people, so return it and report the
     length honestly — the caller can see it broke the cap. */
  return last;
};

/** A `mailto:` link. See `buildComposeUrl`. */
export const buildMailtoUrl = (args) => buildComposeUrl('mailto', args);

/** What each shed field is called in the user's words. Keep in step with the ladder above. */
const MAILTO_LOST = { body: 'the summary', subject: 'the subject line', cc: 'the Cc addresses' };

/**
 * Turn a `buildMailtoUrl` result into the sentence the user needs to read, or null.
 *
 * Lives here rather than in the modal because it is the wording *for* the ladder
 * directly above: whoever adds a field to `fallbacks` has to name it, and they will
 * see that they must. The user sees none of the shedding otherwise — the draft simply
 * opens with the Cc line they filled in sitting empty, which is the loss that matters,
 * since a colleague quietly not copied on a shipment is worse than a shortened summary.
 *
 * @param {boolean} truncated
 * @param {string[]} [dropped]
 * @returns {string|null}
 */
export const mailtoNote = (truncated, dropped, attached = true) => {
  const full = attached ? ' The full figures are in the attachment.' : '';
  if (!truncated) return null;
  const lost = (dropped || []).map((field) => MAILTO_LOST[field]).filter(Boolean);
  /* Empty means the body was shortened rather than given up — the text is in front of
     them, and MAILTO_TRUNCATION_NOTICE inside it already explains the cut. */
  if (!lost.length) {
    return `The summary was shortened: mail apps cap how much text a link can carry.${full}`;
  }
  return `Your mail app caps how long a link can be, so the draft opened without ${listPhrase(lost)}. Add ${lost.length > 1 ? 'them' : 'it'} before sending.${full}`;
};

/* ───────────────────────── RFC 5322 / MIME .eml ───────────────────────── */

const CRLF = '\r\n';

/** UTF-8 bytes of a string, without depending on Node's Buffer. */
const utf8Bytes = (text) => new TextEncoder().encode(text);

/**
 * Base64, chunked.
 *
 * `btoa(String.fromCharCode(...bytes))` is the obvious one-liner and it throws
 * `RangeError: Maximum call stack size exceeded` on a spread of more than ~100k
 * arguments — which a two-page PDF comfortably exceeds. 0x8000 per chunk is well
 * inside every engine's argument limit.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export const bytesToBase64 = (bytes) => {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
};

/** Wrap base64 to the 76-character lines RFC 2045 requires. */
const wrapBase64 = (b64, width = 76) => {
  const lines = [];
  for (let i = 0; i < b64.length; i += width) lines.push(b64.slice(i, i + width));
  return lines.join(CRLF);
};

/**
 * Quoted-printable encode a body.
 *
 * Chosen over base64 for the text part because it degrades legibly: a client that
 * mishandles the encoding still shows readable text, whereas a mishandled base64
 * part shows a wall of gibberish. The fiddly rules are all here —
 *
 *   - literal bytes are 33–60 and 62–126, i.e. printable ASCII except `=`;
 *   - space and tab are literal *except* immediately before a line break, where
 *     they must be encoded or a relay will strip them;
 *   - lines cap at 76 including the trailing soft-break `=`, and an `=XX` triplet
 *     must never be split across that break.
 *
 * @param {string} text
 * @returns {string}
 */
export const quotedPrintable = (text) => {
  const out = [];
  let current = '';

  const flush = (soft) => {
    out.push(soft ? `${current}=` : current);
    current = '';
  };

  /** Append one already-encoded token, soft-wrapping first if it would overflow. */
  const push = (token) => {
    if (current.length + token.length > 75) flush(true);
    current += token;
  };

  for (const rawLine of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const bytes = utf8Bytes(rawLine);
    for (let i = 0; i < bytes.length; i += 1) {
      const b = bytes[i];
      const isLast = i === bytes.length - 1;
      if ((b === 32 || b === 9) && isLast) {
        // Trailing whitespace must be encoded; relays trim it otherwise.
        push(`=${b.toString(16).toUpperCase().padStart(2, '0')}`);
      } else if (b === 32 || b === 9 || (b >= 33 && b <= 60) || (b >= 62 && b <= 126)) {
        push(String.fromCharCode(b));
      } else {
        push(`=${b.toString(16).toUpperCase().padStart(2, '0')}`);
      }
    }
    flush(false);
  }

  return out.join(CRLF);
};

/** Whether a string is plain 7-bit ASCII and needs no header encoding. */
const isAscii = (text) => !/[^\x20-\x7E]/.test(String(text ?? ''));

/**
 * RFC 2047 encoded-word for a header value that is not ASCII.
 *
 * Split across several encoded words because one is capped at 75 characters
 * including the `=?UTF-8?B?` and `?=` delimiters, and a header longer than that
 * must be folded. Splitting on the *base64* would corrupt multi-byte characters, so
 * the source is chunked into whole characters first and each chunk encoded
 * separately.
 */
const encodeHeaderWord = (text) => {
  const value = String(text ?? '');
  if (isAscii(value)) return value;

  /* 75 − len('=?UTF-8?B?') − len('?=') = 53 base64 chars, and base64 is only valid
     in multiples of 4, so 52 → 39 source bytes per word. */
  const maxBytes = 39;
  const words = [];
  let chunk = '';
  let chunkBytes = 0;

  for (const ch of value) {
    const size = utf8Bytes(ch).length;
    if (chunkBytes + size > maxBytes) {
      words.push(`=?UTF-8?B?${bytesToBase64(utf8Bytes(chunk))}?=`);
      chunk = '';
      chunkBytes = 0;
    }
    chunk += ch;
    chunkBytes += size;
  }
  if (chunk) words.push(`=?UTF-8?B?${bytesToBase64(utf8Bytes(chunk))}?=`);

  // Folded with CRLF + space: the continuation is what makes a long header legal.
  return words.join(`${CRLF} `);
};

/**
 * Format one address for a header.
 *
 * The display name may be encoded; the address itself never is — an encoded-word in
 * an addr-spec is illegal and clients will refuse the whole header.
 */
const formatAddress = (entry) => {
  if (typeof entry === 'string') return entry.trim();
  const address = String(entry?.address ?? '').trim();
  const name = String(entry?.name ?? '').trim();
  if (!name) return address;
  return `${isAscii(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : encodeHeaderWord(name)} <${address}>`;
};

/**
 * RFC 5322 recommends no more than 78 characters per header line and *hard-caps* a
 * line at 998. The recommendation is cosmetic; the cap is not — a relay is entitled
 * to reject or truncate a longer line.
 */
const HEADER_FOLD_WIDTH = 78;

/**
 * Fold a long header value onto continuation lines.
 *
 * The header this exists for is `To:`. `parseRecipients` deliberately accepts a
 * column pasted out of a spreadsheet, and thirty addresses is a nine-hundred
 * character line — one address away from illegal, and well past the point where
 * Outlook starts mangling it. Folding inserts CRLF followed by a space at a
 * separator the syntax already allows, and any parser unfolds it back to the
 * original by deleting the CRLF alone.
 *
 * Breaks are only ever made *between* the pieces passed in, so an addr-spec never
 * gains whitespace and an encoded-word is never split — both would be corrupt. A
 * single piece longer than the width goes on its own over-long line rather than
 * being cut in half, because there is no legal way to split an atom.
 *
 * @param {string} name - Header name, without the colon.
 * @param {string[]} pieces - Atomic values; never split.
 * @param {string} glue - `', '` for an address list, `' '` for words. Trailing
 *   whitespace is dropped — the separator stays on the line it terminates and the
 *   fold supplies the space.
 * @returns {string}
 */
const foldHeader = (name, pieces, glue) => {
  const trailing = glue.trimEnd();
  const start = `${name}:`;
  const lines = [];
  let line = start;

  pieces.forEach((piece, i) => {
    const chunk = i === pieces.length - 1 ? piece : `${piece}${trailing}`;
    if (line !== start && line.length + 1 + chunk.length > HEADER_FOLD_WIDTH) {
      lines.push(line);
      line = ` ${chunk}`;
    } else {
      line += ` ${chunk}`;
    }
  });

  lines.push(line);
  return lines.join(CRLF);
};

/** `Name: addr, addr` folded, or null when there is nobody to address. */
const addressHeader = (name, entries) => {
  const list = (entries || []).map(formatAddress).filter(Boolean);
  return list.length ? foldHeader(name, list, ', ') : null;
};

/** `Subject:` folded — unless `encodeHeaderWord` already folded it legally. */
const subjectHeader = (subject) => {
  const encoded = encodeHeaderWord(subject);
  /* A non-ASCII subject comes back pre-folded between its encoded-words, and those
     are the only breaks it may have: folding again would put whitespace inside a
     word, which decodes as part of the text. */
  if (encoded.includes(CRLF)) return `Subject: ${encoded}`;
  return foldHeader('Subject', encoded.split(' '), ' ');
};

/**
 * Percent-encode a value for an RFC 2231 extended parameter.
 *
 * `encodeURIComponent` leaves `!'()*-._~` alone, and `*` is the very character RFC
 * 2231 uses to mark a parameter as extended — leaving it raw inside the value is the
 * one ambiguity worth avoiding. `'` and the parens are escaped alongside it because
 * a decoder percent-decodes them back regardless, so over-escaping costs nothing.
 */
const rfc2231Escape = (text) =>
  encodeURIComponent(text).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );

/**
 * Split an attachment filename into the ASCII form and the exact form.
 *
 * MIME headers are 7-bit. A filename is not: `exportFileName` builds it from the
 * user-typed PO number and strips only the characters Windows forbids in a path, so
 * `packing-list_TEKLİF-2026_2026-08-23.pdf` is a filename this app really produces —
 * and those bytes in a header are illegal, arriving as mojibake or as an attachment
 * with no name at all.
 *
 * Also drops `"`, `\`, `;` and CR/LF, each of which ends or escapes a parameter and
 * would let a filename inject a header of its own.
 */
const filenameForms = (raw) => {
  const clean = String(raw || '')
    .replace(/["\\;\r\n]/g, '')
    .trim();
  const exact = clean || 'attachment';
  return { exact, ascii: exact.replace(/[^\x20-\x7E]/g, '_') };
};

/** RFC 5322 `Date:` — needs the English day/month names and a numeric offset. */
const rfc5322Date = (d) => {
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  return (
    `${DAYS[d.getDay()]}, ${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ` +
    `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`
  );
};

/** A boundary that cannot occur in base64 or in the quoted-printable body. */
const makeBoundary = (seed) =>
  `----=_CBM_${seed.toString(36)}_${Math.floor(Math.random() * 0xffffff).toString(36)}`;

/**
 * Build a complete `.eml` message.
 *
 * `X-Unsent: 1` is the header that turns this from a received message into a
 * composable draft. Classic Outlook honours it and opens the file in the compose
 * window, ready to send. Apple Mail and Thunderbird ignore it and open a read window
 * — the attachment is still there and "Forward" or "Edit as new" gets you a sendable
 * message, which is why the UI says "opens in your mail app" rather than promising
 * a draft.
 *
 * New Outlook — the web client Microsoft now ships as the default mail app on
 * Windows 11 — parses the message and then fails to take the attachment, because it
 * uploads attachments to its server rather than attaching a local file. Observed with
 * a valid message: the compose window opens with the subject, body and the correct
 * filename, and an error where the file should be. Nothing in the message can fix
 * that, so `emlNote` warns about it and the UI keeps the documents recoverable.
 *
 * @param {object} args
 * @param {object|string} [args.from]
 * @param {Array<object|string>} [args.to]
 * @param {Array<object|string>} [args.cc]
 * @param {string} [args.subject]
 * @param {string} [args.body] - Plain text.
 * @param {Array<{filename: string, base64: string, mime: string}>} [args.attachments]
 * @param {Date} [args.date]
 * @param {string} [args.boundary] - Injectable so tests are deterministic.
 * @returns {string} The message, CRLF-delimited.
 */
export const buildEml = ({
  from = null,
  to = [],
  cc = [],
  subject = '',
  body = '',
  attachments = [],
  date = new Date(),
  boundary = null,
} = {}) => {
  const parts = attachments.filter((a) => a && a.base64);
  const bound = boundary || makeBoundary(body.length + parts.length);

  const headers = [];
  if (from) headers.push(`From: ${formatAddress(from)}`);
  /* Folded, not joined: see `foldHeader`. A pasted recipient column is the ordinary
     case here, not the pathological one. */
  const toHeader = addressHeader('To', to);
  if (toHeader) headers.push(toHeader);
  const ccHeader = addressHeader('Cc', cc);
  if (ccHeader) headers.push(ccHeader);
  headers.push(subjectHeader(subject));
  headers.push(`Date: ${rfc5322Date(date)}`);
  headers.push('MIME-Version: 1.0');
  // Opens as an editable draft in Outlook instead of a read-only received message.
  headers.push('X-Unsent: 1');

  const textPart = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintable(body),
  ].join(CRLF);

  if (parts.length === 0) {
    /* No multipart wrapper when there is nothing to attach — a single-part message
       with a stray boundary is the kind of thing strict clients reject. */
    return [...headers, textPart, ''].join(CRLF);
  }

  headers.push(`Content-Type: multipart/mixed; boundary="${bound}"`);

  const sections = [
    // Shown by clients too old to understand MIME. Costs one line; harmless.
    'This is a multi-part message in MIME format.',
    `--${bound}`,
    textPart,
  ];

  for (const part of parts) {
    const { exact, ascii } = filenameForms(part.filename);
    /* A trailing `;` is fine in a Blob type and malformed in a MIME header, and
       `MIME.csv` carries one for the download path. Normalised here rather than
       there, so the download side keeps the exact string it has always used. */
    const type = String(part.mime || 'application/octet-stream').replace(/;\s*$/, '');
    /* Both forms, per RFC 2231 and RFC 6266: the quoted ASCII one for clients that
       predate the extension, `filename*=` for everyone else, which wins where both
       are understood. The deprecated `name=` parameter stays ASCII-only — nothing
       reads it in preference to the disposition. */
    const disposition = ['Content-Disposition: attachment', `filename="${ascii}"`];
    if (ascii !== exact) disposition.push(`filename*=UTF-8''${rfc2231Escape(exact)}`);
    sections.push(
      `--${bound}`,
      [
        `Content-Type: ${type}; name="${ascii}"`,
        'Content-Transfer-Encoding: base64',
        disposition.join('; '),
        '',
        wrapBase64(part.base64),
      ].join(CRLF)
    );
  }

  // The trailing `--` is the close-delimiter; without it the last part is unterminated.
  sections.push(`--${bound}--`, '');

  return [...headers, '', ...sections].join(CRLF);
};

/**
 * What to tell the user about the `.eml` they just downloaded.
 *
 * Lives beside `buildEml` for the same reason `mailtoNote` lives beside the shed
 * ladder: it is the wording *for* `X-Unsent`, and whoever changes how the draft is
 * built should see the sentence that promises what it does.
 *
 * The clients diverge too much to describe in one sentence, so this names them. The
 * new-Outlook warning is only worth spending words on when there is an attachment to
 * lose — that is the only thing it gets wrong.
 *
 * @param {number} [attachmentCount]
 * @returns {string}
 */
export const emlNote = (attachmentCount = 0) => {
  const readOnly =
    'Apple Mail and Thunderbird open it for reading — use Forward or "Edit as new" to send it on.';
  if (!attachmentCount) return `Classic Outlook opens it ready to send. ${readOnly}`;
  return (
    'Classic Outlook and Thunderbird open it with the file attached. New Outlook often ' +
    `refuses the attachment — if it is missing, download the ${attachmentCount === 1 ? 'document' : 'documents'} ` +
    `here and attach ${attachmentCount === 1 ? 'it' : 'them'} by hand. ${readOnly}`
  );
};

/**
 * Read a Blob as base64, for a MIME part.
 *
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
export const blobToBase64 = async (blob) => bytesToBase64(new Uint8Array(await blob.arrayBuffer()));

/**
 * Turn export artifacts into `.eml` attachment parts.
 *
 * @param {Array<{filename: string, blob: Blob, mime: string}>} artifacts
 * @returns {Promise<Array<{filename: string, base64: string, mime: string}>>}
 */
export const artifactsToParts = async (artifacts = []) =>
  Promise.all(
    artifacts.map(async ({ filename, blob, mime }) => ({
      filename,
      mime: mime || blob?.type || 'application/octet-stream',
      base64: await blobToBase64(blob),
    }))
  );

/* ─────────────────────── Browser-facing operations ─────────────────────── */

/**
 * Hand files to the OS share sheet.
 *
 * Two failure modes, distinguished because they want opposite responses:
 * `AbortError` means the user closed the sheet — that is a completed interaction,
 * so it is swallowed and nothing else fires. Anything else, `NotAllowedError`
 * above all, means the share never happened and the caller should fall through to
 * the next tier.
 *
 * `NotAllowedError` in particular is the transient-activation check: the spec
 * requires `share()` to be reached from a user gesture, and generating a PDF first
 * can spend it. That is why the modal prepares the attachment on one click and
 * shares on the next.
 *
 * @param {object} args
 * @param {File[]} args.files
 * @param {string} [args.title]
 * @param {string} [args.text]
 * @returns {Promise<{ok: boolean, cancelled: boolean, error: Error|null}>}
 */
export const shareFiles = async ({ files, title = '', text = '' }) => {
  try {
    await navigator.share({ files, title, text });
    return { ok: true, cancelled: false, error: null };
  } catch (err) {
    if (err?.name === 'AbortError') return { ok: false, cancelled: true, error: null };
    return { ok: false, cancelled: false, error: err instanceof Error ? err : new Error(String(err)) };
  }
};

/**
 * Copy text to the clipboard.
 *
 * The async Clipboard API needs a secure context and, in some browsers, a
 * permission the user has never been asked for. `execCommand('copy')` is
 * deprecated and still the only thing that works on `http://` and in older Safari,
 * which is exactly where someone running this off a LAN address will be.
 *
 * @param {string} text
 * @returns {Promise<{ok: boolean, method: 'clipboard'|'execCommand'|null}>}
 */
export const copyText = async (text) => {
  const value = String(text ?? '');

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return { ok: true, method: 'clipboard' };
    } catch {
      // Fall through: denied permission or insecure origin, both recoverable.
    }
  }

  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    return { ok: false, method: null };
  }

  /* Off-screen rather than `display: none`: a hidden textarea cannot be selected,
     and `readOnly` stops the mobile keyboard appearing for the split second the
     element is focused. */
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  try {
    area.select();
    area.setSelectionRange(0, value.length);
    const ok = document.execCommand('copy');
    return { ok, method: ok ? 'execCommand' : null };
  } catch {
    return { ok: false, method: null };
  } finally {
    document.body.removeChild(area);
  }
};

/** Filename for a downloaded draft. */
export const emlFileName = (subject) => {
  const base =
    String(subject || 'message')
      .replace(/[/\\:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'message';
  return `${base}.eml`;
};
