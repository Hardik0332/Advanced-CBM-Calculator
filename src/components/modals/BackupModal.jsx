/**
 * BackupModal — save everything to a file, and load such a file back.
 *
 * All of the user's work lives in one browser. This is the only way to move it to another
 * device or to get it back after the browser's data is cleared, so the screen says plainly
 * what is in a file and what loading it will replace before anything happens.
 */
import { useEffect, useRef, useState } from 'react';
import Modal from '../ui/Modal';
import { BackupIcon, WarningIcon } from '../icons/Icons';
import { buildFullBackup, openBackup, restoreBackup, summarizeBackup } from '../../utils/backup';
import { LAST_BACKUP_KEY, backupFileName, buildBackup } from '../../utils/storage';
import { MIME, downloadText } from '../../utils/export/files';
import { flushAutosaves, stopAutosaves } from '../../hooks/useAutosave';
import { leaveNotice } from '../../utils/pendingNotice';

const primaryButton =
  'w-full py-2.5 px-4 rounded-xl font-bold text-sm bg-accent-600 text-white hover:bg-accent-700 disabled:opacity-60';
const quietButton =
  'w-full py-2.5 px-4 rounded-xl font-bold text-sm bg-white dark:bg-surface-800 text-surface-700 dark:text-surface-200 border border-surface-200 dark:border-surface-700 hover:bg-surface-50 dark:hover:bg-surface-700 disabled:opacity-60';

const readLastBackup = () => {
  try {
    const when = new Date(localStorage.getItem(LAST_BACKUP_KEY) || NaN);
    return Number.isNaN(when.getTime()) ? null : when;
  } catch {
    return null;
  }
};

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** What is here now beside what is in the file. */
const Comparison = ({ current, incoming }) => (
  <table className="w-full text-sm text-surface-800 dark:text-surface-100">
    <thead>
      <tr className="text-[11px] text-surface-500 dark:text-surface-300">
        <td />
        <th scope="col" className="py-1.5 px-2 text-right font-bold">In this browser</th>
        <th scope="col" className="py-1.5 pl-2 text-right font-bold">In the backup</th>
      </tr>
    </thead>
    <tbody>
      {[
        ['Shipments', (s) => `${s.shipments} (${plural(s.items, 'item')})`],
        ['Products', (s) => s.products.toLocaleString()],
        ['Company', (s) => s.company || '—'],
      ].map(([label, value]) => (
        <tr key={label} className="border-t border-surface-200 dark:border-surface-700">
          <th scope="row" className="py-2 pr-2 text-left font-medium">{label}</th>
          <td className="py-2 px-2 text-right break-words">{value(current)}</td>
          <td className="py-2 pl-2 text-right font-bold break-words">{value(incoming)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

/** Mounted only while open, so every visit starts fresh. */
const BackupForm = ({ onClose }) => {
  const [lastBackup, setLastBackup] = useState(readLastBackup);
  const [chosen, setChosen] = useState(null); // { name, backup, summary, current }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const confirmRef = useRef(null);

  // Choosing a file swaps the screen out from under the focused button.
  useEffect(() => {
    if (chosen) confirmRef.current?.focus();
  }, [chosen]);

  const download = async () => {
    setError('');
    setBusy(true);
    try {
      flushAutosaves();
      downloadText(JSON.stringify(await buildFullBackup()), backupFileName(), MIME.json);
      const now = new Date();
      try {
        localStorage.setItem(LAST_BACKUP_KEY, now.toISOString());
      } catch {
        /* storage is full — the file is what matters */
      }
      setLastBackup(now);
    } catch {
      setError('The backup could not be created. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const choose = async (file) => {
    setError('');
    let text;
    try {
      text = await file.text();
    } catch {
      setError('That file could not be read.');
      return;
    }
    const opened = openBackup(text);
    if (!opened.ok) {
      setError(opened.error);
      return;
    }
    flushAutosaves();
    setChosen({ ...opened, name: file.name, current: summarizeBackup(buildBackup()) });
  };

  const restore = async () => {
    setError('');
    setBusy(true);
    flushAutosaves();
    const resumeAutosaves = stopAutosaves();
    let result = { ok: false };
    try {
      result = await restoreBackup(chosen.backup);
    } catch {
      /* reported below */
    }
    if (!result.ok) {
      resumeAutosaves();
      setBusy(false);
      setError('The backup did not fit in this browser’s storage. Your current data was kept.');
      return;
    }
    const { shipments, products } = chosen.summary;
    leaveNotice({
      type: 'success',
      message: 'Backup restored',
      detail:
        `${plural(shipments, 'shipment')} and ${plural(products, 'product')}` +
        (result.rawDataMissing ? '. The original columns of imported files did not fit.' : ''),
    });
    window.location.reload();
  };

  const when = chosen && new Date(chosen.backup.exportedAt);

  return (
    <Modal isOpen onClose={busy ? () => {} : onClose} title="Backup" icon={<BackupIcon />} size="md" sheetOnMobile>
      <div className="pt-4 space-y-5">
        {chosen ? (
          <section className="space-y-4">
            <p className="text-sm text-surface-700 dark:text-surface-200 break-words">
              <strong>{chosen.name}</strong>
              {!Number.isNaN(when.getTime()) && `, saved ${when.toLocaleString()}`}
            </p>
            <Comparison current={chosen.current} incoming={chosen.summary} />
            <p className="flex items-start gap-2 p-3 rounded-xl text-sm text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
              <span className="flex-shrink-0 mt-0.5"><WarningIcon /></span>
              Restoring replaces everything in this browser with the backup. It can’t be undone.
            </p>
            <div className="space-y-2">
              <button ref={confirmRef} type="button" onClick={download} disabled={busy} className={quietButton}>
                Back up current data first
              </button>
              <button id="restore-confirm-btn" type="button" onClick={restore} disabled={busy} className={primaryButton}>
                {busy ? 'Working…' : 'Replace with this backup'}
              </button>
              <button type="button" onClick={() => setChosen(null)} disabled={busy} className={quietButton}>
                Cancel
              </button>
            </div>
          </section>
        ) : (
          <>
            <section className="space-y-3">
              <p className="text-sm text-surface-700 dark:text-surface-200">
                Your shipments, products and company profile are kept only in this browser. Save
                a copy to a file to keep it safe or move it to another device.
              </p>
              <button id="backup-download-btn" type="button" onClick={download} disabled={busy} className={primaryButton}>
                {busy ? 'Working…' : 'Download backup'}
              </button>
              <p className="text-xs text-center text-surface-500 dark:text-surface-300">
                {lastBackup
                  ? `Last backup from this browser: ${lastBackup.toLocaleString()}`
                  : 'No backup has been downloaded from this browser yet.'}
              </p>
            </section>
            <section className="space-y-3 pt-5 border-t border-surface-200 dark:border-surface-700">
              <p className="text-sm text-surface-700 dark:text-surface-200">
                Have a backup file? You’ll see what’s in it before anything changes.
              </p>
              <button type="button" onClick={() => fileRef.current?.click()} className={quietButton}>
                Restore from a file…
              </button>
              <input
                ref={fileRef}
                id="backup-file-input"
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files[0];
                  e.target.value = ''; // so the same file can be picked again
                  if (file) choose(file);
                }}
              />
            </section>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm font-bold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
};

const BackupModal = ({ isOpen, onClose }) => (isOpen ? <BackupForm onClose={onClose} /> : null);

export default BackupModal;
