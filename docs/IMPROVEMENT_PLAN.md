# CBM Calculator — v2 Hardening, Export Overhaul & Email

> Working plan. Phases are independently shippable — add items under any phase before we start coding.

## Context

The app (React 19 + Vite 8, 100% client-side, Firebase Hosting) works well for clean data
entered by hand, but three things limit it in real use:

1. **It assumes well-formed data.** Import silently coerces unparseable cells to `0`
   (`sanitizeNumeric` in [fileParser.js:46](../src/utils/fileParser.js#L46)), auto-maps headers on a
   first-substring-wins basis so column *order* decides the mapping
   ([fileParser.js:240](../src/utils/fileParser.js#L240)), and there is no schema validation on
   `localStorage` load — a legacy or hand-edited record with a missing `netWeightPerUnit` crashes
   the PDF export at [exporting.js:181](../src/utils/exporting.js#L181) and the item row at
   [ActiveShipment.jsx:252](../src/components/shipment/ActiveShipment.jsx#L252). No ErrorBoundary
   exists, so any such crash is a white screen with no recovery path.
2. **Exports are thin and inconsistent.** CSV ignores container/freight entirely despite the
   comment claiming parity with Excel ([exporting.js:119](../src/utils/exporting.js#L119)); Excel
   appends summary rows whose values land in the `L` column
   ([exporting.js:94](../src/utils/exporting.js#L94)); the PDF is a single table with no letterhead,
   no page numbers, no overflow guard, and no Unicode font. None of them carry the trade data a
   real packing list needs.
3. **There is no way to send a document to anyone.**

Additionally the README advertises "offline-capable" but there is no service worker, `firebase.json`
sends `no-store` on every route, and the fonts load from the Google CDN — so it is not. The main
bundle is **1.22 MB un-gzipped** because `xlsx`, `jspdf` and `papaparse` are all eagerly imported.

**Outcome:** an app that ingests whatever spreadsheet a logistics user has, produces auditable
trade documents (Packing List / Shipment Summary / Commercial Invoice), emails them without a
backend, survives corrupt state, and genuinely works offline.

### Decisions locked in

| Question | Choice |
|---|---|
| Email delivery | **No backend.** Web Share API → `.eml` download → `mailto:` fallback |
| PDF scope | **Full document suite** + reusable Company Profile |
| Data hardening | **Full** — parsing, schema versioning, IndexedDB, ErrorBoundary, backup/restore |
| Extras | PWA/offline, saved shipments, carrier rounding rules, a11y + keyboard |
| Country rules | **Destination-country + carrier profiles** — see [COUNTRY_FREIGHT_RULES.md](COUNTRY_FREIGHT_RULES.md) |

---

## Architecture

Preserve the existing separation — pure logic in `utils/`, state in `hooks/`, UI in `components/`.
New modules follow it:

```
src/utils/
  numbers.js              # parseFlexibleNumber, safeNum, clampInt, roundUpTo, detectColumnLocale
  schema.js               # SCHEMA_VERSION, normalizeProduct/ShipmentItem, migrate, isPlausible
  storage.js              # safe localStorage wrapper, IndexedDB rawData store, backup/restore
  headerMap.js            # scored header→field assignment (replaces autoMapHeaders internals)
  freight.js              # per-piece volumetric, carrier rounding, revenue tons, workings[]
  countryProfiles.js      # destination country → road GVW cap, units, measurement ton
  carrierProfiles.js      # carrier/service → volumetric divisor, rounding step
  numberToWords.js        # invoice amount in words (INR lakh/crore + international)
  share.js                # Web Share / .eml / mailto builders
  export/
    rows.js               # SINGLE source of truth for all export row/summary building
    excel.js  csv.js
    pdf/theme.js  pdf/layout.js  pdf/packingList.js  pdf/shipmentSummary.js
    pdf/commercialInvoice.js  pdf/index.js  pdf/unicodeFont.js
src/hooks/
  useCompanyProfile.js    useShipments.js    useKeyboardShortcuts.js
src/components/
  ui/Modal.jsx            # shared accessible modal shell (focus trap, Esc, scroll lock)
  ui/ErrorBoundary.jsx
  modals/ExportModal.jsx  modals/EmailShareModal.jsx  modals/CompanyProfileModal.jsx
  shipment/ShipmentSwitcher.jsx  shipment/ShipmentDetailsPanel.jsx
  shipment/ShipmentRulesPanel.jsx   # destination + carrier dropdowns, governing-limit banner
```

Reuse without rewriting: `toCm`/`fromCm`/`convertDim`/`calcCBM`/`fmtCBM`/`CONTAINERS`/
`containersNeeded` ([calculations.js](../src/utils/calculations.js)), `compositeKey`/`mergeProducts`
([deduplication.js](../src/utils/deduplication.js)), `showNotice`/undo toast pattern
([useShipment.js:86](../src/hooks/useShipment.js#L86), [NoticeToast.jsx](../src/components/ui/NoticeToast.jsx)),
`FormInput` ([FormInput.jsx](../src/components/ui/FormInput.jsx)), and the debounced-persist +
`reportStorageError` pattern already in `useShipment`.

---

## Phase 0 — Foundation & crash-safety

No user-visible feature change; unblocks every later phase.

**`utils/numbers.js`**
- `parseFlexibleNumber(v)` → `number | null` (**null, not 0**, when unparseable). Handles:
  unicode minus/full-width digits, NBSP & thin-space grouping, currency symbols & unit words,
  `(5)` accounting negatives, `1/2` and `1 1/2` fractions, `1.2e3` scientific, trailing `%`,
  `5-10` ranges (takes first), and — the important one — **decimal-separator disambiguation**:
  when both `,` and `.` appear the *last* one is the decimal; when only one appears, decide from
  digit-group shape.
- `detectColumnLocale(samples)` → resolves the genuinely ambiguous `1,234` case **per column**
  rather than per cell, then the whole column parses under one decision.
- `safeNum(v, fallback = 0)`, `clampInt(v, min, max)`, `roundUpTo(v, step)`.
- Keep `sanitizeNumeric` in `fileParser.js` as a thin `parseFlexibleNumber(v) ?? 0` wrapper so the
  existing assertions in [fileParser.test.js](../src/utils/fileParser.test.js) still hold.

**`utils/schema.js`** — `SCHEMA_VERSION = 1`. `normalizeProduct` / `normalizeShipmentItem` coerce
every numeric field through `safeNum`, guarantee `name` is a non-empty string, default `unit`,
clamp negatives to 0, and drop non-object entries. `migrate(raw)` handles: non-array payloads,
`v0` (current, unversioned) → `v1`, and unknown-future → refuse and preserve. Wire into the three
`useState` initialisers in [useShipment.js:67](../src/hooks/useShipment.js#L67), `loadShipment`, `loadMeta`.

**`utils/storage.js`** — `readJSON/writeJSON` with quota handling (reuse `reportStorageError`),
`estimateUsage()`, `exportBackup()` → single JSON of every key + version, `importBackup(file)` with
a confirm step, and an IndexedDB store (`cbm-raw-data`, keyed by product id) so imported `rawData`
**survives a refresh** — today it is stripped before persisting
([useShipment.js:117](../src/hooks/useShipment.js#L117)), so the Product Summary modal goes blank
after reload.

**`components/ui/ErrorBoundary.jsx`** — wraps `<App/>` in [main.jsx](../src/main.jsx). Recovery screen:
error digest, **Download backup**, **Reset shipment only**, **Reset everything**, Reload.

**`components/ui/Modal.jsx`** — `role="dialog"`, `aria-modal`, `aria-labelledby`, focus-trap,
Escape, focus restore, body scroll lock with scrollbar-width compensation. Retrofit all four
existing modals onto it (they currently have none of this).

**Known bugs fixed in this phase**

| Bug | Location |
|---|---|
| `.toFixed()` on possibly-undefined weights → crash | [exporting.js:181](../src/utils/exporting.js#L181), [ActiveShipment.jsx:252](../src/components/shipment/ActiveShipment.jsx#L252) |
| CSV has no UTF-8 BOM → mojibake in Excel | [exporting.js:121](../src/utils/exporting.js#L121) |
| Excel summary values land in the `L` column | [exporting.js:94](../src/utils/exporting.js#L94) |
| `packingString` falls back to the numeric pack size, forcing a display hack | [fileParser.js:343](../src/utils/fileParser.js#L343) → [ActiveShipment.jsx:256](../src/components/shipment/ActiveShipment.jsx#L256) |
| `Math.max(1, NaN)` → NaN quantity poisons all totals | [useShipment.js:503](../src/hooks/useShipment.js#L503) |
| Filename keeps `/ \ : * ? " < > \|` from the PO → invalid on Windows | [exporting.js:28](../src/utils/exporting.js#L28) |
| `toISOString()` date is UTC → off-by-one for negative offsets | [exporting.js:29](../src/utils/exporting.js#L29) |
| `fmtCBM` emits `-1.000000` / `Infinity` for bad input | [calculations.js:66](../src/utils/calculations.js#L66) |

---

## Phase 1 — Import hardening ("any data the user gives")

**`utils/headerMap.js`** — replaces the substring loop in
[fileParser.js:240](../src/utils/fileParser.js#L240). Build a full `field × header` score matrix
(exact 100 → startsWith 70 → contains 40 + alias length → token overlap 30 → fuzzy 20), then
**greedily assign highest-scoring pairs, consuming both the field and the header**. This kills the
current failure where a file containing both `Product Name` and `Description` maps `name` to
whichever appears first. Scores below threshold stay unmapped. Surface a
`high / medium / confirm` confidence badge per field in the wizard.

New mappable fields: `unit` (**per-row** — today one global unit is forced on the whole file),
`quantity`/`cartons`, `hsCode`, `unitPrice`, `currency`, `origin`, `sku`, `marks`.

**Import target toggle** in `ColumnMappingStep`: *Directory* (today's behaviour) or **Shipment** —
a file with a quantity column becomes a priced, quantified shipment in one step.

**Unit inference**: if the file has a CBM column, compute CBM from the dims under each candidate
unit and pick the one matching within 2% — the strongest possible signal. Otherwise use
median-magnitude heuristics (median dim > 2500 with unit `cm` ⇒ probably mm). Never auto-switch:
show a dismissible one-click banner.

**Row triage** — extend the existing `new`/`skipped` tagging in
[applyMapping](../src/utils/fileParser.js#L355) with a **`warn`** tier: gross < net, CBM > 100 m³ per
shipper, dimension ratio > 100:1, zero weights, or a mapped CBM column disagreeing with computed
CBM by > 5%. Skip reasons expand to *Unparseable Numbers*, *Zero/Negative Dimension*, *Blank Name*.
Add a **"Download rejected rows (CSV)"** button so nothing is ever silently discarded.

**Scale limits** — file-size guard (~25 MB) and row cap (~50 000) with a clear message; move the
synchronous `XLSX.read` at [fileParser.js:82](../src/utils/fileParser.js#L82) into a Web Worker so a
large workbook no longer freezes the tab; chunk the preview.

**Delimiter auto-detect** for combined dimension columns (`x`, `X`, `×`, `*`, `by`, `/`, `-`)
instead of defaulting to `x`.

---

## Phase 2 — Freight & container accuracy

**`utils/freight.js`** — one entry point returning an auditable result:

```js
computeFreight({ items, totals, mode, container }) → {
  grossKg, volumetricKg, chargeableKg, chargeableBilled, revenueTons,
  basis: 'gross' | 'volumetric', workings: [{ label, expression, value }], containerPlan
}
```

| Mode | Rule now | Rule after |
|---|---|---|
| Air | aggregate CBM × 167 | per-piece cm³ ÷ 6000, summed, chargeable **rounded up to next 0.5 kg** (IATA TACT) |
| Courier | aggregate CBM × 200 | per-piece cm³ ÷ 5000, chargeable **rounded up to next 1.0 kg** |
| Ocean LCL | `max(gross, cbm × 1000)` | **revenue tons** = `max(CBM, tonnes)`, rounded up; shown as RT |
| Ocean FCL | gross | unchanged (correct today) |

`workings[]` renders both in the UI and in the PDF, so every billed number is traceable — this is
the "accurate details" payoff. Add `45hc` (≈76 m³ usable / 28,500 kg ISO net payload — see
[COUNTRY_FREIGHT_RULES.md §3](COUNTRY_FREIGHT_RULES.md)), an **LCL / no container** option,
and a **custom container** (user-entered usable CBM + max payload). Extend `CONTAINERS` entries
with internal L/W/H, door dimensions and TEU for the summary document. Keep
`FREIGHT_MODES[].volumetricFactor` for persisted-meta and test back-compat, but route all display
and export through `freight.js`.

---

## Phase 2b — Country & carrier rule profiles

Full research and every cited figure: **[COUNTRY_FREIGHT_RULES.md](COUNTRY_FREIGHT_RULES.md)**.

**Key finding: CBM itself does not vary by country** — `L×W×H÷1e6` is geometry, so
[`calcCBM`](../src/utils/calculations.js#L56) stays country-agnostic. Four *other* things vary, and
they split across two independent selectors:

| Selector | Controls | Why |
|---|---|---|
| **Destination country** | Road-legal payload cap, units, measurement-ton definition | National law |
| **Carrier & service** | Volumetric divisor, rounding step | Carrier tariff — *not* destination |

Both default to today's exact behaviour when untouched, per your requirement.

**The payoff.** The app currently reports ISO container ratings as universally achievable. They are
not. For a 40′ HC:

| Lane | Governing limit | Practical payload | vs ISO 26,545 kg |
|---|---|---|---|
| **US road** | 80,000 lb federal GVW | **≈21,466 kg** | **−19% — ISO rating is unreachable** |
| EU road @ 44 t | ISO container rating | 28,565 kg available | ISO binds ✅ |

A user planning a US-bound 40′ HC to today's 26,500 kg figure builds a load ~5 t over the legal
highway limit. This phase fixes that.

**`utils/countryProfiles.js`** — `roadMaxGvwKg`, `axleLimits`, `railMaxGrossKg`,
`typicalTractorKg`/`typicalChassisKg` (editable estimates), `measurementTonM3`, `preferredUnits`,
`bridgeFormula`. Verified entries: `US`, `EU_44T`, `EU_40T`, `GB`, `SE`, `FI`, `DE`, `DK`, `NL`, `IT`,
plus `DEFAULT` = current behaviour. Every other country maps to a documented regional family with the
mapping **visible and editable**, not hidden — an exhaustive 195-country table is neither achievable
nor verifiable, and most of what would fill it is carrier-determined anyway.

**`utils/carrierProfiles.js`** — divisor + rounding per carrier/service. Verified: DHL Express 5000
(**UAE 4000** — the one genuinely country-scoped divisor, and it is scoped to *origin*), FedEx Intl
5000, UPS US retail 6000, USPS Domestic 7000, Canada Post variants, plus `CUSTOM`. Divisors are
routinely renegotiated per contract, so **every field must be user-editable** — the most important
UX requirement in the research.

**Resolution order**, surfaced in the UI rather than applied silently:
```
explicit user override → carrier/service profile → destination country profile → DEFAULT
```

**Integration** — `computeFreight` (Phase 2) takes `{ countryProfile, carrierProfile }` and pushes
every resolved cap into `workings[]`, so the UI and PDF both state *"Payload capped at 21,466 kg by
US federal 80,000 lb GVW, not the ISO 26,545 kg rating"*. `ShipmentRulesPanel` renders the two
dropdowns plus a governing-limit banner with a `[why?]` link to the citation. Never silently change a
number the user already saw — strike it through and give the reason. Container capacity in
[`containersNeeded`](../src/utils/calculations.js#L133) gains a third constraint alongside volume and
ISO payload: **road-legal payload**, so `limitedBy` becomes `'volume' | 'weight' | 'road'`.

**Also from the research** — add 45′ HC (86.1 m³ geometric → ~76 m³ usable, 28,500 kg); make
container tare editable (ISO does not fix tare — it varies by build); note that ISO 668:2013 Amd 1
raised the ceiling to 36,000 kg but most of the fleet has not caught up, so 30,480 kg stays the
planning default.

**Verify before shipping** (marked `[U]` in the report — sourcing gaps, not invented numbers):
IATA's 0.5 kg round-up, ocean LCL's 1 CBM = 1,000 kg, EU road groupage 333 kg/m³ + loading-metre
allowances, and road limits for India, China, Brazil, Australia, Canada. `WebSearch` was unavailable
this pass and the carrier/IATA sites either block automated access or publish only in paid TACT.

---

## Phase 3 — Export overhaul

### Single source of truth

`utils/export/rows.js` — `buildItemRows`, `buildTotalsRow`, `buildSummaryPairs`,
`buildContainerPlanRows`, `buildInvoiceRows`. All three exporters consume these, which structurally
prevents the current Excel/CSV divergence. Keep the existing precision policy from
[exporting.js:1-23](../src/utils/exporting.js#L1-L23): raw numerics in spreadsheets, formatted strings
only in the PDF.

### Excel — multi-sheet workbook

| Sheet | Contents |
|---|---|
| Summary | Company block, PO/invoice/date, totals, chargeable-weight `workings`, mode, container plan |
| Packing List | Full item table — frozen header, autofilter, per-column number formats, bold TOTALS |
| Item Breakdown | Dims in original unit **and** cm, CBM/shipper & total, volumetric, net/gross per pc & per shipper, partial-box flag |
| Container Plan | Containers by volume vs weight, per-container fill, remaining margin |
| Directory | Product catalog (toggle) |
| Raw Import Data | Original imported columns from IndexedDB (toggle) |

`aoa_to_sheet` for the layout-heavy Summary, `json_to_sheet` for tables; set `!cols` (already
done), `!merges`, `!freeze`, `!autofilter`, and `cell.z` number formats — verify each against the
installed SheetJS build and degrade gracefully if unsupported.

### CSV

BOM + CRLF (Excel-safe), plus a selector for **which** table to emit (Packing list / Item
breakdown / Container plan / Directory) so CSV output is complete rather than a lossy subset.

### PDF document suite

`pdf/theme.js` (palette from the Tailwind accent `#0d7d6e`, mm geometry) and `pdf/layout.js`
(`letterhead`, `partyBox`, `ensureSpace`, `wrapText`, `pageFooter`, `utilizationBar`).

- **Packing List** — Shipper / Consignee / Notify boxes, Marks & Numbers, transport block (mode,
  vessel/flight, POL/POD, Incoterm), item table (#, Marks, Description, HS Code, Pack, Cartons,
  Total Pcs, Dims, CBM/ctn, Total CBM, Net kg, Gross kg), per-page running subtotal via
  `didDrawPage`, grand totals, declaration + signature block.
- **Shipment Summary** — totals cards, the `workings[]` derivation table, container plan,
  utilization bars drawn with `doc.rect`, top-10-by-CBM, notes.
- **Commercial Invoice** — invoice no./date, seller/buyer, payment terms, unit price & amount,
  subtotal + freight + insurance + total, **amount in words** (`numberToWords.js`), declaration.

Cross-cutting fixes: `ensureSpace()` before every post-table block (the current
`doc.text(..., finalY)` at [exporting.js:225](../src/utils/exporting.js#L225) can render off the last
page); `splitTextToSize` everywhere instead of raw `doc.text`; real `Page X of Y` in a second pass;
auto orientation (portrait ≤ 8 columns, else landscape); A4/Letter from the profile.

**Unicode** (`pdf/unicodeFont.js`) — jsPDF's default Helvetica is WinAnsi, so non-Latin product
names currently render as garbage. Detect out-of-range characters and only then dynamically
`import()` a base64 Noto Sans chunk (Latin-Ext + Devanagari) and register it via
`addFileToVFS`/`addFont`. Lazy so the default bundle is unaffected; if a script isn't covered, warn
via `showNotice` rather than emitting silent `?`s.

### Company Profile + shipment trade metadata

`useCompanyProfile.js` (key `cbm-company`): name, address, GST/IEC/CIN, phone, email, website,
logo (client-side canvas-resized to ≤ 600 px / 300 KB), default Incoterm, currency, paper size, and
a saved **parties book** (shipper/consignee/notify). Edited via `CompanyProfileModal` from
[Header.jsx](../src/components/layout/Header.jsx).

Shipment meta gains `invoiceNo`, `invoiceDate`, `shipperId`, `consigneeId`, `notifyId`, `incoterm`,
`portOfLoading`, `portOfDischarge`, `vesselFlight`, `marksNumbers`, `currency`, `freightCharge`,
`insuranceCharge`, `notes` — behind a collapsible `ShipmentDetailsPanel` so the three-panel layout
stays lean. Per-item `hsCode`, `unitPrice`, `notes`, editable inline and importable.

`ExportModal` replaces the three loose buttons at
[ActiveShipment.jsx:158-193](../src/components/shipment/ActiveShipment.jsx#L158-L193): pick format,
pick documents, pick sheets, one PDF or separate files, then Download or **Email**.

### Bundle split (prerequisite, not optional)

`xlsx` + `jspdf` + `papaparse` are eagerly imported today → 1.22 MB main chunk. Convert every
export entry point to `async` with a dynamic `import()` inside, and add
`build.rollupOptions.manualChunks` in [vite.config.js](../vite.config.js). Callers become `await`-ed
— a deliberate API change, needed before adding a font chunk.

**Implementation note — `manualChunks` per library made it worse, not better.** Naming a chunk
per library promotes that chunk into the *entry's static import list*, so the built
`index.html` gained `<link rel="modulepreload">` for all 431 kB of jsPDF and the entry chunk
opened with `import { i } from "./vendor-pdf-….js"` — fetched on every visit, for a button most
visitors never press. Rollup says so out loud (`INEFFECTIVE_DYNAMIC_IMPORT`) once a module is
both statically and dynamically imported. Two changes were needed beyond the `import()` calls:

- **`utils/export/catalog.js`** — the option catalogues (which sheets, tables, documents exist)
  had to move out of `excel.js` / `csv.js` / `pdf/index.js`. `ExportModal` needs the labels at
  first paint, so importing a label was statically importing the renderer, and SheetJS with it.
  Descriptions live in the catalogue; implementations attach by key.
- **Drop the per-library `manualChunks` rules entirely** and let Rollup's own dynamic-import
  splitting work. Only React is force-grouped, because it genuinely *is* a static dependency.

Also lazy-loaded `fileParser.js`'s own `Papa`/`XLSX` imports — the *import* side, which was a
second eager copy of the same 510 kB — and only the parser a given file needs: a CSV no longer
pulls in SheetJS at all.

Result: first paint fetches the entry (238 kB), React (190 kB) and the runtime (0.6 kB). The
~1.32 MB of export/import libraries are all `isDynamicEntry` and load on first use.

---

## Phase 4 — Email / share (no backend)

`utils/share.js`, three tiers, chosen automatically:

1. **`navigator.share({ files })`** when `navigator.canShare({files:[f]})` — mobile & Safari hand
   the PDF straight to Gmail/Mail/WhatsApp. Swallow `AbortError`; fall through on `NotAllowedError`.
2. **`.eml` download** — build an RFC 822 message with the PDF as a base64 MIME part. Opening it
   launches Outlook / Apple Mail / Thunderbird **with the attachment already attached**. This is the
   desktop primary; it needs no service, no key, and works offline. *(Caveat found in testing: new
   Outlook reads the message and refuses the attachment — see `X-Unsent` below.)*
3. **`mailto:` draft + PDF download** — universal fallback. Body capped ≈1800 chars for client URL
   limits; toast explains the one manual attach step.

`EmailShareModal`: To / Cc with validation, templated subject (`Packing List — {PO} — {date}`),
pre-filled editable body from `buildMailBody(ctx)` (totals, chargeable weight, container plan, first
20 items + "…and N more"), document picker, and **Copy summary to clipboard** — which works
everywhere including Gmail web and Outlook Web.

**Implementation note — five things the plan did not anticipate.**

- **The exporters had to learn to *not* save.** `exportPDF` / `exportExcel` gained
  `output: 'download' | 'blob'`; `download` stays the default and keeps calling `doc.save()` and
  `XLSX.writeFile()`, so the existing render tests never notice. Email needs the bytes, not a file
  in the Downloads folder, and `artifacts: [{ filename, mime, blob }]` is what both `.eml` MIME
  parts and `navigator.share({ files })` are built from. Without this there is nothing to attach.
- **Sharing is two taps, not one.** `navigator.share()` needs transient activation, and rendering a
  PDF means loading jsPDF and awaiting it — which spends the gesture that got us there and earns a
  `NotAllowedError` on iOS. So the share tier prepares on the first press and shares on the second.
  That is also the only point at which the file name and size can be shown before anything leaves
  the browser, so the constraint bought a feature.
- **The cap is on the URL, not the body, and the line break is CRLF.** "≈1800 chars of body" is not
  measurable up front: percent-encoding is not a fixed ratio, and the recipient list is inside the
  same URL. `buildMailtoUrl` binary-searches the body against a 1900-char *whole-URL* budget — the
  real limit is the Windows `ShellExecute` command line, not the browser. When even the truncation
  notice will not fit, it sheds in order of what the recipient can least afford to lose: body, then
  subject, then Cc, reporting each in `dropped` so the toast can say what went. `to` is never shed —
  a mailto with no recipient is not a smaller draft, it is a different one. The first attempt got
  this wrong in a way worth recording: the bare fallback was `build('')`, which still carried the
  subject and the Cc list, so a long subject returned a URL *over* the cap while reporting
  `truncated: true` — precisely the silent truncation the cap exists to prevent. Separately, RFC 6068
  wants `%0D%0A` for a body line break; `encodeURIComponent` on a JS newline gives bare `%0A`, and
  Outlook renders the entire summary as one run-on line when it gets one. `share.test.js` caught
  both. `dropped` then had to reach the user, which took a second pass: the modal's note still read
  "the summary was shortened" no matter which fields had gone, so `mailtoNote` now names them —
  and a shortened body reports `dropped: []` rather than `['body']`, because the text is in front of
  the user and claiming it vanished would be its own lie. The note lives in `share.js`, beside the
  ladder, so whoever adds a rung sees that it needs wording; the eslint `react-refresh` rule
  independently forbids exporting it from the component file, which pointed the same way.
- **A header is 7-bit and 998 characters, and both limits are reachable from the UI.** Two defects
  found by asking "what does a real user type into this?" rather than by a failing test. First,
  `exportFileName` builds the attachment name from the user-typed PO number and strips only the
  characters *Windows* forbids in a path — so `packing-list_TEKLİF-Ünal_2026-08-22.pdf` reaches
  `Content-Disposition`, where raw 8-bit bytes are illegal and arrive as mojibake or as an
  attachment with no name. Fixed with RFC 2231: an ASCII `filename="…"` for old clients plus
  `filename*=UTF-8''…` percent-encoded, escaping `*`, `'` and the parens that `encodeURIComponent`
  leaves alone. Second, `parseRecipients` deliberately accepts a column pasted out of a spreadsheet,
  and thirty addresses is a ~1200-character `To:` — past RFC 5322's hard limit, where a relay may
  reject or cut the line. `foldHeader` breaks at the commas only, never inside an addr-spec and
  never inside an encoded-word, and the tests assert the unfolded header is byte-identical to the
  addresses it was given.
- **`X-Unsent: 1` is a request, not a guarantee.** Classic Outlook opens the `.eml` as an editable
  draft ready to send. Apple Mail and Thunderbird open it read-only, so sending it on means Forward
  or "Edit as new". The status message says exactly that rather than claiming a draft is waiting.
- **New Outlook parses the message and then loses the file, and no message can fix that.** Found in
  manual testing (step 6), not by a test: the client Windows 11 now ships by default uploads
  attachments to its server instead of attaching a local file, so it opens the compose window with
  the subject, the body and the *correct* filename — Turkish `İ`/`Ü` intact, which proves it read the
  `filename*=UTF-8''` parameter — and an error where the attachment should be. The `.eml` was
  verified byte-exact against the source blob first, so this is the client's step, not ours. Two
  consequences: the note had to stop saying "Outlook" unqualified (`emlNote`, beside `buildEml`, for
  the same reason `mailtoNote` sits beside the shed ladder), and the tier had to stop dead-ending —
  it downloaded only the `.eml`, so a refused attachment left nothing on disk to attach by hand.
  The status block now offers the documents on a button. A button rather than a second download for
  everyone, because the blobs are already in memory and most clients do attach; and the artifacts
  ride on the status object rather than being read back off `prepared`, so changing the document
  selection afterwards cannot swap the files out from under the note or make the button vanish while
  the note is still telling the user to press it.

`EmailShareModal` also carries no synchronising effects: the form is a child mounted only while the
panel is open (unmounting *is* the reset, which also fixes reading a stale document selection from
the export panel), and subject, body, delivery tier and the prepared attachment are each an
override-or-auto pair — `subjectEdit ?? autoSubject`, `bundle?.signature === signature ? bundle
: null` — rather than a value an effect copies into state. `react-hooks/set-state-in-effect` flags
the alternative, and it is right to: changing the document selection after preparing must not mail
the previous set of PDFs, and a signature comparison says so without clearing state behind the user.

**What the tests cover, and the two things deliberately left out.** `output: 'blob'` had no test at
all when it was written, which meant the entire email feature rested on a code path nothing had run.
`exportRender.test.js` now drives it for all three exporters — asserting the artifact shape, that
`doc.save` / `XLSX.writeFile` are *not* called, and that the bytes are a real document (`%PDF-`, and
`PK` for the xlsx zip container) — and then takes a genuine jsPDF blob the whole way through
`artifactsToParts` → `buildEml` → base64 → 76-character wrapping and decodes it back, asserting it
is byte-for-byte the original. That is the automated half of the manual verification step below: an
off-by-one in the chunked base64 or a stray newline in the wrapping yields a file Outlook calls a
damaged attachment while every layer in isolation still passes. `EmailShareModal.test.jsx` server-
renders the panel the way the other component tests do, which is the only seam that checks the
derived state produces the right *first* render — prefilled recipient, derived subject and body,
the withdrawn share tier, the primary button naming what will actually happen. `mailtoNote` is
tested against `buildMailtoUrl`'s real output rather than a hand-written `dropped` array, and the
assertion is the invariant rather than the rung: every field the ladder sheds must be named. The
first version of that test hard-coded the three-field case and failed, correctly — with a short Cc
address the second rung already fits, so the ladder stops there.

Left out on purpose: **Excel and CSV are not offered as email attachments.** Both grew a working
`output: 'blob'` path (a Blob is the natural product of `XLSX.write(…, {type:'array'})`, so it was
cheaper to build than to omit) and both are tested, but `ExportModal` gates the Email button on
`format === 'pdf'`. Phase 4 specifies a document suite for a buyer, and a buyer wants a PDF; wiring
a spreadsheet in would be scope this phase did not ask for. **And there is no interaction test** —
clicking Prepare, the two-tap share, the `NotAllowedError` fallback are all unreachable without
jsdom and `@testing-library/react`, which the Verification section schedules as its own item rather
than smuggling two devDependencies in here. Those paths are covered as pure functions in
`share.test.js` and end-to-end by hand.

**Later change: open the message directly.** The `.eml` download was the desktop default, and for a
company sending many documents it meant a file to download and open each time. The default is now a
link that opens a finished message in Gmail, Outlook on the web, or the device's mail app
(`buildComposeUrl`), with the last choice remembered; the `.eml` remains as "Draft file". Things to
know: no link can carry an attachment, so the PDF downloads once beside it, or not at all if
unticked. The tab is opened *before* the PDF is rendered, because only a click may open one. Gmail
accepts about 8,000 characters, Outlook on the web is kept to 1,900, and its handling of Cc and line
breaks is reported as unreliable, which the panel says. Sending with the PDF attached and no
download needs the user's Google or Microsoft account connected, and is not built.

---

## Phase 5 — Saved shipments

`hooks/useShipments.js` — `{ id, name, createdAt, updatedAt, meta, items }[]` under
`cbm-shipments`, active id under `cbm-active-shipment`. On first load, migrate the existing
`cbm-shipment` + `cbm-shipment-meta` into shipment #1. `ShipmentSwitcher` in the ActiveShipment
header: name + item count + CBM, with New / Duplicate / Rename / Delete (undo via the existing
`showNotice` pattern). Soft cap ~50 with a quota warning. `useShipment` keeps its current public
API so `App.jsx` wiring barely changes.

**Implementation note.** Done. The pure operations are in `utils/shipmentStore.js`; the hook only
holds state and persists. Four decisions worth knowing:

- **Changes are addressed by shipment id, never "the active one".** An Undo pressed after switching
  would otherwise put the item into whichever shipment happened to be open.
- **Two tabs merge instead of overwriting.** Each tab holds the full list, so last-save-wins would
  delete shipments created in the other one. A `storage` event merges per shipment, newest first; a
  tie keeps the local copy, so a field being typed into is not rewritten.
- **A duplicate loses its invoice number and date.** Two shipments must not go out under one number.
- **The crash screen drops only the open shipment.** It used to clear the single shipment key, which
  now would have meant every saved shipment.

The old `cbm-shipment` and `cbm-shipment-meta` keys are removed only after the new key has been
written. The list opens in the shared `Modal` rather than a dropdown, so it works on a phone.

---

## Phase 6 — PWA, keyboard, docs

- **PWA** — `vite-plugin-pwa`, `registerType: 'prompt'`. Generate `pwa-192`, `pwa-512`,
  `maskable-512` PNGs from [public/favicon.svg](../public/favicon.svg) (add `scripts/generate-icons.mjs`).
  **Self-host Inter + JetBrains Mono** — [index.html](../index.html) currently hard-depends on
  `fonts.googleapis.com`, so the app cannot render offline. **Fix [firebase.json](../firebase.json)**:
  `no-store` on `/**` defeats any service worker — scope it to `index.html` + `sw.js` and serve
  `/assets/**` as `max-age=31536000, immutable`.
- **`useKeyboardShortcuts.js`** — `Ctrl/⌘+E` export, `Ctrl/⌘+I` import, `/` or `Ctrl/⌘+K` search,
  `Ctrl/⌘+Enter` add to shipment, `Esc` close topmost, `?` cheatsheet. Ignore events originating in
  inputs (except `Esc`).
- **README** — correct the "offline-capable" claim (true only after this phase), document exports,
  email, shortcuts, backup/restore, the storage-key table with `SCHEMA_VERSION`, and the updated
  architecture tree.

**Implementation note.** Done. Backup/restore had functions since Phase 0 but no screen, so one was
added: `BackupModal` over `utils/backup.js`. Restoring replaces rather than merges, is rolled back if
it does not fit, stops autosave so the old data in memory cannot be written over it, and makes other
open tabs reload for the same reason. Things learned on the way:

- **CSV import was broken in every production build.** `worker: true` makes Papa Parse start a worker
  from its own source text. Rolldown's renaming is only safe in a strict-mode module; in that worker,
  which is not one, two functions ended up with the same name and data rows were added to the header
  list. `npm run dev` never showed it. The worker is gone. **Check imports and exports against
  `npm run build && npm run preview`, not only the dev server.**
- **Autosave now also runs when the page is hidden or closed** (`useAutosave`). Applying an update
  reloads the page, which would otherwise drop an edit made in the last half second.
- The offline copy is 1.6 MB, SheetJS and jsPDF included. jsPDF's HTML extras are left out: the app
  never calls them. Fonts are bundled as Latin ranges only.
- `firebase.json` no longer answers a missing `/assets/` file with `index.html`, which an open tab
  would have tried to run as JavaScript after a deploy.

---

## Phase 7 — 3D loading view

**Implementation note.** Done. `utils/packing.js` places cartons, `utils/loadPlan.js` turns a shipment
into a plan, `components/load/` shows it. three.js is only imported by `LoadScene.js`, which is only
imported on demand, so it stays out of the first load.

- The packer is a heuristic: it tries several strategies within a time limit and keeps the best. It can
  miss a tighter arrangement, but never shows an impossible one. The tests check every carton for
  overlap, support, door size and weight order on 300 random shipments.
- **Cartons nothing may stand on** are loaded last, on top of other goods. On the floor, 40 of them
  pushed a 52% full load into a second container.
- **Pallet layers** try windmill patterns. Plain rows lost a carton per layer on 10 of 48 common
  carton and pallet pairs.
- The figure on the main screen is skipped above 150 lines, to keep typing fast.
- Not modelled: crushing strength, carton bulge, axle loads, and strapping or airbags.

---

## Phase 8 — Cost comparison

**Implementation note.** Done. `utils/costCompare.js` does the sums, `CostCompareModal` shows them.

- **No built-in rates, on purpose.** They change weekly and differ by route and account.
- Rates are saved per shipment, since a quote belongs to a route; the last set used is offered on
  any shipment without one. Everything is in one currency: there is no exchange rate to go stale.
- `measureForCosts` packs the cartons and is slow; `compareCosts` is cheap and runs on every key press.
- A divisor typed over a rule applies only to the mode it was typed for, and a typed payload only to
  that container size.
- Not modelled: air rate breaks (45, 100, 300 kg…). The user enters the rate for the weight shown.

---

## Phase 9 — Shareable link

**Implementation note.** Done. `utils/shareLink.js` packs a shipment into the part of the address after
`#`, which browsers never send to the server. `Root.jsx` picks the app or `SharedShipment` on load.

- **Fields are listed one by one.** A field added to the app later stays out of links until someone adds
  it to `FIELDS`. Only add to the end of that list: links already sent must still open.
- **A link is untrusted input.** It is capped before unpacking and goes through the same checks as saved
  data. Testing it found that `isValidContainerType('constructor')` was true; those checks now use
  `Object.hasOwn`.
- **The shared page never reads or writes saved data.** It has its own crash screen, because the app's
  offers "Reset everything". "Save a copy" hands over through `sessionStorage`, and the app adds it.
- Someone on an older offline copy of the app sees their own shipments instead, until they update.

---

## Phase 10 — PDFs in every language

**Implementation note.** Done. `pdf/unicodeText.js` replaces each document's own text and measuring
functions, so the three documents and the table plugin needed no changes. Each line is:

- **plain** (Western European): Helvetica as before, and nothing extra is downloaded;
- **font** (Turkish, Polish, Vietnamese, Greek, Cyrillic, ₹…): real, searchable text in Arimo, which has
  Helvetica's letter widths. Fetched only when needed, and kept for offline use;
- **drawn** (Hindi and other Indian scripts, Arabic, Hebrew, Chinese, Japanese, Korean, Thai, emoji):
  a 360 dpi picture drawn by the browser, because jsPDF cannot join or reorder letters. Not selectable
  or searchable, about 7 kB per distinct name.

If the device has no letters for a script, the warning names the characters.

`fonts/Arimo-*.ttf` is Arimo (SIL Open Font License, included) cut down with fontTools to the ranges in
`FONT_RANGES`. A test checks that list against the font. To rebuild it, use `pyftsubset` with
`--unicodes` for Latin to U+024F, Greek, Cyrillic to U+052F, U+1E00-1EFF, punctuation and currency signs,
plus `--no-hinting --layout-features='' --notdef-outline`.

---

## Phase 11 — Carton labels

**Implementation note.** Done. `utils/labels/labels.js` decides what each label says,
`labelLayout.js` arranges it as shapes in millimetres, and `LabelPreview` (SVG) and
`export/pdf/labels.js` draw the same shapes, so the preview cannot differ from the print.

- Each part takes a share of the height and its text is fitted to it, so one design serves a 150 mm label
  and a 68 mm sticker. Tests check that nothing leaves the label on any size, with very long text too.
- **Barcodes are never printed finer than 0.25 mm per bar.** A code that would need it is left out and the
  screen says so. Checked by reading them back from the PDFs with ZXing at 300 and 203 dpi.
- Paper and fields are remembered in this browser (`cbm-labels`); handling marks are saved with the shipment.
- A part-filled carton shows the gross weight of a full one, as the packing list does: the app does not
  know the empty carton's weight.
- Not done: SSCC / GS1-128 (needs the user's GS1 number).
- The packing list prints each product's carton numbers. Both read `cartonFirst` and `cartonLast` from
  `buildItemRecords`, so they cannot differ.

---

## Phase 12 — Guides, and being found in a search

**Implementation note.** Done. `guides/vitePlugin.js` writes finished HTML pages, `sitemap.xml` and
`robots.txt` into the build. `content.js` holds the words and `numbers.js` asks the app's own code for
the figures.

- To add a guide: a name in `src/utils/guideList.js` and an entry in `guides/content.js`. The tests check
  titles, descriptions, links, and that no figure is missing. Change `UPDATED` in `render.js` with the words.
- The guides are left out of the offline copy, and the service worker must not answer for `/guides/`
  (`navigateFallbackDenylist`), or people with the app installed would get the app there. `firebase.json`
  likewise sends a missing guide to a real 404.
- **Checking the tables against other sites found a packing fault:** ten 120 × 100 cm pallets fit in a 20 ft
  container when some are turned, and the packer found nine. `floorLayer` in `packing.js` now builds a
  floor from interlocking pieces, for pallets with different goods on them too.

---

## Verification

**Automated** — `npm test`. Existing 64 assertions across
[calculations.test.js](../src/utils/calculations.test.js),
[deduplication.test.js](../src/utils/deduplication.test.js),
[fileParser.test.js](../src/utils/fileParser.test.js) must stay green (hence the `sanitizeNumeric`
wrapper). New suites:

| Suite | Covers |
|---|---|
| `numbers.test.js` | Format matrix: `1.234,56`, `1,234`, `(5)`, `1e3`, `1 1/2`, `50%`, `−5`, `12.5 kg`, `''`, `null`, booleans |
| `headerMap.test.js` | Real header sets incl. the ambiguous `Description` + `Product Name` case; per-row unit column |
| `freight.test.js` | IATA 0.5 kg and courier 1.0 kg round-up, revenue tons, per-piece vs aggregate volumetric |
| `countryProfiles.test.js` | Resolution order (override → carrier → country → DEFAULT); US 40′ HC derates to ≈21,466 kg; EU @44 t stays ISO-bound; `DEFAULT` reproduces today's numbers **exactly** |
| `rows.test.js` | Excel / CSV / PDF read identical numbers from one builder |
| `schema.test.js` | v0→v1 migration, non-array payload, missing/negative/NaN fields |
| `share.test.js` | `.eml` MIME structure, `mailto:` length cap, `navigator.share` mocked |
| `Modal.test.jsx` | Focus trap, Esc, focus restore (adds `@testing-library/react` + `jsdom` devDeps) |

Fixtures in `src/test/fixtures/`: European decimals, merged/offset header rows, blank & junk rows,
Unicode names, mm dims mislabelled cm, combined dims, CBM-only rows, 50k-row stress file.

**Manual** — `npm run dev`, then:
1. Import each fixture; confirm the confidence badges, the unit-inference banner, the `warn` tier,
   and that "Download rejected rows" accounts for every skipped row.
2. Export Excel → open in Excel: six sheets, frozen headers, autofilter, correct number formats,
   summary values in the right cells.
3. Export CSV → open in Excel: no mojibake on a Unicode product name.
4. Export the PDF suite → check letterhead, `Page X of Y`, no clipped text on a shipment long
   enough to page-break right after the table, a Devanagari product name rendering correctly.
5. Country rules: load a 40′ HC to 26,000 kg with **Default** → fits. Switch destination to
   **United States** → the governing-limit banner fires, `limitedBy` reads `road`, and the PDF
   `workings` cites the 80,000 lb GVW cap. Switch back to Default → the original numbers return
   unchanged.
6. Email: on Android/iOS confirm the native share sheet carries the PDF; on desktop confirm the
   `.eml` opens with the attachment already attached, and that `mailto:` is the fallback. **Done for
   new Outlook (fails, by design of that client — recovery button added) and for mobile `.eml`
   (Android/iOS have no `.eml` handler, so the browser shows the source; that is what the share tier
   is for). Still open: classic Outlook / Thunderbird / Apple Mail, and the share sheet itself.**
7. Corrupt `localStorage` (`cbm-products` → `{"x":1}`) and reload → ErrorBoundary recovery screen,
   backup downloads, reset works.
8. `npm run build` → confirm the main chunk drops well below 1.22 MB and that xlsx/jspdf load only
   on first export. `npm run preview`, go offline in DevTools, reload → app still renders.
9. `npm run lint` clean.

---

## Sequencing note

Phases 0 → 1 → 2 → 2b are prerequisites for 3 (exports need trustworthy numbers, and the PDF cites
the governing-limit workings), and 3 precedes 4 (email needs documents). 5 and 6 are independent and
can land in any order. Each phase is independently shippable, so this can stop at any boundary.
