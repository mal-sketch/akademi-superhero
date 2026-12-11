'use strict';
/**
 * pack-officer-clips.js — kemas klip MP3 petugas menjadi bundle base64 teks
 * di public/audio/clips-bundle/bundle-XX.json.
 *
 * Kenapa: jalur push GitHub yang tersedia (MCP push_files) hanya menerima
 * teks UTF-8, file MP3 biner tidak bisa lewat tanpa korupsi. Bundle teks
 * ini ikut ter-push; server (server/clips.js ensureClipsFromBundle)
 * men-decode-nya kembali menjadi public/audio/officer/*.mp3 saat start
 * bila file MP3 belum ada (mis. impor segar di Bonto).
 *
 * Jalankan ulang setiap kali klip berubah:
 *   node tools/pack-officer-clips.js
 */
const fs = require('fs');
const path = require('path');

const AUDIO_DIR = path.join(__dirname, '..', 'public', 'audio');
const BUNDLE_DIR = path.join(AUDIO_DIR, 'clips-bundle');
const MAX_CHUNK_BYTES = 600 * 1024; // teks JSON per file bundle

function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(AUDIO_DIR, 'manifest.json'), 'utf8'));
  fs.mkdirSync(BUNDLE_DIR, { recursive: true });
  for (const f of fs.readdirSync(BUNDLE_DIR)) {
    if (/^bundle-\d+\.json$/.test(f)) fs.unlinkSync(path.join(BUNDLE_DIR, f));
  }

  let chunk = {};
  let chunkBytes = 2;
  let chunkIndex = 0;
  let totalMp3 = 0;
  const written = [];

  function flush() {
    if (!Object.keys(chunk).length) return;
    chunkIndex += 1;
    const name = `bundle-${String(chunkIndex).padStart(2, '0')}.json`;
    const text = JSON.stringify(chunk);
    fs.writeFileSync(path.join(BUNDLE_DIR, name), text);
    written.push({ name, bytes: Buffer.byteLength(text), files: Object.keys(chunk).length });
    chunk = {};
    chunkBytes = 2;
  }

  for (const clip of manifest) {
    const filePath = path.join(AUDIO_DIR, clip.file);
    const data = fs.readFileSync(filePath);
    totalMp3 += data.length;
    const b64 = data.toString('base64');
    const entryBytes = clip.file.length + b64.length + 8;
    if (chunkBytes + entryBytes > MAX_CHUNK_BYTES && Object.keys(chunk).length) flush();
    chunk[clip.file] = b64;
    chunkBytes += entryBytes;
  }
  flush();

  console.log(`Klip dikemas: ${manifest.length}, total MP3 ${totalMp3} byte`);
  for (const w of written) console.log(`  ${w.name}: ${w.files} klip, ${w.bytes} byte teks`);
}

if (require.main === module) main();
module.exports = { main };
