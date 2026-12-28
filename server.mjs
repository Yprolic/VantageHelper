#!/usr/bin/env node
/**
 * Zero-dependency static + read-only tts_pack asset server for wide-screen browsers.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const LOCAL_TTS_DIR = path.join(__dirname, 'tts_pack');
const TTS_PACK_DIR = path.resolve(process.env.TTS_PACK_DIR || LOCAL_TTS_DIR);
const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

function safeResolve(rootDir, reqSubpath) {
  const clean = path.normalize(reqSubpath).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = path.join(rootDir, clean);
  if (!full.startsWith(rootDir + path.sep)) return null;
  return full;
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
    if (pathname.includes('\0')) throw Error();
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }

  let filePath = null;
  if (pathname.startsWith('/tts_pack/')) {
    const sub = pathname.slice('/tts_pack/'.length);
    filePath = safeResolve(TTS_PACK_DIR, sub);
  } else {
    if (pathname === '/') pathname = '/index.html';
    filePath = safeResolve(PUBLIC_DIR, pathname.slice(1));
  }

  if (!filePath) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': st.size,
      'Cache-Control': ['.html', '.js', '.mjs', '.css'].includes(ext)
        ? 'no-store'
        : ext === '.jpg' || ext === '.pdf'
          ? 'public, max-age=86400'
          : 'no-cache',
    });
    fs.createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Wanjing Helper listening on http://${HOST}:${PORT}`);
  console.log(`Public dir: ${PUBLIC_DIR}`);
  console.log(`TTS pack dir: ${TTS_PACK_DIR}`);
});
