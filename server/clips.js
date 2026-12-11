'use strict';
/**
 * clips.js — pemilih klip suara petugas dari public/audio/manifest.json.
 *
 * Manifest adalah ARRAY top-level:
 *   [{ id, kategori, effect, teks, durasi_detik, file }, ...]
 * `file` relatif dari public/audio/ (mis. "officer/terima_umum_01.mp3").
 * Kategori: terima_umum, terima_efek (effect: api|es|petir|kecepatan|
 * terbang|hewan|penyembuh|telekinesis|tak_terlihat|kekuatan_fisik|angin|
 * cahaya|umum), tolak_absurd, tolak_sensitif, tolak_error, stempel_terima,
 * stempel_tolak, idle, gift_duluan, gift_prioritas, gift_tes, gift_umum,
 * tes_kekuatan.
 *
 * Toleran: manifest belum ada / rusak / bukan array -> daftar kosong,
 * pickClip mengembalikan null, server TIDAK crash. Klien memakai subtitle
 * fallback generik (FALLBACK_SUBTITLES) bila audio_id null.
 *
 * Anti-pengulangan: GLOBAL (bukan per kategori) — 8 id klip terakhir yang
 * dipilih (kategori apa pun) dihindari. Bila semua kandidat ada di riwayat
 * (kategori kecil), pengulangan terpaksa diizinkan agar tetap ada klip.
 *
 * Fungsi murni untuk tes Node: loadManifest, createClipPicker,
 * cleanReaderText, fallbackSubtitle.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_MANIFEST_PATH = path.join(__dirname, '..', 'public', 'audio', 'manifest.json');
const RECENT_LIMIT = 8;

// Subtitle generik aman bila klip tidak tersedia (manifest kosong / kategori
// belum ada). Tidak pernah mengandung teks pelamar.
const FALLBACK_SUBTITLES = {
  terima: 'Wah, kekuatanmu jelas batasnya! Masuk, calon murid!',
  terima_umum: 'Wah, kekuatanmu jelas batasnya! Masuk, calon murid!',
  terima_efek: 'Wah, kekuatanmu jelas batasnya! Masuk, calon murid!',
  tolak_absurd: 'Waduh, kekuatannya tidak jelas. Coba yang lain ya!',
  tolak_sensitif: 'Waduh, itu nggak boleh masuk akademi!',
  tolak_error: 'Petugas lagi pusing, coba lagi nanti ya!',
  stempel_terima: 'DITERIMA!',
  stempel_tolak: 'DITOLAK!',
  idle: 'Ayo ketik kekuatan supermu di komentar!',
  gift_duluan: 'Terima kasih! Kamu naik antrean!',
  gift_prioritas: 'Terima kasih! Jalur prioritas dibuka!',
  gift_tes: 'Terima kasih! Tes kekuatan disiapkan!',
  gift_umum: 'Terima kasih banyak!',
  tes_kekuatan: 'Ayo, tunjukkan kekuatanmu!',
};

function fallbackSubtitle(kategori) {
  return FALLBACK_SUBTITLES[kategori] || 'Kapten Gerbang sedang menilai...';
}

/** Saring entri manifest yang valid saja. */
function sanitizeClips(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue;
    const id = String(c.id || '').trim();
    const kategori = String(c.kategori || '').trim();
    const teks = String(c.teks || '').trim();
    const file = String(c.file || '').trim();
    if (!id || !kategori || !teks || !file) continue;
    out.push({
      id,
      kategori,
      effect: c.effect ? String(c.effect).trim() : null,
      teks,
      durasi_detik: Number.isFinite(Number(c.durasi_detik)) ? Number(c.durasi_detik) : null,
      file,
    });
  }
  return out;
}

/**
 * Muat manifest dari disk. Tidak pernah throw:
 * file belum ada / JSON rusak / bukan array -> [].
 */
function loadManifest(manifestPath) {
  const p = manifestPath || DEFAULT_MANIFEST_PATH;
  try {
    const raw = fs.readFileSync(p, 'utf8');
    return sanitizeClips(JSON.parse(raw));
  } catch (_) {
    return [];
  }
}

/**
 * Buat pemilih klip murni (bisa dites; rng bisa diinjeksi).
 * pickClip(kategori, effect?):
 * - kategori 'terima' atau 'terima_efek': utamakan terima_efek dengan
 *   effect yang sama; bila tidak ada, terima_umum.
 * - kategori lain: klip kategori itu persis.
 * Mengembalikan objek klip atau null bila tidak ada kandidat.
 */
function createClipPicker(clipsArray, rng) {
  const clips = sanitizeClips(clipsArray);
  const random = typeof rng === 'function' ? rng : Math.random;
  const recent = []; // id 8 pemilihan terakhir (global, semua kategori)

  function candidatesFor(kategori, effect) {
    if (kategori === 'terima' || kategori === 'terima_efek') {
      if (effect) {
        const byEffect = clips.filter((c) => c.kategori === 'terima_efek' && c.effect === effect);
        if (byEffect.length) return byEffect;
      }
      return clips.filter((c) => c.kategori === 'terima_umum');
    }
    return clips.filter((c) => c.kategori === kategori);
  }

  function pickClip(kategori, effect) {
    const candidates = candidatesFor(kategori, effect);
    if (!candidates.length) return null;
    let pool = candidates.filter((c) => !recent.includes(c.id));
    if (!pool.length) pool = candidates; // kategori kecil: terpaksa ulang
    const idx = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    const clip = pool[Math.max(0, idx)];
    recent.push(clip.id);
    if (recent.length > RECENT_LIMIT) recent.splice(0, recent.length - RECENT_LIMIT);
    return clip;
  }

  return {
    pickClip,
    clips,
    get size() { return clips.length; },
    recent: () => recent.slice(),
  };
}

/**
 * Bersihkan teks kekuatan untuk dibacakan Web Speech penonton:
 * - buang URL dan mention
 * - buang emoji / simbol aneh (sisakan huruf, angka, spasi, . , ! ? ' -)
 * - huruf berulang lebih dari 2 jadi 2 ("kuaaat" -> "kuaat")
 * - rapikan spasi, maksimal 60 karakter
 * Taruh di clips.js (bukan queue.js) agar murni & mudah dites bersama
 * logika suara lain.
 */
function cleanReaderText(text) {
  let s = String(text || '');
  s = s.replace(/https?:\/\/\S+/gi, ' ');
  s = s.replace(/www\.\S+/gi, ' ');
  s = s.replace(/@\S+/g, ' ');
  s = s.replace(/[^\p{L}\p{N}\s.,!?'-]/gu, ' ');
  s = s.replace(/(\p{L})\1{2,}/gu, '$1$1');
  s = s.replace(/([.,!?])\1+/g, '$1');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/\s+([.,!?])/g, '$1');
  if (s.length > 60) s = s.slice(0, 60).trim();
  return s;
}

/**
 * Pulihkan file MP3 klip dari bundle base64 teks
 * (public/audio/clips-bundle/bundle-*.json, dibuat tools/pack-officer-clips.js)
 * bila file MP3 belum ada di disk — mis. impor segar dari GitHub di Bonto,
 * karena jalur push yang tersedia hanya membawa teks, bukan biner MP3.
 * Hanya menulis file yang tercantum di manifest dan belum ada.
 * Tidak pernah throw; mengembalikan { restored, alreadyThere, missing }.
 */
function ensureClipsFromBundle(audioDir) {
  const dir = audioDir || path.join(__dirname, '..', 'public', 'audio');
  const result = { restored: 0, alreadyThere: 0, missing: 0 };
  try {
    const clips = loadManifest(path.join(dir, 'manifest.json'));
    if (!clips.length) return result;
    const need = [];
    for (const clip of clips) {
      if (fs.existsSync(path.join(dir, clip.file))) result.alreadyThere += 1;
      else need.push(clip.file);
    }
    if (!need.length) return result;

    const bundleDir = path.join(dir, 'clips-bundle');
    const bundle = {};
    let bundleFiles = [];
    try {
      bundleFiles = fs.readdirSync(bundleDir)
        .filter((f) => /^bundle-\d+\.json$/.test(f))
        .sort();
    } catch (_) { bundleFiles = []; }
    for (const f of bundleFiles) {
      try {
        Object.assign(bundle, JSON.parse(fs.readFileSync(path.join(bundleDir, f), 'utf8')));
      } catch (_) { /* satu bundle rusak jangan ganggu yang lain */ }
    }

    for (const file of need) {
      const b64 = bundle[file];
      if (!b64) { result.missing += 1; continue; }
      try {
        const dest = path.join(dir, file);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
        result.restored += 1;
      } catch (_) { result.missing += 1; }
    }
  } catch (_) { /* server tidak boleh crash karena klip */ }
  return result;
}

module.exports = {
  DEFAULT_MANIFEST_PATH,
  RECENT_LIMIT,
  FALLBACK_SUBTITLES,
  fallbackSubtitle,
  sanitizeClips,
  loadManifest,
  createClipPicker,
  cleanReaderText,
  ensureClipsFromBundle,
};
