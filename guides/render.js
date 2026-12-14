/**
 * Turns the guides into finished pages: plain HTML that reads without JavaScript, for people
 * on slow connections and for search engines.
 *
 * The colours come from the Tailwind config, so the pages follow the app if it changes.
 */
import tailwind from '../tailwind.config.js';
import { GUIDES, guidePath } from '../src/utils/guideList';
import { CONTENT } from './content';

export const SITE = 'https://advanced-cbm-calculator.web.app';
/** When the words last changed. Update it with them. */
export const UPDATED = '2026-12-15';

const { surface, accent } = tailwind.theme.extend.colors;

const styles = (fontUrl) => `
${fontUrl ? `@font-face{font-family:Inter;src:url(${fontUrl}) format('woff2');font-weight:100 900;font-display:swap}` : ''}
:root{--bg:${surface[50]};--panel:#fff;--text:${surface[700]};--soft:${surface[600]};--line:${surface[200]};--tint:${surface[100]};--link:${accent[600]};--button:${accent[600]};--hover:${accent[700]}}
.dark{--bg:${surface[900]};--panel:${surface[800]};--text:#e7e3dc;--soft:${surface[300]};--line:#37332e;--tint:${surface[700]};--link:${accent[300]};color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:17px/1.65 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.bar,main,footer{max-width:800px;margin:0 auto;padding:0 20px}
.bar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:18px;padding-bottom:18px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;color:var(--text);text-decoration:none}
a{color:var(--link)}a:focus-visible{outline:3px solid var(--link);outline-offset:3px;border-radius:4px}
h1{font-size:clamp(30px,5.4vw,42px);line-height:1.14;letter-spacing:-.02em;margin:22px 0 14px;text-wrap:balance}
h2{font-size:24px;line-height:1.25;letter-spacing:-.01em;margin:46px 0 10px}
p,ul{margin:0 0 16px}ul{padding-left:22px}li{margin-bottom:9px}
.lead{font-size:20px;line-height:1.55}.crumbs{font-size:15px;color:var(--soft);margin:10px 0 0}
.bar .button,.brand{white-space:nowrap}.button{display:inline-block;background:var(--button);color:#fff;font-weight:700;font-size:16px;text-decoration:none;padding:11px 18px;border-radius:10px}.button:hover{background:var(--hover)}
.try{margin:24px 0 8px}.try span{display:inline-block;color:var(--soft);font-size:15px;margin:8px 0 0 8px}
.sum{font-size:20px}
.table{margin:18px 0 20px;border:1px solid var(--line);border-radius:12px;background:var(--panel);overflow:hidden}.table p{margin:0;padding:12px 16px;color:var(--soft);font-size:14.5px;line-height:1.45}.scroll{overflow-x:auto}.scroll:focus-visible{outline:3px solid var(--link);outline-offset:-3px}
table{border-collapse:collapse;width:100%;font-size:15.5px;font-variant-numeric:tabular-nums}
th,td{padding:10px 16px;text-align:right;border-top:1px solid var(--line);white-space:nowrap}
thead th{background:var(--tint);font-size:14.5px}tbody th,.l{text-align:left}tbody th{font-weight:600}
figure{margin:22px 0}img{max-width:100%;height:auto}figure img{display:block;border:1px solid var(--line);border-radius:12px;background:#fff}figcaption{color:var(--soft);font-size:15px;margin-top:8px}
.list{list-style:none;padding:0}.list li{border-top:1px solid var(--line);margin:0;padding:18px 0}.list a{font-size:19px;font-weight:700}.list p{margin:4px 0 0;color:var(--soft);font-size:16px}
footer{margin-top:56px;padding-top:24px;padding-bottom:40px;border-top:1px solid var(--line);font-size:15.5px}footer ul{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:4px 22px}footer p{color:var(--soft);font-size:14.5px}
@media (max-width:560px){body{font-size:16px}.lead{font-size:18px}th,td{padding:9px 12px}.bar{gap:10px}.bar .button{font-size:14px;padding:9px 12px}.try span{margin-left:0;display:block}}`;

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** JSON inside a script tag: a "</" in the data would end the tag. */
const json = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

/* Same rules as the app, so a reader's light or dark choice carries over. */
const THEME = `(function(){var s=null;try{s=localStorage.getItem('cbm-theme')}catch(e){}document.documentElement.classList.toggle('dark',s==='dark'||(s!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches))})()`;

const page = ({ path, title, description, crumbs, main, current = '', fontUrl, image = '/pwa-512.png' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${SITE}${path}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="article">
<meta property="og:site_name" content="CBM Calculator">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${SITE}${path}">
<meta property="og:image" content="${SITE}${image}">
<meta name="twitter:card" content="${image.endsWith('.webp') ? 'summary_large_image' : 'summary'}">
<meta name="theme-color" content="${surface[50]}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${surface[900]}" media="(prefers-color-scheme: dark)">
<script>${THEME}</script>
<script type="application/ld+json">${json({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: crumbs.map(([name, to], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE}${to}` })),
})}</script>
<style>${styles(fontUrl)}</style>
</head>
<body>
<header class="bar"><a class="brand" href="/"><img src="/favicon.svg" alt="" width="32" height="32">CBM Calculator</a><a class="button" href="/">Open the calculator</a></header>
<main>
<p class="crumbs">${crumbs.slice(0, -1).map(([name, to]) => `<a href="${to}">${escape(name)}</a>`).join(' / ')}</p>
${main}
</main>
<footer>
<ul>${GUIDES.filter((g) => g.slug !== current).map((g) => `<li><a href="${guidePath(g.slug)}">${escape(g.short)}</a></li>`).join('')}</ul>
<p>The counts and billed weights here are worked out by the same code as the calculator. They are for planning: confirm tight loads, weights and prices with your forwarder.</p>
</footer>
</body>
</html>
`;

const HOME = ['CBM Calculator', '/'];
const INDEX = ['Guides', '/guides/'];

/** @returns {Promise<string>} One guide as a finished page. */
export const renderGuide = async (slug, { fontUrl } = {}) => {
  const { title, heading, description, body } = await CONTENT[slug]();
  return page({
    path: guidePath(slug), title, description, fontUrl, current: slug,
    crumbs: [HOME, INDEX, [heading, guidePath(slug)]],
    image: /src="(\/guides\/[^"]+\.webp)"/.exec(body)?.[1],
    main: `<article>\n<h1>${escape(heading)}</h1>\n${body}\n</article>`,
  });
};

/** The list of guides. */
export const renderIndex = async ({ fontUrl } = {}) => {
  const items = await Promise.all(GUIDES.map(async ({ slug }) => ({ slug, ...(await CONTENT[slug]()) })));
  return page({
    path: '/guides/', title: 'Shipping guides: CBM, containers and freight', fontUrl, crumbs: [HOME, INDEX],
    description: 'Short guides to working out CBM, how much fits in a container, and whether to ship by sea, air or courier.',
    main: `<h1>Shipping guides</h1>
<p class="lead">Short answers to the questions people ask before booking a shipment, with the sums shown.</p>
<ul class="list">${items.map((g) => `<li><a href="${guidePath(g.slug)}">${escape(g.heading)}</a><p>${escape(g.description)}</p></li>`).join('')}</ul>`,
  });
};

export const renderSitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['/', '/guides/', ...GUIDES.map((g) => guidePath(g.slug))].map((p) => `<url><loc>${SITE}${p}</loc><lastmod>${UPDATED}</lastmod></url>`).join('\n')}
</urlset>
`;

export const renderRobots = () => `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`;

/** Every file, by its address. */
export const renderAll = async (options) => {
  const files = { 'guides/index.html': await renderIndex(options), 'sitemap.xml': renderSitemap(), 'robots.txt': renderRobots() };
  for (const { slug } of GUIDES) files[`guides/${slug}/index.html`] = await renderGuide(slug, options);
  return files;
};
