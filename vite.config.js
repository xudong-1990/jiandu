const fs = require('fs');
const path = require('path');

const projectRoot = __dirname;
const rendererRoot = path.join(projectRoot, 'src', 'renderer');
const vendorRoot = path.join(projectRoot, 'vendor');

/** 让 /vendor/... 在 dev server 可用，并在 build 后拷进 dist/vendor */
function vendorAssets() {
  const files = [
    'mathjax/tex-svg-full.js',
    'mermaid/mermaid.min.js'
  ];
  const mime = (file) => (file.endsWith('.js') ? 'application/javascript' : 'application/octet-stream');
  return {
    name: 'md-vendor-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || req.url.indexOf('/vendor/') !== 0) return next();
        const rel = req.url.slice('/vendor/'.length).split('?')[0];
        const file = path.resolve(vendorRoot, rel);
        if (!file.startsWith(vendorRoot) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', mime(file));
        fs.createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const webEntry = path.join(projectRoot, 'dist', 'index.web.html');
      const finalEntry = path.join(projectRoot, 'dist', 'index.html');
      if (fs.existsSync(webEntry)) fs.copyFileSync(webEntry, finalEntry);
      files.forEach((rel) => {
        const from = path.join(vendorRoot, rel);
        const to = path.join(projectRoot, 'dist', 'vendor', rel);
        if (!fs.existsSync(from)) return;
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      });
    }
  };
}

/** 保留 Electron 使用的原始 index.html，只为 Web 构建生成单入口 HTML */
const webHtml = path.join(rendererRoot, 'index.web.html');
(function writeWebHtml() {
  const source = fs.readFileSync(path.join(rendererRoot, 'index.html'), 'utf8');
  const out = source
    .replace(/<script src="(?:table-dialog|table-context|app)\.js"><\/script>\s*/g, '')
    .replace('</body>', '<script type="module" src="./app.js"></script>\n</body>');
  fs.writeFileSync(webHtml, out);
})();

module.exports = {
  root: rendererRoot,
  base: './',
  publicDir: false,
  plugins: [vendorAssets()],
  resolve: {
    alias: [
      { find: /^electron$/, replacement: path.join(projectRoot, 'src', 'platform', 'browser', 'electron.js') },
      { find: /^fs$/, replacement: path.join(projectRoot, 'src', 'platform', 'browser', 'fs.js') },
      { find: /^os$/, replacement: path.join(projectRoot, 'src', 'platform', 'browser', 'os.js') },
      { find: /^path$/, replacement: path.join(projectRoot, 'src', 'platform', 'browser', 'path.js') }
    ]
  },
  define: {
    __dirname: JSON.stringify('/__md_browser__')
  },
  build: {
    outDir: path.join(projectRoot, 'dist'),
    emptyOutDir: false,
    target: 'es2020',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: webHtml
    }
  }
};
