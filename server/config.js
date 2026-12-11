'use strict';
/**
 * config.js — semua angka dan pengaturan dalam satu tempat.
 * Nilai diambil dari environment (.env) dengan default yang aman.
 */
require('dotenv').config();

function num(v, dflt) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}
function bool(v, dflt) {
  if (v === undefined || v === '') return dflt;
  return String(v).toLowerCase() === 'true';
}

const config = {
  // Server
  port: num(process.env.PORT, 3000),

  // TikTok
  tiktokUsername: (process.env.TIKTOK_USERNAME || '').replace(/^@/, '').trim(),

  // LLM (boleh kosong -> mode fallback berbasis aturan)
  llmApiUrl: (process.env.LLM_API_URL || '').trim(),
  llmApiKey: (process.env.LLM_API_KEY || '').trim(),
  llmModel: (process.env.LLM_MODEL || '').trim(),
  llmTimeoutMs: num(process.env.LLM_TIMEOUT_MS, 5000),

  // Fitur
  simEnabled: bool(process.env.SIM_ENABLED, true),
  showProfilePhoto: bool(process.env.SHOW_PROFILE_PHOTO, false),

  // Panggung
  stageMs: num(process.env.STAGE_MS, 9000),
  // Batas keras menunggu speech_done klien (ms). Stage berakhir pada
  // max(STAGE_MS, speech_done), tetapi tidak pernah melewati batas ini
  // hanya karena suara (lihat queue.js).
  stageHardCapMs: 20000,

  // Efek megafon WebAudio untuk klip petugas di klien (OFFICER_FX).
  officerFx: bool(process.env.OFFICER_FX, true),

  // Admin
  adminToken: (process.env.ADMIN_TOKEN || '').trim(),

  // --- Antrean ---
  queueMax: 30,            // antrean maksimal
  commentMinLen: 3,        // komentar lebih pendek diabaikan
  commentMaxLen: 60,       // komentar lebih panjang diabaikan
  cooldownMs: 60 * 1000,   // jeda sebelum akun boleh melamar lagi
  duplicateWindowMs: 20 * 1000, // duplikat teks persis beda akun dalam jeda ini diabaikan

  // --- Gift (nilai dalam koin = diamondCount x repeatCount) ---
  giftDuluanMin: 1,        // DULUAN: 1-9 koin -> naik 2 posisi
  giftDuluanMax: 9,
  giftDuluanSteps: 2,
  giftPrioritasMin: 10,     // PRIORITAS: 10-99 koin -> ke urutan terdepan + lencana
  giftPrioritasMax: 99,
  giftTesMin: 100,          // TES KEKUATAN: 100+ koin -> prioritas + demo panjang

  // --- TikTok reconnect ---
  reconnectInitialMs: 5000,  // coba lagi tiap 5 detik
  reconnectMaxMs: 30000,     // backoff maksimal 30 detik

  // --- Penilai ---
  judgeCacheMax: 200,       // cache hasil LLM maks 200 entri

  // --- Persistensi ---
  stateFile: 'data/state.json',
  stateSaveIntervalMs: 30 * 1000,

  // --- Rate limit ---
  wsMaxMsgPerWindow: 20,    // maks pesan WS per klien per jendela
  wsWindowMs: 10 * 1000,
  adminMaxPerWindow: 10,    // maks panggilan admin per IP per jendela
  adminWindowMs: 60 * 1000,
  avatarMaxBytes: 200 * 1024, // maks ukuran foto profil via proxy

  // --- Avatar ---
  avatarCdnHosts: [
    'p16-sign-sg.tiktokcdn.com',
    'p16-sign-va.tiktokcdn.com',
    'p16-sign.tiktokcdn.com',
    'p77-sign-sg.tiktokcdn.com',
    'p77-sign-va.tiktokcdn.com',
    'lf16-cdn-tos.tiktokcdn-us.com',
    'p16-pu-sign-no.tiktokcdn-eu.com',
  ],
};

module.exports = config;
