/** Basic's one export: the shipment summary as a PDF, with nothing to choose. */
import { useState } from 'react';
import { PdfIcon } from '../icons/Icons';
import { exportPDF } from '../../utils/exporting';
import { useShortcut } from '../../hooks/useKeyboardShortcuts';

const QuickPdfButton = ({ exportArgs, needed, onNotice }) => {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const out = await exportPDF(exportArgs, {
        documents: { packingList: false, shipmentSummary: true, commercialInvoice: false },
        simple: { needed },
      });
      onNotice?.({ type: 'success', message: 'PDF downloaded', detail: out.warnings[0] || out.files[0] });
    } catch (err) {
      onNotice?.({ type: 'error', message: 'The PDF could not be made', detail: err instanceof Error ? err.message : '' }, 8000);
    } finally {
      setBusy(false);
    }
  };
  useShortcut(['mod+e'], run);

  return (
    <button
      id="quick-pdf-btn"
      type="button"
      onClick={run}
      disabled={busy}
      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700 border border-accent-600 shadow-panel disabled:opacity-60"
    >
      <PdfIcon /> {busy ? 'Making PDF…' : 'Download PDF'}
    </button>
  );
};

export default QuickPdfButton;
