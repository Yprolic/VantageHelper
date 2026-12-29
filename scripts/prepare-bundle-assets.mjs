#!/usr/bin/env node
/**
 * Prepare offline tts_pack assets inside dist/tts_pack/ for Tauri PC / Android bundling.
 *
 * Usage:
 *   node scripts/prepare-bundle-assets.mjs [--mode=full|lite]
 *
 * Modes:
 *   full (default): copies cards/, thumbs/, and assets/ (PDFs & supporting media)
 *   lite:           copies thumbs/ and assets/ (omits full-res cards/ for smaller APK)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.resolve(process.env.TTS_PACK_DIR || path.join(ROOT, 'tts_pack'));
const DEST = path.join(ROOT, 'dist', 'tts_pack');

const mode = process.argv.find((a) => a.startsWith('--mode='))?.slice(7) ?? process.env.BUNDLE_MODE ?? 'full';
if (!['full', 'lite'].includes(mode)) throw new Error('Expected full or lite');
if (SRC === DEST || SRC.startsWith(DEST + path.sep)) throw new Error('Bundle source overlaps output');

const subdirs = mode === 'lite' ? ['thumbs', 'assets'] : ['cards', 'thumbs', 'assets'];
for (const sub of subdirs) {
  if (!fs.readdirSync(path.join(SRC, sub)).length) throw new Error('Empty resource directory: ' + sub);
}
fs.rmSync(DEST, { recursive: true, force: true });
fs.mkdirSync(DEST, { recursive: true });

let totalFiles = 0;
let totalBytes = 0;

function copyDir(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
      totalFiles++;
      totalBytes += fs.statSync(s).size;
    }
  }
}

for (const sub of subdirs) {
  copyDir(path.join(SRC, sub), path.join(DEST, sub));
}

const mb = (totalBytes / (1024 * 1024)).toFixed(1);
console.log(`[prepare-bundle-assets] mode=${mode} copied ${totalFiles} files (${mb} MB) -> ${DEST}`);
