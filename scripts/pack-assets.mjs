#!/usr/bin/env node
/**
 * Standalone static media resource packager for VantageHelper.
 *
 * Packages read-only media from `tts_pack/` (cards/, thumbs/, assets/*.pdf) plus a
 * SHA-256 verified `manifest.json` into a standard `.zip` archive under `release-artifacts/`
 * (ignored by git) for out-of-band distribution (e.g. Baidu Netdisk).
 *
 * Never modifies `tts_pack/` and never loads the entire archive into memory.
 *
 * Usage:
 *   node scripts/pack-assets.mjs [--version=1] [--src=tts_pack] [--out-dir=release-artifacts]
 *   node scripts/pack-assets.mjs --verify=release-artifacts/vantage-assets-v1.zip
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  MEDIA_PACK_ID,
  MEDIA_PACK_SCHEMA_VERSION,
  buildManifestRootDigestInput,
  normalizeMediaRelPath,
  validateMediaManifest,
} from '../src/core/mediaAssets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Precompute IEEE 802.3 CRC-32 table for standard ZIP entries
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32Update(crc, buf) {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function crc32Buffer(buf) {
  return crc32Update(0, buf);
}

/**
 * Stream-hash a file to compute both SHA-256 and CRC-32 in a single pass.
 */
export async function hashFileStream(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let crc = 0;
    let size = 0;
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    stream.on('data', (chunk) => {
      hash.update(chunk);
      crc = crc32Update(crc, chunk);
      size += chunk.length;
    });
    stream.on('error', reject);
    stream.on('end', () => {
      resolve({
        size,
        crc32: crc >>> 0,
        sha256: hash.digest('hex'),
      });
    });
  });
}

function listFilesRecursive(dir, baseDir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      results.push({ rel, full });
    }
  }
  return results;
}

/**
 * Collect media files from `srcDir` (cards/, thumbs/, assets/*.pdf).
 * Optionally verifies every media path referenced in `appDataPath` is present.
 */
export function collectPackFiles(srcDir, { appDataPath = null } = {}) {
  const absSrc = path.resolve(srcDir);
  const collected = [];

  for (const sub of ['cards', 'thumbs']) {
    const subDir = path.join(absSrc, sub);
    if (!fs.existsSync(subDir)) {
      throw new Error(`Missing required media directory: ${subDir}`);
    }
    collected.push(...listFilesRecursive(subDir, absSrc));
  }

  const assetsDir = path.join(absSrc, 'assets');
  if (!fs.existsSync(assetsDir)) {
    throw new Error(`Missing required media directory: ${assetsDir}`);
  }
  for (const item of listFilesRecursive(assetsDir, absSrc)) {
    if (item.rel.toLowerCase().endsWith('.pdf')) {
      collected.push(item);
    }
  }

  collected.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  if (appDataPath && fs.existsSync(appDataPath)) {
    const raw = JSON.parse(fs.readFileSync(appDataPath, 'utf8'));
    const present = new Set(collected.map((f) => f.rel));
    const missing = [];
    for (const card of Object.values(raw.cards || {})) {
      for (const field of ['image', 'thumb']) {
        const norm = normalizeMediaRelPath(card[field]);
        if (norm && !present.has(norm)) missing.push(norm);
      }
    }
    for (const pdf of raw.meta?.pdfs || []) {
      const norm = normalizeMediaRelPath(pdf.pdf);
      if (norm && !present.has(norm)) missing.push(norm);
    }
    if (missing.length > 0) {
      throw new Error(`Source tts_pack is missing ${missing.length} app-referenced media file(s), e.g. ${missing[0]}`);
    }
  }

  return collected;
}

/**
 * Compute manifest object (with per-file size/SHA-256 and canonical rootSha256)
 * plus per-file CRC-32 map for ZIP writing.
 */
export async function buildMediaPackManifest(files, { packVersion = '1', generatedAt = new Date().toISOString() } = {}) {
  const manifestFiles = [];
  const crcByPath = new Map();
  let cards = 0;
  let thumbs = 0;
  let pdfs = 0;
  let totalBytes = 0;

  for (const item of files) {
    const norm = normalizeMediaRelPath(item.rel);
    if (!norm) throw new Error(`Invalid pack relative path: ${item.rel}`);
    const info = await hashFileStream(item.full);
    manifestFiles.push({
      path: norm,
      size: info.size,
      sha256: info.sha256,
    });
    crcByPath.set(norm, info.crc32);
    totalBytes += info.size;
    if (norm.startsWith('cards/')) cards++;
    else if (norm.startsWith('thumbs/')) thumbs++;
    else if (norm.startsWith('assets/') && norm.toLowerCase().endsWith('.pdf')) pdfs++;
  }

  manifestFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const rootInput = buildManifestRootDigestInput(manifestFiles);
  const rootSha256 = crypto.createHash('sha256').update(rootInput, 'utf8').digest('hex');

  const manifest = {
    schemaVersion: MEDIA_PACK_SCHEMA_VERSION,
    packId: MEDIA_PACK_ID,
    packVersion: String(packVersion),
    generatedAt,
    counts: {
      cards,
      thumbs,
      pdfs,
      totalFiles: manifestFiles.length,
    },
    totalBytes,
    rootSha256,
    files: manifestFiles,
  };

  const check = validateMediaManifest(manifest);
  if (!check.valid) {
    throw new Error(`Generated manifest failed validation: ${check.errors.join('; ')}`);
  }

  return { manifest, crcByPath };
}

function writeBuffer(stream, buf) {
  return new Promise((resolve, reject) => {
    if (stream.write(buf)) return resolve();
    stream.once('drain', resolve);
    stream.once('error', reject);
  });
}

function pipeFileToStream(srcPath, destStream) {
  return new Promise((resolve, reject) => {
    const rs = fs.createReadStream(srcPath, { highWaterMark: 128 * 1024 });
    rs.on('error', reject);
    rs.on('data', (chunk) => {
      if (!destStream.write(chunk)) {
        rs.pause();
        destStream.once('drain', () => rs.resume());
      }
    });
    rs.on('end', resolve);
  });
}

// Fixed DOS timestamp (2026-01-01 00:00:00) for reproducible archive headers
const DOS_TIME = 0x0000;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const UTF8_FLAG = 0x0800;

function makeLocalHeader({ nameBuf, method, crc32, compSize, uncompSize }) {
  const hdr = Buffer.alloc(30 + nameBuf.length);
  hdr.writeUInt32LE(0x04034b50, 0); // local file header signature
  hdr.writeUInt16LE(20, 4); // version needed to extract (2.0)
  hdr.writeUInt16LE(UTF8_FLAG, 6);
  hdr.writeUInt16LE(method, 8);
  hdr.writeUInt16LE(DOS_TIME, 10);
  hdr.writeUInt16LE(DOS_DATE, 12);
  hdr.writeUInt32LE(crc32 >>> 0, 14);
  hdr.writeUInt32LE(compSize >>> 0, 18);
  hdr.writeUInt32LE(uncompSize >>> 0, 22);
  hdr.writeUInt16LE(nameBuf.length, 26);
  hdr.writeUInt16LE(0, 28); // extra field length
  nameBuf.copy(hdr, 30);
  return hdr;
}

function makeCentralHeader({ nameBuf, method, crc32, compSize, uncompSize, localOffset }) {
  const hdr = Buffer.alloc(46 + nameBuf.length);
  hdr.writeUInt32LE(0x02014b50, 0); // central directory signature
  hdr.writeUInt16LE(20, 4); // version made by
  hdr.writeUInt16LE(20, 6); // version needed
  hdr.writeUInt16LE(UTF8_FLAG, 8);
  hdr.writeUInt16LE(method, 10);
  hdr.writeUInt16LE(DOS_TIME, 12);
  hdr.writeUInt16LE(DOS_DATE, 14);
  hdr.writeUInt32LE(crc32 >>> 0, 16);
  hdr.writeUInt32LE(compSize >>> 0, 20);
  hdr.writeUInt32LE(uncompSize >>> 0, 24);
  hdr.writeUInt16LE(nameBuf.length, 28);
  hdr.writeUInt16LE(0, 30); // extra length
  hdr.writeUInt16LE(0, 32); // comment length
  hdr.writeUInt16LE(0, 34); // disk number start
  hdr.writeUInt16LE(0, 36); // internal file attributes
  hdr.writeUInt32LE(0, 38); // external file attributes
  hdr.writeUInt32LE(localOffset >>> 0, 42);
  nameBuf.copy(hdr, 46);
  return hdr;
}

function makeEocd({ entryCount, cdSize, cdOffset }) {
  const buf = Buffer.alloc(22);
  buf.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  buf.writeUInt16LE(0, 4); // disk number
  buf.writeUInt16LE(0, 6); // cd start disk
  buf.writeUInt16LE(entryCount, 8);
  buf.writeUInt16LE(entryCount, 10);
  buf.writeUInt32LE(cdSize >>> 0, 12);
  buf.writeUInt32LE(cdOffset >>> 0, 16);
  buf.writeUInt16LE(0, 20); // comment length
  return buf;
}

/**
 * Create a streaming standard ZIP archive containing `manifest.json` (DEFLATE)
 * followed by all media files (STORE for pre-compressed JPG/PDF -> fast mobile extraction).
 */
export async function createMediaPackZip({
  srcDir,
  outZipPath,
  packVersion = '1',
  appDataPath = null,
  writeCompanionFiles = true,
}) {
  const files = collectPackFiles(srcDir, { appDataPath });
  const { manifest, crcByPath } = await buildMediaPackManifest(files, { packVersion });

  if (files.length + 1 > 65535) {
    throw new Error('Too many entries for ZIP32 archive');
  }
  if (manifest.totalBytes > 3.8 * 1024 * 1024 * 1024) {
    throw new Error('Pack exceeds ZIP32 4 GiB limit; ZIP64 required');
  }

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  const tmpZipPath = `${outZipPath}.tmp.${process.pid}`;
  const out = fs.createWriteStream(tmpZipPath);
  const centralEntries = [];
  let offset = 0;

  try {
    // 1. Write manifest.json first (DEFLATE) so unpackers can inspect it immediately
    const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
    const manifestBuf = Buffer.from(manifestJson, 'utf8');
    const manifestDeflated = zlib.deflateRawSync(manifestBuf, { level: 6 });
    const manifestCrc = crc32Buffer(manifestBuf);
    const manifestName = Buffer.from('manifest.json', 'utf8');
    const mLocal = makeLocalHeader({
      nameBuf: manifestName,
      method: 8,
      crc32: manifestCrc,
      compSize: manifestDeflated.length,
      uncompSize: manifestBuf.length,
    });
    await writeBuffer(out, mLocal);
    await writeBuffer(out, manifestDeflated);
    centralEntries.push(
      makeCentralHeader({
        nameBuf: manifestName,
        method: 8,
        crc32: manifestCrc,
        compSize: manifestDeflated.length,
        uncompSize: manifestBuf.length,
        localOffset: offset,
      }),
    );
    offset += mLocal.length + manifestDeflated.length;

    // 2. Stream every media file (STORE, method 0)
    const fullByRel = new Map(files.map((f) => [f.rel, f.full]));
    for (const entry of manifest.files) {
      const fullPath = fullByRel.get(entry.path);
      const nameBuf = Buffer.from(entry.path, 'utf8');
      const crc32 = crcByPath.get(entry.path);
      const localHdr = makeLocalHeader({
        nameBuf,
        method: 0,
        crc32,
        compSize: entry.size,
        uncompSize: entry.size,
      });
      await writeBuffer(out, localHdr);
      await pipeFileToStream(fullPath, out);
      centralEntries.push(
        makeCentralHeader({
          nameBuf,
          method: 0,
          crc32,
          compSize: entry.size,
          uncompSize: entry.size,
          localOffset: offset,
        }),
      );
      offset += localHdr.length + entry.size;
    }

    // 3. Write Central Directory + EOCD
    const cdOffset = offset;
    let cdSize = 0;
    for (const cd of centralEntries) {
      await writeBuffer(out, cd);
      cdSize += cd.length;
    }
    const eocd = makeEocd({
      entryCount: centralEntries.length,
      cdSize,
      cdOffset,
    });
    await writeBuffer(out, eocd);

    await new Promise((resolve, reject) => {
      out.on('error', reject);
      out.end(resolve);
    });

    fs.renameSync(tmpZipPath, outZipPath);
  } catch (err) {
    out.destroy();
    fs.rmSync(tmpZipPath, { force: true });
    throw err;
  }

  const zipHash = await hashFileStream(outZipPath);
  const manifestOutPath = outZipPath.replace(/\.zip$/i, '.manifest.json');
  const shaOutPath = outZipPath.replace(/\.zip$/i, '.sha256');
  if (writeCompanionFiles) {
    fs.writeFileSync(manifestOutPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    fs.writeFileSync(shaOutPath, `${zipHash.sha256}  ${path.basename(outZipPath)}\n`, 'utf8');
  }

  return {
    zipPath: outZipPath,
    zipBytes: zipHash.size,
    zipSha256: zipHash.sha256,
    manifestPath: writeCompanionFiles ? manifestOutPath : null,
    sha256Path: writeCompanionFiles ? shaOutPath : null,
    manifest,
  };
}

/**
 * Pure Node ZIP reader & full integrity verifier (reads Central Directory,
 * validates manifest.json, rootSha256, and every entry's size, CRC-32, and SHA-256).
 */
export async function verifyMediaPackZip(zipPath) {
  const stat = fs.statSync(zipPath);
  const fd = fs.openSync(zipPath, 'r');
  try {
    // Locate EOCD within last 65 KiB + 22 bytes
    const tailSize = Math.min(stat.size, 65557);
    const tail = Buffer.alloc(tailSize);
    fs.readSync(fd, tail, 0, tailSize, stat.size - tailSize);
    let eocdPos = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos < 0) throw new Error('Invalid ZIP: EOCD signature not found');

    const totalEntries = tail.readUInt16LE(eocdPos + 10);
    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);

    const cdBuf = Buffer.alloc(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    const entries = new Map();
    let p = 0;
    for (let i = 0; i < totalEntries; i++) {
      if (cdBuf.readUInt32LE(p) !== 0x02014b50) {
        throw new Error(`Invalid ZIP central directory entry at index ${i}`);
      }
      const method = cdBuf.readUInt16LE(p + 10);
      const crc32 = cdBuf.readUInt32LE(p + 16);
      const compSize = cdBuf.readUInt32LE(p + 20);
      const uncompSize = cdBuf.readUInt32LE(p + 24);
      const nameLen = cdBuf.readUInt16LE(p + 28);
      const extraLen = cdBuf.readUInt16LE(p + 30);
      const commentLen = cdBuf.readUInt16LE(p + 32);
      const localOffset = cdBuf.readUInt32LE(p + 42);
      const name = cdBuf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      entries.set(name, { name, method, crc32, compSize, uncompSize, localOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }

    const readEntryDataOffset = (entry) => {
      const lh = Buffer.alloc(30);
      fs.readSync(fd, lh, 0, 30, entry.localOffset);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`Invalid local header for ${entry.name}`);
      const nLen = lh.readUInt16LE(26);
      const eLen = lh.readUInt16LE(28);
      return entry.localOffset + 30 + nLen + eLen;
    };

    const mEntry = entries.get('manifest.json');
    if (!mEntry) throw new Error('ZIP archive is missing manifest.json');
    const mDataOffset = readEntryDataOffset(mEntry);
    const mComp = Buffer.alloc(mEntry.compSize);
    fs.readSync(fd, mComp, 0, mEntry.compSize, mDataOffset);
    const mRaw = mEntry.method === 8 ? zlib.inflateRawSync(mComp) : mEntry.method === 0 ? mComp : null;
    if (!mRaw) throw new Error(`Unsupported compression method ${mEntry.method} for manifest.json`);
    if (crc32Buffer(mRaw) !== mEntry.crc32) throw new Error('CRC-32 mismatch for manifest.json');

    const manifest = JSON.parse(mRaw.toString('utf8'));
    const validation = validateMediaManifest(manifest);
    if (!validation.valid) {
      throw new Error(`Invalid manifest.json: ${validation.errors.join('; ')}`);
    }

    const expectedRoot = crypto
      .createHash('sha256')
      .update(buildManifestRootDigestInput(manifest.files), 'utf8')
      .digest('hex');
    if (expectedRoot !== manifest.rootSha256.toLowerCase()) {
      throw new Error('manifest.json rootSha256 mismatch');
    }

    // Stream-verify every listed file inside the ZIP
    const chunkBuf = Buffer.allocUnsafe(64 * 1024);
    for (const item of manifest.files) {
      const entry = entries.get(item.path);
      if (!entry) throw new Error(`Missing file in ZIP: ${item.path}`);
      if (entry.uncompSize !== item.size) {
        throw new Error(`Size mismatch for ${item.path}: expected ${item.size}, got ${entry.uncompSize}`);
      }
      const dataOffset = readEntryDataOffset(entry);
      const hash = crypto.createHash('sha256');
      let crc = 0;

      if (entry.method === 0) {
        let remaining = entry.compSize;
        let pos = dataOffset;
        while (remaining > 0) {
          const toRead = Math.min(remaining, chunkBuf.length);
          const n = fs.readSync(fd, chunkBuf, 0, toRead, pos);
          if (n <= 0) throw new Error(`Unexpected EOF while reading ${item.path}`);
          const slice = chunkBuf.subarray(0, n);
          hash.update(slice);
          crc = crc32Update(crc, slice);
          pos += n;
          remaining -= n;
        }
      } else if (entry.method === 8) {
        const comp = Buffer.alloc(entry.compSize);
        fs.readSync(fd, comp, 0, entry.compSize, dataOffset);
        const raw = zlib.inflateRawSync(comp);
        hash.update(raw);
        crc = crc32Buffer(raw);
      } else {
        throw new Error(`Unsupported compression method ${entry.method} for ${item.path}`);
      }

      if ((crc >>> 0) !== entry.crc32) {
        throw new Error(`CRC-32 mismatch for ${item.path}`);
      }
      const actualSha = hash.digest('hex');
      if (actualSha !== item.sha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch for ${item.path}`);
      }
    }

    return {
      ok: true,
      packVersion: manifest.packVersion,
      rootSha256: manifest.rootSha256,
      counts: manifest.counts,
      totalBytes: manifest.totalBytes,
      zipBytes: stat.size,
    };
  } finally {
    fs.closeSync(fd);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (name) => {
    const found = args.find((a) => a.startsWith(`--${name}=`));
    return found ? found.slice(name.length + 3) : null;
  };

  const verifyTarget = getArg('verify');
  if (verifyTarget) {
    const res = await verifyMediaPackZip(path.resolve(verifyTarget));
    console.log(
      `[pack-assets] VERIFIED ${verifyTarget}: v${res.packVersion}, ${res.counts.totalFiles} files (${(res.totalBytes / 1048576).toFixed(2)} MB raw, ${(res.zipBytes / 1048576).toFixed(2)} MB zip), rootSha256=${res.rootSha256.slice(0, 16)}...`,
    );
    return;
  }

  const packVersion = getArg('version') || process.env.ASSETS_PACK_VERSION || '1';
  const srcDir = path.resolve(getArg('src') || process.env.TTS_PACK_DIR || path.join(ROOT, 'tts_pack'));
  const outDir = path.resolve(getArg('out-dir') || path.join(ROOT, 'release-artifacts'));
  const outZipPath = path.resolve(getArg('out') || path.join(outDir, `vantage-assets-v${packVersion}.zip`));
  const appDataPath = path.join(ROOT, 'public', 'data', 'app-data.json');

  const t0 = Date.now();
  const res = await createMediaPackZip({
    srcDir,
    outZipPath,
    packVersion,
    appDataPath,
    writeCompanionFiles: true,
  });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `[pack-assets] Created ${res.zipPath} in ${sec}s\n` +
      `  version:    v${res.manifest.packVersion} (schema v${res.manifest.schemaVersion})\n` +
      `  files:      ${res.manifest.counts.totalFiles} (cards=${res.manifest.counts.cards}, thumbs=${res.manifest.counts.thumbs}, pdfs=${res.manifest.counts.pdfs})\n` +
      `  raw size:   ${(res.manifest.totalBytes / 1048576).toFixed(2)} MB\n` +
      `  zip size:   ${(res.zipBytes / 1048576).toFixed(2)} MB\n` +
      `  zip sha256: ${res.zipSha256}\n` +
      `  root sha256:${res.manifest.rootSha256}`,
  );
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('[pack-assets] ERROR:', err.message || err);
    process.exit(1);
  });
}
