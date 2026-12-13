/**
 * EmailShareModal — send the documents without a backend.
 *
 * The app has no mail server, so "Send" here means handing a finished message to
 * software the user already has. `utils/share.js` owns the three tiers and the
 * message construction; this component owns the form, the attachment preparation
 * and the honest reporting of what actually happened.
 *
 * Three details drive the whole layout:
 *
 *  - **The message opens where the user already writes mail.** Gmail, Outlook or the
 *    device's mail app opens with everything filled in, ready to send. No link can carry
 *    a file, so the PDF downloads beside it — once, and only if wanted.
 *  - **The attachment is prepared on its own click.** Generating a PDF means loading
 *    jsPDF and rendering, and `navigator.share()` must be reached from a live user
 *    gesture — an `await` in between can spend it and earn a `NotAllowedError`. So
 *    the share tier prepares first and shares on the next tap, which is also the
 *    only way to show the file name and size before anything leaves the browser.
 *  - **Copy message is always available**, for any mail service without a button here.
 *
 * The form is a separate component mounted only while the panel is open, and it holds
 * no synchronising effects. Both facts are deliberate: unmounting *is* the reset, so
 * every field starts from the current shipment rather than from whatever it was the
 * first time the panel opened; and subject, body, delivery tier and the prepared
 * attachment are all derived from an override-or-auto pair rather than copied into
 * state by an effect, which is what keeps them from fighting each other on re-render.
 */
import { useState, useMemo, useCallback } from 'react';
import Modal from '../ui/Modal';
import {
  MailIcon,
  ShareIcon,
  ClipboardIcon,
  PaperclipIcon,
  WarningIcon,
  CheckCircleIcon,
} from '../icons/Icons';
import {
  prepareExport,
  exportPDF,
  downloadBlob,
  localDateStamp,
  PDF_DOCUMENTS,
  defaultDocumentSelection,
  MIME,
} from '../../utils/exporting';
import {
  parseRecipients,
  buildSubject,
  buildMailBody,
  buildEml,
  buildComposeUrl,
  isDirect,
  mailtoNote,
  emlNote,
  emlFileName,
  artifactsToFiles,
  artifactsToParts,
  shareCapabilities,
  pickDeliveryMethod,
  shareFiles,
  copyText,
  DELIVERY_METHODS,
} from '../../utils/share';

const fieldClass = `w-full bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700
  rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-800 dark:text-surface-100
  focus:outline-none focus:ring-1 focus:ring-accent-500/40`;

const labelClass =
  'block text-[9px] uppercase tracking-wider font-bold text-surface-500 dark:text-surface-300 mb-1';

/** The way this browser last sent, so a second email takes one click. */
const CHOICE_KEY = 'cbm-mail-choice';
const readChoice = () => {
  try {
    return JSON.parse(localStorage.getItem(CHOICE_KEY)) || {};
  } catch {
    return {};
  }
};
const saveChoice = (choice) => {
  try {
    localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {
    /* only a convenience */
  }
};

const isTouch = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);

/** First address inside a free-text contact field, which often holds a phone too. */
const emailIn = (text) =>
  String(text ?? '').match(/[^\s<>,;]+@[^\s<>,;]+\.[^\s<>,;]{2,}/)?.[0] || '';

/** Human file size — a 4 MB attachment is worth seeing before it is mailed. */
const fileSize = (bytes) => {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const TONES = {
  ok: 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300',
  warn: 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300',
  info: 'bg-accent-50 dark:bg-accent-900/25 border-accent-200 dark:border-accent-700 text-accent-800 dark:text-accent-200',
};

/**
 * The form itself, mounted only while the panel is open.
 *
 * Mounting is what resets it. The alternative — one long-lived component that clears
 * its fields in an effect when `isOpen` flips — has to re-apply the incoming document
 * selection on every open (a `useState` initialiser would freeze the first one) and
 * has to be careful not to wipe the user's typing when an unrelated prop changes
 * identity. Neither problem exists if the state simply does not outlive the panel.
 */
const EmailShareForm = ({ exportArgs, hasPrices, initialDocuments, initialCombined, onClose }) => {
  /* The same context the documents render from, so the summary in the body cannot
     disagree with the figures in the attachment. Cheap — no export library loads. */
  const ctx = useMemo(() => prepareExport(exportArgs), [exportArgs]);

  const [documents, setDocuments] = useState(() => ({
    ...defaultDocumentSelection(),
    ...(initialDocuments || {}),
  }));
  const [combined, setCombined] = useState(initialCombined !== false);
  const [to, setTo] = useState(
    () => emailIn(ctx?.consignee?.email) || emailIn(ctx?.consignee?.contact) || ''
  );
  const [cc, setCc] = useState('');
  /* Null means "still following the document selection". Storing the override rather
     than a separate `edited` flag makes the two impossible to disagree, and an empty
     string is a real edit — the user cleared the field — so `??` is the right test. */
  const [subjectEdit, setSubjectEdit] = useState(null);
  const [bodyEdit, setBodyEdit] = useState(null);
  const [methodChoice, setMethodChoice] = useState(null);
  const [lastChoice] = useState(readChoice);
  /* Whether a direct message is accompanied by the PDF. Off means a plain message and no
     download at all. */
  const [withPdf, setWithPdf] = useState(lastChoice.withPdf !== false);
  /* The selection already downloaded, so opening the message again does not save it twice. */
  const [downloaded, setDownloaded] = useState('');
  const [bundle, setBundle] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState(null);
  const [copied, setCopied] = useState('');

  const selected = useMemo(
    () => PDF_DOCUMENTS.filter((d) => documents[d.key] && (d.needs !== 'prices' || hasPrices)),
    [documents, hasPrices]
  );

  const docLabel = selected.length === 1 ? selected[0].label : 'Shipment documents';

  const autoSubject = useMemo(
    () => buildSubject({ docLabel, reference: ctx?.meta?.poNumber, date: localDateStamp() }),
    [docLabel, ctx]
  );

  /* What a prepared bundle was built from. Changing the selection after a Prepare
     must not mail the previous set of documents, and comparing signatures says so
     without an effect that reaches in and clears the state behind the user's back. */
  const signature = `${combined}|${selected.map((d) => d.key).join(',')}`;
  const prepared = bundle?.signature === signature ? bundle : null;

  /* ── Which tier ── */
  const caps = useMemo(
    () => shareCapabilities({ files: prepared ? artifactsToFiles(prepared.artifacts) : [] }),
    [prepared]
  );

  /* Before anything is prepared there are no files to ask `canShare` about, so the
     probe uses a stand-in PDF of the right type. Web Share Level 2 accepts or
     rejects on MIME type, not content, which makes this an accurate test. */
  const probeCaps = useMemo(() => {
    if (typeof File === 'undefined') return { shareFiles: false };
    try {
      return shareCapabilities({
        files: [new File([new Uint8Array([37, 80, 68, 70])], 'probe.pdf', { type: MIME.pdf })],
      });
    } catch {
      return { shareFiles: false };
    }
  }, []);

  const autoMethod = pickDeliveryMethod(prepared ? caps : probeCaps, {
    hasAttachments: selected.length > 0,
    last: lastChoice.method,
    touch: isTouch(),
    sender: emailIn(ctx?.company?.email),
  });

  const availableMethods = useMemo(
    () => DELIVERY_METHODS.filter((m) => m.key !== 'share' || probeCaps.shareFiles),
    [probeCaps.shareFiles]
  );

  /* The user's pick wins, but only while it is still on offer: deselecting every
     document withdraws the share tier, and a `method` pointing at a button that is no
     longer rendered would leave the primary action doing something invisible. */
  const method =
    methodChoice && availableMethods.some((m) => m.key === methodChoice) ? methodChoice : autoMethod;
  const direct = isDirect(method);
  const attaching = selected.length > 0 && (!direct || withPdf);

  /* Says "please find attached" only when something will be. */
  const autoBody = useMemo(
    () => buildMailBody(ctx, { documentLabels: attaching ? selected.map((d) => d.label) : [] }),
    [ctx, selected, attaching]
  );

  const subject = subjectEdit ?? autoSubject;
  const body = bodyEdit ?? autoBody;

  const recipients = useMemo(() => parseRecipients(to), [to]);
  const ccList = useMemo(() => parseRecipients(cc), [cc]);

  const fromAddress = useMemo(() => {
    const email = emailIn(ctx?.company?.email);
    if (!email) return null;
    return { name: ctx?.company?.name || '', address: email };
  }, [ctx]);

  /** Render the selected documents to blobs, tagged with what they were built from. */
  const prepareAttachments = useCallback(async () => {
    const out = await exportPDF(exportArgs, { documents, combined, output: 'blob' });
    return { artifacts: out.artifacts, files: out.files, warnings: out.warnings, signature };
  }, [exportArgs, documents, combined, signature]);

  /**
   * Download an `.eml` draft with the documents already attached.
   * `because` explains why, when it was not what the user chose.
   */
  const deliverEml = async (ready, because = '') => {
    const attachments = await artifactsToParts(ready?.artifacts || []);
    const eml = buildEml({
      from: fromAddress,
      to: recipients.valid,
      cc: ccList.valid,
      subject,
      body,
      attachments,
    });
    downloadBlob(new Blob([eml], { type: MIME.eml }), emlFileName(subject));
    setStatus({
      tone: because ? 'warn' : 'ok',
      text:
        `${because}Draft downloaded with ${attachments.length} attachment` +
        `${attachments.length === 1 ? '' : 's'}. Open the .eml file to review and send.`,
      note: emlNote(attachments.length),
      /* Carried on the status rather than read back off `prepared`, so the button
         offers the documents that went into *this* draft. Changing the selection
         afterwards invalidates `prepared`, and that must not silently turn the
         recovery button into a different set of files — or make it disappear while
         the note above is still telling the user to press it. */
      recover: ready?.artifacts || [],
    });
  };

  /**
   * Open the written message in Gmail, Outlook or the device's mail app, then download the
   * PDF to go with it.
   *
   * In that order, because only a click may open a tab, and rendering a PDF takes long
   * enough for the browser to forget there was one.
   */
  const deliverDirect = async () => {
    const { url, truncated, dropped } = buildComposeUrl(method, {
      to: recipients.valid,
      cc: ccList.valid,
      subject,
      body,
      attached: attaching,
    });
    const { label } = DELIVERY_METHODS.find((m) => m.key === method);
    let blocked = false;
    if (method === 'mailto') {
      window.location.href = url;
    } else {
      const tab = window.open(url, '_blank');
      blocked = !tab;
      if (tab) tab.opener = null; // the mail page has no business reaching back into this one
    }
    saveChoice({ method, withPdf });

    const notes = [mailtoNote(truncated, dropped, attaching)];
    if (method === 'mailto') {
      notes.push('Nothing opened? This device has no mail app set up. Choose Gmail or Outlook instead.');
    } else if (method !== 'gmail') {
      notes.push(
        `${ccList.valid.length ? 'Check the Cc line: Outlook in the browser may leave it empty. ' : ''}` +
          'If the message arrives as one long paragraph, use Copy message here and paste it in.'
      );
    }
    const report = (pdf = '', files = []) =>
      setStatus({
        tone: blocked || dropped.length ? 'warn' : pdf ? 'info' : 'ok',
        text:
          (blocked
            ? 'Your browser blocked the new tab. Use the link below. '
            : `Your message is open in ${label === 'Mail app' ? 'your mail app' : label}. `) +
          (pdf || (attaching ? '' : 'Check it and press Send.')),
        note: notes.filter(Boolean).join(' '),
        link: blocked ? { url, label: `Open ${label}` } : null,
        recover: files,
      });

    report();
    if (!attaching) return;

    setBusy(true);
    try {
      const ready = prepared || (await prepareAttachments());
      setBundle(ready);
      const again = downloaded === signature;
      if (!again) {
        for (const artifact of ready.artifacts) downloadBlob(artifact.blob, artifact.filename);
        setDownloaded(signature);
      }
      const many = ready.artifacts.length > 1;
      report(
        `${again ? `The ${many ? 'PDFs were' : 'PDF was'} already downloaded` : `The ${many ? 'PDFs are' : 'PDF is'} in your Downloads`}: ` +
          `drag ${many ? 'them' : 'it'} into the message, then press Send.`,
        ready.artifacts
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The document could not be generated.');
    } finally {
      setBusy(false);
    }
  };

  const handleSend = async () => {
    setError('');
    setStatus(null);

    if (!recipients.valid.length) {
      setError(
        recipients.invalid.length
          ? `Not a valid address: ${recipients.invalid.join(', ')}`
          : 'Add at least one recipient.'
      );
      return;
    }
    if (recipients.invalid.length) {
      setError(`Not a valid address: ${recipients.invalid.join(', ')}`);
      return;
    }
    if (ccList.invalid.length) {
      setError(`Not a valid Cc address: ${ccList.invalid.join(', ')}`);
      return;
    }

    if (direct) {
      await deliverDirect();
      return;
    }

    let ready = prepared;

    if (!ready && selected.length > 0) {
      setBusy(true);
      try {
        ready = await prepareAttachments();
        setBundle(ready);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The document could not be generated.');
        return;
      } finally {
        setBusy(false);
      }

      /* The share sheet needs a fresh gesture: rendering the PDF above consumed the
         one that got us here, and calling `share()` now is the case that throws
         `NotAllowedError` on iOS. So stop, and let the next tap do it. */
      if (method === 'share') {
        setStatus({
          tone: 'info',
          text: 'Attachment ready. Tap Share to hand it to your mail app.',
        });
        return;
      }
    }

    setBusy(true);
    try {
      if (method === 'share') {
        const files = artifactsToFiles(ready?.artifacts || []);
        const result = await shareFiles({ files, title: subject, text: body });
        if (result.ok) {
          setStatus({ tone: 'ok', text: 'Handed to your share sheet.' });
          saveChoice({ method, withPdf });
          return;
        }
        // The user closed the sheet. A completed interaction, not a failure.
        if (result.cancelled) return;
        // Anything else and the share never happened — drop to the next tier.
        await deliverEml(ready, 'Your browser would not open the share sheet. ');
        return;
      }

      await deliverEml(ready);
      saveChoice({ method, withPdf });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The message could not be prepared.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (what) => {
    const text = what === 'body' ? body : `${subject}\n\n${body}`;
    const result = await copyText(text);
    setCopied(result.ok ? what : 'failed');
    setTimeout(() => setCopied(''), 2500);
  };

  const attachmentBytes = (prepared?.artifacts || []).reduce((n, a) => n + (a.blob?.size || 0), 0);

  const primaryLabel = () => {
    if (busy) return 'Working…';
    if (method === 'share') return prepared ? 'Share' : 'Prepare attachment';
    return DELIVERY_METHODS.find((m) => m.key === method).action;
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Email documents"
      subtitle="Sent through your own mail app — nothing is uploaded"
      icon={<MailIcon />}
      size="xl"
      sheetOnMobile
      footer={
        <div className="space-y-2.5">
        {/* What happened goes beside the button that caused it. At the end of the form it
            was scrolled out of sight, instructions and all. */}
        {error && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
            <span className="text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5">
              <WarningIcon />
            </span>
            <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">{error}</p>
          </div>
        )}

        {status && (
          <div className={`flex items-start gap-2 p-2.5 rounded-lg border ${TONES[status.tone]}`}>
            <span className="flex-shrink-0 mt-0.5">
              {status.tone === 'ok' ? <CheckCircleIcon /> : status.tone === 'info' ? <PaperclipIcon /> : <WarningIcon />}
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold">{status.text}</p>
              {status.link && (
                <a
                  href={status.link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block mt-1 text-xs font-bold underline"
                >
                  {status.link.label}
                </a>
              )}
              {status.note && <p className="text-[10px] leading-snug mt-0.5 opacity-90">{status.note}</p>}
              {status.recover?.length > 0 && (
                /* The escape hatch for a client that took the message and refused the
                   file. The blobs are already in memory, so this costs nothing until
                   it is needed — which is why it is a button here rather than a second
                   download fired alongside the .eml for everyone. */
                <button
                  type="button"
                  onClick={() => {
                    for (const artifact of status.recover) {
                      downloadBlob(artifact.blob, artifact.filename);
                    }
                  }}
                  className="mt-1.5 flex items-center gap-1 px-2 py-1 rounded-md text-[9px] font-bold uppercase tracking-wide bg-white/70 dark:bg-black/25 border border-current hover:bg-white dark:hover:bg-black/40"
                >
                  <PaperclipIcon />
                  {status.tone === 'info'
                    ? 'Download again'
                    : status.recover.length === 1
                    ? 'Download the document'
                    : `Download the ${status.recover.length} documents`}
                </button>
              )}
            </div>
          </div>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-bold text-surface-600 dark:text-surface-300 bg-surface-100 dark:bg-surface-700/60 border border-surface-200 dark:border-surface-700 hover:bg-surface-200 dark:hover:bg-surface-700"
          >
            {status && status.tone !== 'warn' ? 'Done' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={handleSend}
            disabled={busy}
            className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-panel"
          >
            {method === 'share' && prepared ? <ShareIcon /> : <MailIcon />}
            {primaryLabel()}
          </button>
        </div>
        </div>
      }
    >
      <div className="pt-4 space-y-4">
        {/* ── Where to send from ── */}
        <div className="space-y-1.5">
          <p className={labelClass}>Send with</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5" role="radiogroup" aria-label="Send with">
            {availableMethods.map((m) => (
              <button
                key={m.key}
                id={`mail-method-${m.key}`}
                type="button"
                role="radio"
                aria-checked={method === m.key}
                onClick={() => {
                  setMethodChoice(m.key);
                  setStatus(null);
                }}
                className={`flex flex-col p-2 rounded-lg border text-left transition-colors ${
                  method === m.key
                    ? 'bg-accent-50 dark:bg-accent-900/25 border-accent-400 dark:border-accent-600'
                    : 'border-surface-200 dark:border-surface-700 hover:bg-surface-50 dark:hover:bg-surface-700/40'
                }`}
              >
                <span className="block text-xs font-bold text-surface-800 dark:text-surface-100">
                  {m.label}
                </span>
                <span className="block text-[10px] text-surface-500 dark:text-surface-300 leading-snug mt-0.5">
                  {m.hint}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* ── Recipients ── */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="mail-to" className={labelClass}>
              To
            </label>
            <input
              id="mail-to"
              type="text"
              inputMode="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="buyer@example.com"
              aria-invalid={recipients.invalid.length > 0}
              className={fieldClass}
            />
            <p className="text-[9px] text-surface-400 dark:text-surface-500 mt-0.5 leading-snug">
              Separate several with commas, semicolons or new lines.
            </p>
          </div>
          <div>
            <label htmlFor="mail-cc" className={labelClass}>
              Cc
            </label>
            <input
              id="mail-cc"
              type="text"
              inputMode="email"
              value={cc}
              onChange={(e) => setCc(e.target.value)}
              placeholder="Optional"
              aria-invalid={ccList.invalid.length > 0}
              className={fieldClass}
            />
          </div>
        </div>

        {/* ── Subject ── */}
        <div>
          <label htmlFor="mail-subject" className={labelClass}>
            Subject
          </label>
          <input
            id="mail-subject"
            type="text"
            value={subject}
            onChange={(e) => setSubjectEdit(e.target.value)}
            className={fieldClass}
          />
        </div>

        {/* ── Attachments ── */}
        <div className="space-y-2">
          <p className={labelClass}>Attach</p>
          <div className="grid gap-1.5 sm:grid-cols-3">
            {PDF_DOCUMENTS.map((d) => {
              const blocked = d.needs === 'prices' && !hasPrices;
              const checked = Boolean(documents[d.key]) && !blocked;
              return (
                <label
                  key={d.key}
                  htmlFor={`mail-doc-${d.key}`}
                  className={`flex items-start gap-2 p-2 rounded-lg border transition-colors ${
                    blocked
                      ? 'opacity-50 cursor-not-allowed border-surface-200 dark:border-surface-700'
                      : checked
                        ? 'cursor-pointer bg-accent-50 dark:bg-accent-900/25 border-accent-200 dark:border-accent-700'
                        : 'cursor-pointer border-surface-200 dark:border-surface-700 hover:bg-surface-50 dark:hover:bg-surface-700/40'
                  }`}
                >
                  <input
                    id={`mail-doc-${d.key}`}
                    type="checkbox"
                    checked={checked}
                    disabled={blocked}
                    onChange={(e) => setDocuments((s) => ({ ...s, [d.key]: e.target.checked }))}
                    className="mt-0.5 w-3.5 h-3.5 accent-accent-600 flex-shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block text-[11px] font-bold text-surface-800 dark:text-surface-100">
                      {d.label}
                    </span>
                    {blocked && (
                      <span className="block text-[9px] text-surface-500 dark:text-surface-400 leading-snug">
                        No unit prices on the shipment items
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>

          {selected.length > 1 && (
            <label
              htmlFor="mail-combined"
              className="flex items-center gap-2 text-[10px] font-semibold text-surface-600 dark:text-surface-300 cursor-pointer"
            >
              <input
                id="mail-combined"
                type="checkbox"
                checked={combined}
                onChange={(e) => setCombined(e.target.checked)}
                className="w-3.5 h-3.5 accent-accent-600"
              />
              Attach as one PDF
            </label>
          )}

          {prepared && prepared.artifacts.length > 0 && (
            <div className="flex items-start gap-2 p-2 rounded-lg bg-surface-50 dark:bg-surface-800/60 border border-surface-200 dark:border-surface-700">
              <span className="text-surface-500 dark:text-surface-400 flex-shrink-0 mt-0.5">
                <PaperclipIcon />
              </span>
              <div className="min-w-0">
                {prepared.artifacts.map((a) => (
                  <p
                    key={a.filename}
                    className="text-[9px] font-mono text-surface-600 dark:text-surface-300 truncate"
                  >
                    {a.filename} · {fileSize(a.blob?.size)}
                  </p>
                ))}
                <p className="text-[9px] text-surface-400 dark:text-surface-500 mt-0.5">
                  {fileSize(attachmentBytes)} total. Most mail servers reject a message over 25 MB.
                </p>
              </div>
            </div>
          )}

          {direct && selected.length > 0 && (
            <label
              htmlFor="mail-with-pdf"
              className="flex items-start gap-2 text-[11px] text-surface-600 dark:text-surface-300 cursor-pointer"
            >
              <input
                id="mail-with-pdf"
                type="checkbox"
                checked={withPdf}
                onChange={(e) => {
                  setWithPdf(e.target.checked);
                  setStatus(null);
                }}
                className="mt-0.5 w-3.5 h-3.5 accent-accent-600"
              />
              <span>
                <span className="font-bold">Download the PDF to attach</span>
                <span className="block">
                  {withPdf
                    ? 'A link can’t carry a file, so you drag the PDF into the message before sending.'
                    : 'Nothing will be downloaded. The message goes without a PDF.'}
                </span>
              </span>
            </label>
          )}

          {selected.length === 0 && (
            <p className="text-[10px] text-surface-500 dark:text-surface-400 leading-snug">
              Nothing selected — the message will be sent as text only.
            </p>
          )}
        </div>

        {/* ── Body ── */}
        <div>
          <div className="flex items-end justify-between gap-2 mb-1">
            <label htmlFor="mail-body" className={`${labelClass} mb-0`}>
              Message
            </label>
            <button
              type="button"
              onClick={() => handleCopy('all')}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[9px] font-bold uppercase tracking-wide text-surface-600 dark:text-surface-300 bg-surface-100 dark:bg-surface-700/60 border border-surface-200 dark:border-surface-700 hover:bg-surface-200 dark:hover:bg-surface-700"
            >
              <ClipboardIcon />
              {copied === 'all' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy message'}
            </button>
          </div>
          <textarea
            id="mail-body"
            rows={10}
            value={body}
            onChange={(e) => setBodyEdit(e.target.value)}
            className={`${fieldClass} resize-y custom-scrollbar font-mono text-[10px] leading-relaxed`}
          />
          <p className="text-[9px] text-surface-400 dark:text-surface-500 mt-0.5 leading-snug">
            Using another mail service? Copy message puts this on the clipboard.
          </p>
        </div>

        {/* Warnings the renderer raised — a font that cannot draw a script, an
            invoice with nothing priced. The document is still usable, so these are
            reported rather than treated as failures. */}
        {prepared?.warnings?.map((w, i) => (
          <div
            key={i}
            className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800"
          >
            <span className="text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5">
              <WarningIcon />
            </span>
            <p className="text-[10px] leading-snug text-amber-800 dark:text-amber-300">{w}</p>
          </div>
        ))}

        <p className="text-[9px] text-surface-400 dark:text-surface-500 leading-snug">
          Nothing leaves this browser on its own. The documents are built here and handed to your
          mail app, which is what actually sends them.
        </p>
      </div>
    </Modal>
  );
};

/* The form is mounted only while the panel is open, so every `useState`
   initialiser above re-runs on each open. That is the reset: the draft you
   abandoned last time does not come back, and the document selection carried in
   from the export panel is read fresh — no effect needed to clear anything. */
const EmailShareModal = ({ isOpen, ...rest }) => (isOpen ? <EmailShareForm {...rest} /> : null);

export default EmailShareModal;
