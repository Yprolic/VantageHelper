import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TTS_PACK_DIR = path.resolve(process.env.TTS_PACK_DIR || path.join(__dirname, 'tts_pack'));

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
};

function ttsPackMiddleware() {
  return {
    name: 'vantage-tts-pack-dev',
    configureServer(server) {
      server.middlewares.use('/tts_pack', (req, res, next) => {
        if (!req.url) return next();
        let reqPath;
        try {
          reqPath = decodeURIComponent(req.url.split('?')[0]);
          if (reqPath.includes('\0')) return next();
        } catch {
          return next();
        }
        const clean = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
        const full = path.join(TTS_PACK_DIR, clean);
        if (!full.startsWith(TTS_PACK_DIR + path.sep)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        fs.stat(full, (err, st) => {
          if (err || !st.isFile()) return next();
          const ext = path.extname(full).toLowerCase();
          res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
          res.setHeader('Content-Length', st.size);
          res.setHeader('Cache-Control', 'public, max-age=86400');
          fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [vue(), ttsPackMiddleware()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    host: process.env.TAURI_DEV_HOST || '127.0.0.1',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
