/** Writes the guides, sitemap and robots.txt into the build, and serves them in `npm run dev`. */
import { renderAll } from './render';

const FONT = 'inter-latin-wght-normal';
const TYPES = { html: 'text/html', xml: 'application/xml', txt: 'text/plain' };

export const guides = () => ({
  name: 'cbm-guides',

  async generateBundle(_options, bundle) {
    // The app's own font file, under the name this build gave it.
    const font = Object.keys(bundle).find((name) => name.includes(`${FONT}-`) && name.endsWith('.woff2'));
    if (!font) this.warn('The guides could not find the Inter font and will use a system font.');
    const files = await renderAll({ fontUrl: font && `/${font}` });
    for (const [fileName, source] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source });
  },

  configureServer(server) {
    let files = null;
    server.middlewares.use(async (req, res, next) => {
      const path = (req.url || '').split('?')[0].replace(/^\//, '');
      if (!/^(guides(\/|$)|sitemap\.xml$|robots\.txt$)/.test(path) || /\.webp$/.test(path)) return next();
      try {
        files ??= await renderAll({ fontUrl: `/node_modules/@fontsource-variable/inter/files/${FONT}.woff2` });
        const name = /\.\w+$/.test(path) ? path : `${path.replace(/\/$/, '')}/index.html`;
        if (!files[name]) return next();
        res.setHeader('Content-Type', `${TYPES[name.split('.').pop()]}; charset=utf-8`);
        res.end(files[name]);
      } catch (error) {
        next(error);
      }
    });
  },
});
