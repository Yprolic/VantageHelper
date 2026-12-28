#!/usr/bin/env node
/**
 * Prepare offline tts_pack assets inside dist/tts_pack/ for Tauri PC / Android bundling.
 *
 * Usage:
 *   node scripts/prepare-bundle-assets.mjs [--mode=full|lite] [--skip-if-missing]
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

const args = new Set(process.argv.slice(2));
const modeArg = process.argv.find((a) => a.startsWith('--mode='));
const mode = modeArg ? modeArg.split('=')[1] : 'full';
const skipIfMissing = args.has('--skip-if-missing');

if (!fs.existsSync(SRC)) {
  if (skipIfMissing) {
    console.log(`[prepare-bundle-assets] Source ${SRC} not found, skipping.`);
    process.exit(0);
  }
  console.error(`[prepare-bundle-assets] Source directory not found: ${SRC}`);
  process.exit(1);
}

const subdirs = mode === 'lite' ? ['thumbs', 'assets'] : ['cards', 'thumbs', 'assets'];
fs.mkdirSync(DEST, { recursive: true });

let totalFiles = 0;
let totalBytes = 0;

function copyDir(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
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
