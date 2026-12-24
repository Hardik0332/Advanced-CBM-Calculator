<div align="center">

# 📦 CBM Calculator

**Professional shipping volume & weight management dashboard**

[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)

[Live Demo](https://advanced-cbm-calculator.web.app) · [Report Bug](https://github.com/Hardik0332/Advanced-CBM-Calculator/issues) · [Request Feature](https://github.com/Hardik0332/Advanced-CBM-Calculator/issues)

</div>

---

<div align="center">
  <img src="public/favicon.svg" alt="CBM Calculator logo" width="120" height="120" />
</div>

> A fast web app for logistics professionals to calculate cubic meters (CBM), manage product catalogs, plan shipments, and produce trade documents — all in one three-panel dashboard. Works offline after the first visit. No backend, no sign-up; everything stays in your browser.

---

## 🖥️ Screenshots

| Light Mode | Dark Mode |
|:---:|:---:|
| ![Light theme](docs/screenshots/light.png) | ![Dark theme](docs/screenshots/dark.png) |

| Import Wizard | Product Summary |
|:---:|:---:|
| ![Import wizard](docs/screenshots/import.png) | ![Product summary](docs/screenshots/summary.png) |

---

## ✨ Features

### 🎚️ Basic and Advanced
- **Basic** is the simple calculator, and where everyone starts: goods, cartons, container fill, a simple 3D view, sea/air/courier weight, one PDF and a share link
- **Advanced** adds everything else below: trade documents, labels, email, costs, pallets and carrier rules
- Switch at the top at any time. Both show the same shipment, and nothing is changed or deleted
- When a setting made in Advanced affects a number, Basic says so

### 🧮 Custom CBM Entry
- Calculate CBM from L × W × H with instant unit conversion — **mm, cm, inches, feet, meters**
- Single-tier and multi-tier pack configurations
- Live CBM/shipper and total PCS preview as you type

### 🚢 Active Shipment Management
- Add products from the calculator or directory with one click
- Real-time **container fill** progress bar (volume + payload)
- Supports **20′, 40′, 40′ High Cube, 45′ High Cube**, custom containers and loose cargo (LCL)
- **Road-legal payload limits** by destination country, not only the container's own rating
- Overfill warnings with multi-container suggestions
- **3D loading view** — see below
- **Sample shipment** — one click fills an empty app with an example to explore
- **Saved shipments** — keep several, and switch, rename, duplicate or delete them
- PO number, parties, ports, Incoterm and other document details per shipment
- Undo toast for all destructive actions — no blocking confirm dialogs

### 📦 3D Loading View
- Places **every carton by its real size**, so it catches loads that fit by volume but not in practice
- Loose cartons or **pallets** (Euro, Standard, Asia, US), with your own height and weight limits
- Per product: **This side up** and **Nothing on top**. Heavier cartons never go on lighter ones
- **Loading steps** to follow at the dock, and how many more of each product would still fit
- Fill, weight, free length at the doors, and front-to-back weight balance for each container
- Any container, or a custom truck by its inside length, width and height
- Save the picture as PNG. Sizes are taken as exact, so leave a little spare for bulging cartons

### 💰 Cost Comparison
- Compare **full container, shared container (LCL), air and courier** side by side, from **your own quoted rates**
- **Shipping cost per piece** for each product, shared out by volume or weight
- Containers are counted by placing the cartons, not by dividing the volume
- Suggests mixing two container sizes when that is cheaper
- Shows the size at which a full container starts to beat LCL
- Minimum charges, fuel surcharge, other charges and transit days
- Rates are saved with the shipment, and can be copied from your last one. No rates are built in

### 🏷️ Carton Labels
- A label for **every carton**: "12 / 47", buyer, PO, product, quantity, weights, size, shipping marks and origin
- A part-filled last carton gets its own quantity and net weight
- For **label printers** (100 × 150 mm, 4 × 6 in, 100 × 100 mm), plain A4 or Letter cut by hand, or sticker sheets
- **Code 128 barcode** with the PO and carton number, or the SKU
- Handling marks: this way up, fragile, keep dry, do not stack
- The packing list shows the same carton numbers, such as 1–12, beside each product
- Print all, one product, or a range; several per carton; start part-way down a used sticker sheet
- Print at 100% ("Actual size"). The barcode is not GS1-128 or SSCC, which need a company number from GS1

### 🔗 Shareable Link
- Send a buyer **a link that opens the shipment**, with the 3D loading view. No login, nothing to install
- The shipment travels **inside the link**. It is not stored on a server and never reaches one
- Unit prices only if you tick them. Shipping rates, addresses, tax numbers, HS codes and notes are never included
- The reader can save their own copy to edit. Opening a link never changes their own shipments
- A link is a copy of that moment: it cannot be updated or taken back
- Very large shipments do not fit in a link; send a PDF or Excel file instead

### 📖 Guides
- Six short pages at [/guides/](https://advanced-cbm-calculator.web.app/guides/): calculating CBM, cartons and pallets in a container, container sizes, LCL or FCL, and volumetric weight
- Plain pages that open without JavaScript. Their tables come from the calculator's own code, so the two cannot disagree

### 📋 Product Directory
- Save, search, edit, and delete products
- Import from **CSV or Excel** with a guided 3-step wizard, into the directory or straight into a shipment
- Smart column auto-mapping — recognises common header aliases
- Recognises columns of row totals ("Total G.W.", "Total CBM") and converts them to one carton
- Warns when dimensions look like the wrong unit, and lets you download any rejected rows
- Duplicate detection and empty/junk-row filtering on import
- Manual product entry modal with full dimension and weight fields
- Per-product CBM breakdown via the summary modal

### ⚖️ Freight Mode Calculator
| Mode | Rule |
|------|------|
| Ocean FCL | Actual gross weight |
| Ocean LCL | Revenue tons: the larger of CBM and tonnes |
| Air (IATA) | cm³ ÷ 6,000, rounded up to 0.5 kg |
| Courier | cm³ ÷ 5,000, rounded up to 1 kg |

Chargeable weight is the larger of gross and volumetric for Air and Courier. Carrier profiles change the divisor and rounding, every rule can be overridden, and the workings behind each figure are shown.

### 📤 Export
- **PDF** — Packing List, Shipment Summary and Commercial Invoice, with your letterhead and logo
- PDFs print names in **any language your device can show**: Hindi, Turkish, Arabic, Chinese, Russian and more
- **Excel** — multi-sheet workbook with every figure
- **CSV** — one table at a time, for another system to read

### ✉️ Email
Opens a finished message — recipient, subject and shipment summary filled in — in the mail service you already use, ready to send:
- **Gmail**, **Outlook** (work or personal) in the browser, or the **mail app** on your device
- The PDF downloads beside it for you to drag in, since no link can carry a file. Untick it to send the summary alone, with no download
- **Share** on phones, and a **draft file** for classic Outlook, both with the PDF already attached

Your choice is remembered. Nothing is uploaded; your own mail account sends the message.

### 📴 Offline and installable
- After the first visit the whole app works without a connection, including import and export
- Install it from the browser's address bar or share menu
- A new version is offered when it is ready, and never applied on its own

### 💾 Backup and restore
- **Backup** in the header saves every shipment, product, your company profile and the original columns of imported files to one file
- Restoring shows what the file holds beside what you have now, then replaces it — use it to move to another device
- If a backup does not fit in the browser, your current data is kept

### ⌨️ Keyboard Shortcuts
| Keys | Action |
|---|---|
| `Ctrl/⌘ + Enter` | Add the form to the shipment, or save the edit |
| `/` or `Ctrl/⌘ + K` | Search products |
| `Ctrl/⌘ + I` | Import a file |
| `Ctrl/⌘ + E` | Export the shipment |
| `Esc` | Close a dialog |
| `?` | Show the list |

### 🌗 Light / Dark / System Theme
- Warm-neutral palette designed for long working sessions
- Preference persisted via `localStorage`

---

## 🚀 Getting Started

### Prerequisites
- **Node.js** v20.19+ or v22.12+

### Installation

```bash
# 1. Clone the repo
git clone https://github.com/Hardik0332/Advanced-CBM-Calculator.git
cd Advanced-CBM-Calculator

# 2. Install dependencies
npm install

# 3. Start the dev server
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

### Other Commands

```bash
npm run build      # Production build → dist/
npm run preview    # Preview the production build locally
npm test           # Run unit tests (Vitest)
npm run lint       # ESLint
npm run icons      # Regenerate the app icons from public/favicon.svg
```

---

## 🏗️ Architecture

The app follows a strict MVC-style separation — pure logic in `utils/`, state in `hooks/`, UI in `components/`.

```
guides/                           # The guide pages, written into the build by a Vite plugin
src/
├── main.jsx                      # Entry point, fonts, crash boundary
├── Root.jsx                      # The app, or the page for a shared link
├── App.jsx                       # Orchestration only
├── utils/                        # Model — pure functions, no React
│   ├── calculations.js           # Units, CBM, containers, container plan
│   ├── freight.js                # Chargeable weight and its workings
│   ├── countryProfiles.js        # Road limits by destination country
│   ├── carrierProfiles.js        # Volumetric divisors by carrier
│   ├── fileParser.js             # CSV / Excel parsing (with headerMap, unitInference)
│   ├── shipmentItems.js          # Shipment lines and totals
│   ├── shipmentStore.js          # Saved shipments
│   ├── schema.js  storage.js     # Validation, migration, persistence
│   ├── backup.js                 # Backup and restore
│   ├── packing.js                # Places cartons in a container or on a pallet
│   ├── loadPlan.js               # Loading plan: pallets, containers, steps, spare room
│   ├── costCompare.js            # What each way of shipping costs, from the user's rates
│   ├── shareLink.js              # A shipment packed into a link, and read back safely
│   ├── share.js                  # Share sheet, .eml and mailto
│   ├── labels/                   # Carton labels: content, layout and barcode
│   └── export/                   # Excel, CSV and the PDF documents
├── hooks/                        # State
│   ├── useShipment.js            # The open shipment, the form and the directory
│   ├── useShipments.js           # The list of saved shipments
│   ├── useCompanyProfile.js      # Letterhead and address book
│   ├── useAutosave.js            # Delayed saving that survives closing the tab
│   ├── useKeyboardShortcuts.js
│   └── useTheme.js
└── components/
    ├── calculator/  shipment/  directory/   # The three panels
    ├── modals/                              # Import, export, email, link, labels, costs, profile, backup, shortcuts
    ├── load/                                # 3D loading view (three.js, loaded on demand)
    ├── shared/                              # The page a shared link opens
    ├── layout/  icons/
    └── ui/                                  # Modal shell, toasts, crash screen, updates
```

---

## 🛠️ Tech Stack

| Layer | Library |
|---|---|
| UI framework | [React 19](https://react.dev/) + [Vite 8](https://vitejs.dev/) |
| Styling | [Tailwind CSS 3](https://tailwindcss.com/) (JIT, warm-neutral design system) |
| CSV parsing | [PapaParse](https://www.papaparse.com/) |
| Excel parsing | [SheetJS (xlsx)](https://sheetjs.com/) |
| PDF export | [jsPDF](https://github.com/parallax/jsPDF) + [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) |
| 3D view | [three.js](https://threejs.org/), loaded on demand |
| Offline | [vite-plugin-pwa](https://vite-pwa-org.netlify.app/) (Workbox) |
| Testing | [Vitest](https://vitest.dev/) |
| Hosting | [Firebase Hosting](https://firebase.google.com/docs/hosting) |

---

## 💾 Data Persistence

The app runs entirely in the browser — no backend required. State persists across sessions using these `localStorage` keys:

| Key | Contents |
|---|---|
| `cbm-theme` | `"light"` \| `"dark"` \| `"system"` |
| `cbm-products` | Product directory (JSON array) |
| `cbm-shipments` | Every saved shipment: items, PO number, container, freight and document details (JSON) |
| `cbm-active-shipment` | Which saved shipment is open |
| `cbm-company` | Company profile, logo and address book (JSON) |
| `cbm-damaged:…` | A copy of any saved data that could not be read, kept until you download it |

Products, shipments and the company profile are stored as `{ "v": 1, "data": … }`, where `v` is `SCHEMA_VERSION` in `src/utils/schema.js`. The original columns of imported files are kept in IndexedDB (`cbm-calculator`).

Data lives only in the browser it was entered in. Clearing that browser's site data deletes it, so download a backup now and then.

---

## 🤝 Contributing

1. Fork the repo
2. Create a feature branch: `git checkout -b feat/my-feature`
3. Commit your changes: `git commit -m "feat: add my feature"`
4. Push and open a Pull Request

---

## 📄 License

Distributed under the MIT License. See [`LICENSE`](LICENSE) for details.

---

<div align="center">
  Made with ❤️ for logistics professionals
</div>

