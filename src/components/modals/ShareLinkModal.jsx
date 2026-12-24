/**
 * ShareLinkModal — a link that opens this shipment for someone else.
 *
 * Says plainly what the link holds and what it does not, because it cannot be taken back.
 */
import { useEffect, useRef, useState } from 'react';
import Modal from '../ui/Modal';
import { CheckCircleIcon, ClipboardIcon, ShareIcon, WarningIcon } from '../icons/Icons';
import { LONG_LINK, MAX_LINK, buildShareLink } from '../../utils/shareLink';

const fieldClass =
  'w-full bg-white dark:bg-surface-700 border border-surface-200 dark:border-surface-700 rounded-lg px-3 py-2 text-sm text-surface-800 dark:text-surface-100 placeholder-surface-400 focus:outline-none focus:ring-2 focus:ring-accent-500/40';
const labelClass = 'block text-xs font-bold text-surface-600 dark:text-surface-300 mb-1';
const buttonClass =
  'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 bg-white dark:bg-surface-800 hover:bg-surface-100 dark:hover:bg-surface-700';

const ShareLinkForm = ({ basic = false, onClose, shipment, meta, name, company, currency }) => {
  const [title, setTitle] = useState(name);
  const [from, setFrom] = useState(company?.name || '');
  const [prices, setPrices] = useState(false); // never on without being asked for
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(''); // '' | 'yes' | 'no'
  const linkRef = useRef(null);
  const hasPrices = shipment.some((i) => Number(i.unitPrice) > 0);

  useEffect(() => {
    let current = true;
    buildShareLink(
      { items: shipment, meta, title, from, prices: prices && hasPrices, currency },
      window.location.origin + window.location.pathname
    ).then((next) => {
      if (!current) return;
      setLink(next);
      setCopied('');
    });
    return () => {
      current = false;
    };
  }, [shipment, meta, title, from, prices, hasPrices, currency]);

  const tooLong = link.length > MAX_LINK;
  const message = `${title || 'Shipment'}\n${link}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied('yes');
    } catch {
      linkRef.current?.select(); // ready for Ctrl+C
      setCopied('no');
    }
  };
  // Rejects when the person closes the share sheet, which is not a failure.
  const share = () => navigator.share({ title: title || 'Shipment', url: link }).catch(() => {});

  return (
    <Modal isOpen onClose={onClose} title="Share a link" icon={<ShareIcon />} size="xl" sheetOnMobile>
      <div className="pt-4 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="share-title" className={labelClass}>Title they will see</label>
            <input id="share-title" type="text" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="share-from" className={labelClass}>From (optional)</label>
            <input id="share-from" type="text" maxLength={80} value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Your company" className={fieldClass} />
          </div>
        </div>

        {!basic && hasPrices && (
          <label htmlFor="share-prices" className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-200 cursor-pointer">
            <input id="share-prices" type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} className="w-4 h-4 accent-accent-600" />
            Include unit prices
          </label>
        )}

        <div className="text-xs text-surface-600 dark:text-surface-300 space-y-1">
          <p>
            <strong>They see</strong> the products, SKUs, sizes, weights and quantities, the PO number, and the 3D loading view.
          </p>
          <p>
            <strong>Not in the link:</strong> {prices && hasPrices ? '' : hasPrices ? 'prices, ' : ''}your shipping rates, addresses, tax numbers, HS codes and notes.
          </p>
        </div>

        {tooLong ? (
          <p role="alert" className="flex items-start gap-2 p-3 rounded-xl text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
            <span className="flex-shrink-0"><WarningIcon /></span>
            This shipment has too many products to fit in a link. Send a PDF or Excel file from Export instead.
          </p>
        ) : (
          <>
            <div>
              <label htmlFor="share-link" className={labelClass}>Link</label>
              <input id="share-link" ref={linkRef} type="text" readOnly value={link} onFocus={(e) => e.target.select()} className={`${fieldClass} font-mono text-xs`} />
              {link.length > LONG_LINK && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  This link is long, and some apps cut long links. Send it to yourself first and check it opens.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button" onClick={copy} disabled={!link}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700 disabled:opacity-50"
              >
                {copied === 'yes' ? <CheckCircleIcon /> : <ClipboardIcon />} {copied === 'yes' ? 'Copied' : 'Copy link'}
              </button>
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                <button type="button" onClick={share} className={buttonClass}><ShareIcon /> Share…</button>
              )}
              <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" className={buttonClass}>WhatsApp</a>
              <a href={link} target="_blank" rel="noopener noreferrer" className={buttonClass}>See what they see</a>
              <span role="status" className="text-xs text-surface-600 dark:text-surface-300">
                {copied === 'no' && 'Your browser blocked copying. The link is selected, so press Ctrl+C.'}
              </span>
            </div>
          </>
        )}

        <p className="text-[11px] text-surface-500 dark:text-surface-400">
          The shipment travels inside the link and is not stored on any server. Anyone who has the link can open it,
          and it can’t be taken back. It shows the shipment as it is now: after a change, send a new link.
        </p>
      </div>
    </Modal>
  );
};

/** Mounted only while open, so each time starts from the shipment as it is. */
const ShareLinkModal = ({ isOpen, ...rest }) => (isOpen ? <ShareLinkForm {...rest} /> : null);

export default ShareLinkModal;
