import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { guides } from './guides/vitePlugin'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    guides(),
    VitePWA({
      // The page offers the new version; it is never swapped in mid-shipment.
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: '/',
        name: 'CBM Calculator',
        short_name: 'CBM',
        description: 'Calculate shipping volume and weight, plan containers, and export trade documents.',
        start_url: '/',
        display: 'standalone',
        theme_color: '#100f0d',
        background_color: '#100f0d',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        /* Everything needed to import and export with no connection, spreadsheet and PDF
           libraries included — they still load on demand, just from the offline copy.
           Fonts are the Latin ranges; other scripts use a system font when offline. */
        globPatterns: ['**/*.{js,css,html}', '**/*-latin-*.woff2', '**/Arimo-*.ttf'],
        globIgnores: [
          // jsPDF's HTML-to-PDF extras: 375 kB it only asks for in calls this app never makes.
          '**/{html2canvas,index.es,purify.es}-*.js',
          // Pages of their own, always read from the site.
          'guides/**',
        ],
        // Without this, anyone with the app installed would get the app at a guide's address.
        navigateFallbackDenylist: [/^\/guides(\/|$)/, /^\/(sitemap\.xml|robots\.txt)$/],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        /**
         * Only React is force-grouped. Everything else is deliberately left to
         * Rollup's own dynamic-import splitting.
         *
         * That is not laziness — it is the fix. `xlsx`, `jspdf`, `jspdf-autotable`
         * and `papaparse` are ~1 MB together, and the obvious move is to name a
         * chunk per library. Doing so made it *worse*: assigning a module to a named
         * manual chunk promotes that chunk into the entry's static import list, so
         * the entry ended up with
         *
         *     import { i } from "./vendor-pdf-….js"
         *
         * and `index.html` gained a `<link rel="modulepreload">` for all 431 kB of
         * jsPDF — fetched on every visit, by every visitor, for a button most never
         * press. Removing the rule let Rollup mark the same file `isDynamicEntry`
         * and drop the preload.
         *
         * React is the exception because it genuinely *is* a static dependency of
         * the entry. Splitting it out costs nothing and lets it be cached across
         * deploys independently of app code, which changes far more often.
         *
         * The regexp is anchored on path separators rather than a bare
         * `includes('react')` so it matches the `react` and `react-dom` packages and
         * not every dependency with "react" somewhere in its path.
         */
        manualChunks: (id) =>
          id.includes('node_modules') && /[\\/]react(-dom)?[\\/]/.test(id)
            ? 'vendor-react'
            : undefined,
      },
    },
    /**
     * The lazily-loaded xlsx chunk is legitimately ~480 kB and will always exceed
     * Rollup's 500 kB advisory once gzip is discounted. Raised so the warning keeps
     * meaning something for the entry chunk — the thing this config exists to keep
     * small — instead of firing every build on a file that is never in the critical
     * path.
     */
    chunkSizeWarningLimit: 600,
  },
})
