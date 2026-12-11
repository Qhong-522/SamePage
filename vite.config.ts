import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createCodexRequestHandler } from './server/codex-handler.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Serves pdfjs-dist cmaps and standard_fonts locally during dev and copies them
 * into dist/pdfjs/ during production build so CJK PDFs render cleanly offline
 * and on GitHub Pages subpaths without relying on any external CDN.
 */
function pdfjsAssetsPlugin(): Plugin {
  const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  const assetDirs = ['cmaps', 'standard_fonts'] as const;

  return {
    name: 'samepage-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? '').split('?')[0];
        const match = cleanUrl.match(/\/pdfjs\/(cmaps|standard_fonts)\/(.+)$/);
        if (!match) {
          next();
          return;
        }
        const [, folder, relPath] = match;
        const safeRel = path.normalize(decodeURIComponent(relPath)).replace(/^(\.\.(\/|\\|$))+/, '');
        const fullPath = path.join(pdfjsRoot, folder, safeRel);
        if (!fullPath.startsWith(path.join(pdfjsRoot, folder)) || !fs.existsSync(fullPath)) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        const ext = path.extname(fullPath).toLowerCase();
        if (ext === '.bcmap') {
          res.setHeader('Content-Type', 'application/octet-stream');
        } else if (ext === '.pfb' || ext === '.ttf' || ext === '.otf') {
          res.setHeader('Content-Type', 'font/opentype');
        } else {
          res.setHeader('Content-Type', 'application/octet-stream');
        }
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    closeBundle() {
      const distPdfjs = path.resolve(__dirname, 'dist/pdfjs');
      for (const folder of assetDirs) {
        const src = path.join(pdfjsRoot, folder);
        const dest = path.join(distPdfjs, folder);
        if (fs.existsSync(src)) {
          fs.cpSync(src, dest, { recursive: true, force: true });
        }
      }
    },
  };
}

function localCodexDevPlugin(): Plugin {
  const handler = createCodexRequestHandler({
    mountPrefix: '/__samepage_codex',
  });
  return {
    name: 'samepage-local-codex-dev',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handler(req, res, next);
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), pdfjsAssetsPlugin(), localCodexDevPlugin()],
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          pdfjs: ['pdfjs-dist'],
          epub: ['epubjs'],
          peer: ['peerjs'],
        },
      },
    },
  },
});
