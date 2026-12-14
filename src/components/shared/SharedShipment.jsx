/**
 * SharedShipment — the page a shared link opens.
 *
 * Stands apart from the app on purpose. The reader may be a stranger to it, or may have
 * shipments of their own here, so nothing saved is read or changed unless they choose to
 * keep a copy. See `utils/shareLink.js`.
 */
import { useEffect, useMemo, useState } from 'react';
import LoadPlanView from '../load/LoadPlanView';
import AppUpdate from '../ui/AppUpdate';
import { useTheme } from '../../hooks/useTheme';
import { fmtCBM, resolveContainer } from '../../utils/calculations';
import { formatMoney } from '../../utils/costCompare';
import { computeFreight, fmtNum } from '../../utils/freight';
import { PALLETS } from '../../utils/loadPlan';
import { leaveNotice } from '../../utils/pendingNotice';
import { computeTotals } from '../../utils/shipmentItems';
import { leaveSharedCopy, readShareHash } from '../../utils/shareLink';

const REASONS = {
  damaged: 'The link is not complete. It may have been cut short by the app it was sent with. Ask the sender to send it again, or to send a file.',
  newer: 'This link was made with a newer version of the app. Reload the page to update, then try again.',
  browser: 'This browser is too old to open the link. Update it, or try another browser.',
};

const cardClass = 'rounded-2xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800/60 p-4 sm:p-5';
const primary = 'px-4 py-2 rounded-lg text-xs font-bold text-white bg-accent-600 hover:bg-accent-700';
const secondary =
  'px-4 py-2 rounded-lg text-xs font-bold border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 bg-white dark:bg-surface-800 hover:bg-surface-100 dark:hover:bg-surface-700';

/** Leaves the link behind, which loads the app afresh. */
const openApp = () => window.location.assign(window.location.pathname);

/* Someone who has the app here already may be on an old offline copy, and needs the offer
   to update. A stranger opening one link should not be made to download the whole app. */
const hasOfflineCopy = () => Boolean(navigator.serviceWorker?.controller);

const Page = ({ children }) => (
  <div className="min-h-screen bg-surface-50 dark:bg-surface-900 text-surface-800 dark:text-surface-100">
    {hasOfflineCopy() && <AppUpdate />}
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div className="flex items-center gap-2.5">
        <img src="/favicon.svg" alt="" width="32" height="32" className="w-8 h-8 rounded-lg" />
        <span className="text-sm font-bold text-surface-700 dark:text-surface-200">CBM Calculator</span>
      </div>
      {children}
    </div>
  </div>
);

const BadLink = ({ reason = 'damaged' }) => (
  <div className="min-h-screen flex items-center justify-center p-6 bg-surface-50 dark:bg-surface-900">
    <div className={`${cardClass} max-w-md space-y-3`} role="alert">
      <h1 className="text-lg font-bold text-surface-900 dark:text-surface-50">This link can’t be opened</h1>
      <p className="text-sm text-surface-600 dark:text-surface-300">{REASONS[reason]}</p>
      <button type="button" onClick={openApp} className={primary}>Open the calculator</button>
    </div>
  </div>
);

const size = (i) =>
  i.length > 0 && i.width > 0 && i.height > 0 ? `${i.length} × ${i.width} × ${i.height} ${i.unit}` : '–';

const ProductTable = ({ items, totals, prices, currency }) => {
  const num = 'text-right py-2 pl-4 tabular-nums whitespace-nowrap';
  const amount = (i) => (Number(i.unitPrice) || 0) * i.totalPcs;
  const heads = ['Carton size', 'Cartons', 'Pieces', 'Volume, m³', 'Gross weight, kg', ...(prices ? ['Unit price', 'Amount'] : [])];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-surface-500 dark:text-surface-300">
            <th scope="col" className="text-left font-semibold py-2">Product</th>
            {heads.map((h) => <th key={h} scope="col" className={`${num} font-semibold`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id} className="border-t border-surface-200 dark:border-surface-700">
              <th scope="row" className="text-left font-bold py-2 min-w-[9rem] break-words">
                {i.name}
                {i.sku && <span className="block font-medium text-[11px] text-surface-500 dark:text-surface-300">{i.sku}</span>}
              </th>
              <td className={num}>{size(i)}</td>
              <td className={num}>{fmtNum(i.quantity, 0)}</td>
              <td className={num}>{fmtNum(i.totalPcs, 0)}</td>
              <td className={num}>{fmtNum(i.cbmPerShipper * i.quantity, 3)}</td>
              <td className={num}>{i.grossWeightPerShipper > 0 ? fmtNum(i.grossWeightPerShipper * i.quantity) : '–'}</td>
              {prices && <td className={num}>{i.unitPrice > 0 ? `${currency} ${i.unitPrice}` : '–'}</td>}
              {prices && <td className={num}>{i.unitPrice > 0 ? formatMoney(amount(i), currency) : '–'}</td>}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-surface-300 dark:border-surface-600 font-bold">
            <th scope="row" className="text-left py-2">Total</th>
            <td />
            <td className={num}>{fmtNum(totals.shippers, 0)}</td>
            <td className={num}>{fmtNum(totals.totalPcs, 0)}</td>
            <td className={num}>{fmtNum(totals.cbm, 3)}</td>
            <td className={num}>{totals.grossWeight > 0 ? fmtNum(totals.grossWeight) : '–'}</td>
            {prices && <td />}
            {prices && <td className={num}>{formatMoney(items.reduce((n, i) => n + amount(i), 0), currency)}</td>}
          </tr>
        </tfoot>
      </table>
    </div>
  );
};

const SharedView = ({ shared }) => {
  const { title, from, items, meta, hasPrices, currency } = shared;
  const [failed, setFailed] = useState(false);
  const totals = useMemo(() => computeTotals(items), [items]);
  const container = useMemo(() => resolveContainer(meta.containerType, meta.customContainer), [meta]);
  const plan = useMemo(
    () => computeFreight({
      items, totals, mode: 'ocean_fcl', container: meta.containerType, customContainer: meta.customContainer,
      country: meta.destinationCountry, overrides: meta.ruleOverrides,
    }).containerPlan,
    [items, totals, meta]
  );

  const save = () => {
    if (!leaveSharedCopy({ title, items, meta })) {
      setFailed(true);
      return;
    }
    leaveNotice({ type: 'success', message: 'Saved to your shipments', detail: title });
    openApp();
  };

  return (
    <Page>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-surface-900 dark:text-surface-50 break-words">{title}</h1>
          <p className="text-sm text-surface-600 dark:text-surface-300 break-words">
            {[from && `From ${from}`, meta.poNumber && `Ref. ${meta.poNumber}`].filter(Boolean).join(' · ') || 'Shared shipment'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={save} className={primary}>Save a copy to edit</button>
          <button type="button" onClick={openApp} className={secondary}>Open the calculator</button>
        </div>
        {failed && (
          <p role="alert" className="w-full text-xs text-rose-600 dark:text-rose-400">
            Your browser is blocking storage, so a copy can’t be saved. Private windows often do this.
          </p>
        )}
      </header>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[
          ['Volume', `${fmtCBM(totals.cbm)} m³`],
          ['Gross weight', totals.grossWeight > 0 ? `${fmtNum(totals.grossWeight)} kg` : 'Not entered'],
          ['Cartons', fmtNum(totals.shippers, 0)],
          ['Pieces', fmtNum(totals.totalPcs, 0)],
        ].map(([term, value]) => (
          <div key={term} className="p-3 rounded-xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800/60">
            <dt className="text-xs text-surface-500 dark:text-surface-300">{term}</dt>
            <dd className="text-base font-bold text-surface-900 dark:text-surface-50">{value}</dd>
          </div>
        ))}
      </dl>

      {container?.internalCm && (
        <section className={cardClass} aria-labelledby="shared-load">
          <h2 id="shared-load" className="text-sm font-bold text-surface-900 dark:text-surface-50 mb-3">
            How it loads in a {container.label.replace(' (Usable)', '')}
            {meta.loading.pallet && `, on pallets (${PALLETS[meta.loading.pallet].label})`}
          </h2>
          {/* More time than in the app, where it runs on every change: a slower phone should
              reach the same plan the sender saw. */}
          <LoadPlanView
            readOnly budgetMs={2000} shipment={items} container={container} containerType={meta.containerType}
            customContainer={meta.customContainer} payloadKg={plan.payloadCapKg}
            loading={meta.loading} poNumber={meta.poNumber}
          />
        </section>
      )}

      <section className={cardClass} aria-labelledby="shared-products">
        <h2 id="shared-products" className="text-sm font-bold text-surface-900 dark:text-surface-50 mb-1">Products</h2>
        <ProductTable items={items} totals={totals} prices={hasPrices} currency={currency} />
      </section>

      <p className="text-[11px] text-surface-500 dark:text-surface-400">
        The figures are as the sender entered them. This shipment came inside the link: it is not stored on a server,
        and nothing of yours was changed by opening it.
      </p>
    </Page>
  );
};

const SharedShipment = ({ hash }) => {
  useTheme(); // applies the reader's light or dark setting
  const [result, setResult] = useState(null);
  useEffect(() => {
    let current = true;
    readShareHash(hash).then((r) => {
      if (current) setResult(r);
    });
    return () => {
      current = false;
    };
  }, [hash]);

  if (!result) return <Page><p className="text-sm">Opening the shipment…</p></Page>;
  return result.ok ? <SharedView shared={result.shared} /> : <BadLink reason={result.reason} />;
};

export default SharedShipment;
