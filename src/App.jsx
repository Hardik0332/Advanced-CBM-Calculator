/**
 * App.jsx — Root component.
 *
 * Wires custom hooks (useTheme, useShipment) to UI components.
 * This file is intentionally lean — all logic lives in hooks, all UI in components.
 */
import { useState, useCallback } from 'react';
import { useTheme } from './hooks/useTheme';
import { useShipment } from './hooks/useShipment';
import { useCompanyProfile } from './hooks/useCompanyProfile';
import { useAppMode } from './hooks/useAppMode';
import Header from './components/layout/Header';
import CustomCBMForm from './components/calculator/CustomCBMForm';
import ActiveShipment from './components/shipment/ActiveShipment';
import ProductDirectory from './components/directory/ProductDirectory';
import ManualAddModal from './components/modals/ManualAddModal';
import ImportWizardModal from './components/modals/ImportWizardModal';
import ProductSummaryModal from './components/modals/ProductSummaryModal';
import CompanyProfileModal from './components/modals/CompanyProfileModal';
import ShortcutsModal from './components/modals/ShortcutsModal';
import BackupModal from './components/modals/BackupModal';
import ModeIntro from './components/layout/ModeIntro';
import NoticeToast from './components/ui/NoticeToast';
import AppUpdate from './components/ui/AppUpdate';
import { useShortcut } from './hooks/useKeyboardShortcuts';
import { GUIDES, guidePath } from './utils/guideList';

function App() {
  const [summaryData, setSummaryData] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const { mode, setTheme } = useTheme();
  const {
    // Product directory
    products,
    filteredProducts,
    productSearch,
    setProductSearch,
    activeProductId,

    // Modal state
    importOpen,
    setImportOpen,
    manualAddOpen,
    setManualAddOpen,
    editingProduct,

    // Notices / undo
    notice,
    showNotice,
    dismissNotice,

    // Form
    form,
    updateForm,
    setFormCartons,
    setFormPack,
    unitSwitch,
    convertFormUnits,
    dismissUnitSwitch,
    previewCBM,
    canAdd,
    editingItemId,
    cancelItemEdit,
    formLoads,

    // Saved shipments
    shipments,
    activeShipmentId,
    shipmentActions,

    // Shipment
    shipment,
    flashId,
    poNumber,
    setPoNumber,
    containerType,
    setContainerType,
    customContainer,
    updateCustomContainer,
    freightMode,
    setFreightMode,

    // Trade metadata for the export documents
    trade,
    updateTradeMeta,
    exportMeta,

    // Country & carrier rule profiles
    destinationCountry,
    setDestinationCountry,
    carrierProfile,
    setCarrierProfile,
    ruleOverrides,
    updateRuleOverride,
    resetRuleOverrides,

    // Computed
    totals,
    freight,
    container,
    volumetricWeight,
    chargeableWeight,
    containerPct,
    payloadPct,
    containerPlan,

    // Handlers
    handleAddProductToShipment,
    handleImportComplete,
    handleSaveProduct,
    handleEditProduct,
    handleCloseManualModal,
    handleDeleteProduct,
    handleProductClick,
    handleAddToShipment,
    handleAddToDirectory,
    handleRemove,
    handleQuantityChange,
    updateItemTradeField,
    loading,
    updateLoading,
    setItemLoading,
    costs,
    setCosts,
    handling,
    setHandling,
    handleEditItem,
    handleDuplicateItem,
    clearShipment,
    clearDirectory,
    reportStorageError,
  } = useShipment();

  /* The company profile lives in its own hook and its own storage key: it outlives
     any single shipment and must survive "clear shipment". */
  const {
    company,
    updateCompany,
    addParty,
    updateParty,
    removeParty,
    setLogoFromFile,
    clearLogo,
  } = useCompanyProfile(reportStorageError);

  const { appMode, basic, setAppMode, showIntro } = useAppMode(
    products.length > 0 || shipments.some((s) => s.items.length > 0)
  );
  const changeAppMode = useCallback(
    (next) => {
      // Advanced works in pieces: hand over the count, not the carton entry behind it.
      updateForm('totalPcs', form.totalPcs);
      setAppMode(next);
    },
    [setAppMode, updateForm, form.totalPcs]
  );
  const openAdvanced = useCallback(() => {
    changeAppMode('advanced');
    window.scrollTo({ top: 0 });
  }, [changeAppMode]);

  // Stable callbacks to prevent re-renders of memoized modal children
  const handleCloseImport   = useCallback(() => setImportOpen(false), [setImportOpen]);
  const handleCloseSummary  = useCallback(() => setSummaryData(null), []);
  const handleOpenProfile   = useCallback(() => setProfileOpen(true), []);
  const handleCloseProfile  = useCallback(() => setProfileOpen(false), []);

  useShortcut(['mod+i'], () => setImportOpen(true));
  useShortcut(['?'], () => {
    if (!basic) setShortcutsOpen(true);
  });
  // The search box is only there once the directory has products.
  useShortcut(['/', 'mod+k'], () => document.getElementById('product-search')?.focus());

  return (
    <div className="min-h-screen bg-surface-50 dark:bg-surface-900">
      {/* ── Notice / undo toast ── */}
      <NoticeToast notice={notice} onDismiss={dismissNotice} />
      <AppUpdate />

      <div className="relative z-10 max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* ── HEADER ── */}
        <Header mode={mode} setTheme={setTheme} onOpenProfile={handleOpenProfile}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenBackup={() => setBackupOpen(true)}
          appMode={appMode} setAppMode={changeAppMode} />

        {showIntro && <ModeIntro setAppMode={changeAppMode} />}

        {/* ── MAIN GRID ── */}
        <main className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6">
          {/* Left: Custom CBM Form */}
          <CustomCBMForm
            key={appMode} // Multi-Tier's half-typed numbers do not carry over
            basic={basic}
            setFormCartons={setFormCartons}
            setFormPack={setFormPack}
            form={form}
            updateForm={updateForm}
            unitSwitch={unitSwitch}
            convertFormUnits={convertFormUnits}
            dismissUnitSwitch={dismissUnitSwitch}
            previewCBM={previewCBM}
            canAdd={canAdd}
            isEditingItem={Boolean(editingItemId)}
            cancelItemEdit={cancelItemEdit}
            formLoads={formLoads}
            handleAddToShipment={handleAddToShipment}
            handleAddToDirectory={handleAddToDirectory}
            products={products}
            handleProductClick={handleProductClick}
            activeProductId={activeProductId}
          />

          {/* Middle: Active Shipment */}
          <ActiveShipment
            basic={basic}
            onOpenAdvanced={openAdvanced}
            onNotice={showNotice}
            shipments={shipments}
            activeShipmentId={activeShipmentId}
            shipmentActions={shipmentActions}
            shipment={shipment}
            flashId={flashId}
            editingItemId={editingItemId}
            poNumber={poNumber}
            setPoNumber={setPoNumber}
            containerType={containerType}
            setContainerType={setContainerType}
            customContainer={customContainer}
            updateCustomContainer={updateCustomContainer}
            freightMode={freightMode}
            setFreightMode={setFreightMode}
            destinationCountry={destinationCountry}
            setDestinationCountry={setDestinationCountry}
            carrierProfile={carrierProfile}
            setCarrierProfile={setCarrierProfile}
            ruleOverrides={ruleOverrides}
            updateRuleOverride={updateRuleOverride}
            resetRuleOverrides={resetRuleOverrides}
            trade={trade}
            updateTradeMeta={updateTradeMeta}
            exportMeta={exportMeta}
            company={company}
            onOpenProfile={handleOpenProfile}
            products={products}
            totals={totals}
            freight={freight}
            container={container}
            volumetricWeight={volumetricWeight}
            chargeableWeight={chargeableWeight}
            containerPct={containerPct}
            payloadPct={payloadPct}
            containerPlan={containerPlan}
            handleRemove={handleRemove}
            handleQuantityChange={handleQuantityChange}
            updateItemTradeField={updateItemTradeField}
            loading={loading}
            updateLoading={updateLoading}
            setItemLoading={setItemLoading}
            costs={costs}
            setCosts={setCosts}
            handling={handling}
            setHandling={setHandling}
            handleEditItem={handleEditItem}
            handleDuplicateItem={handleDuplicateItem}
            clearShipment={clearShipment}
            handleAddProductToShipment={handleAddProductToShipment}
          />

          {/* Right: Product Directory */}
          <ProductDirectory
            basic={basic}
            products={products}
            filteredProducts={filteredProducts}
            productSearch={productSearch}
            setProductSearch={setProductSearch}
            activeProductId={activeProductId}
            handleProductClick={handleProductClick}
            setManualAddOpen={setManualAddOpen}
            setImportOpen={setImportOpen}
            handleEditProduct={handleEditProduct}
            handleDeleteProduct={handleDeleteProduct}
            setSummaryData={setSummaryData}
            clearDirectory={clearDirectory}
          />
        </main>

        <footer className="mt-8 text-center text-xs text-surface-600 dark:text-surface-400 pb-6">
          <nav aria-label="Guides" className="mb-3 flex flex-wrap justify-center gap-x-4 gap-y-1.5">
            {GUIDES.map((g) => (
              <a key={g.slug} href={guidePath(g.slug)} className="underline underline-offset-2 hover:text-accent-600 dark:hover:text-accent-300">
                {g.short}
              </a>
            ))}
          </nav>
          CBM Calculator Dashboard &nbsp;·&nbsp; Volume in m³ &nbsp;·&nbsp;
          Weight in kg
        </footer>
      </div>

      {/* ── Modals ── */}
      <ImportWizardModal
        isOpen={importOpen}
        onClose={handleCloseImport}
        onImport={handleImportComplete}
        existingProducts={products}
      />
      <ManualAddModal
        basic={basic}
        isOpen={manualAddOpen}
        onClose={handleCloseManualModal}
        onSave={handleSaveProduct}
        editingProduct={editingProduct}
      />
      <ProductSummaryModal
        isOpen={!!summaryData}
        onClose={handleCloseSummary}
        data={summaryData}
      />
      <CompanyProfileModal
        isOpen={profileOpen}
        onClose={handleCloseProfile}
        company={company}
        updateCompany={updateCompany}
        addParty={addParty}
        updateParty={updateParty}
        removeParty={removeParty}
        setLogoFromFile={setLogoFromFile}
        clearLogo={clearLogo}
      />
      <BackupModal isOpen={backupOpen} onClose={() => setBackupOpen(false)} />
      <ShortcutsModal isOpen={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

export default App;
