'use strict';
/**
 * index.js — satu service Node: menyajikan frontend statis + WebSocket.
 * - GET  /health          keep-alive / ping
 * - GET  /avatar?u=...    proxy foto profil (hanya bila SHOW_PROFILE_PHOTO=true)
 * - POST /admin/skip      lewati pelamar di panggung (header x-admin-token)
 * - POST /admin/reset     kosongkan antrean + statistik
 * - WS   /ws              snapshot, status, queue, stage, stage_end, stats,
 *                         gift_fx, toast, idle, sim_ack
 *                         | audio_ready, speech_done (selalu diterima),
 *                           sim_comment, sim_gift (hanya bila SIM_ENABLED)
 * - Klip petugas statis: /audio/manifest.json + /audio/officer/*.mp3
 *   (express.static public/ mencakup public/audio/).
 */
require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');

const config = require('./config');
const { createState } = require('./state');
const { createQueue } = require('./queue');
const { createTikTok } = require('./tiktok');
const { simComment, simGift, handleChat, handleGift } = require('./simulator');
const { ensureClipsFromBundle } = require('./clips');

// Pulihkan MP3 klip petugas dari bundle base64 teks bila belum ada di disk
// (impor segar dari GitHub tidak membawa biner MP3). Lihat server/clips.js.
const clipRestore = ensureClipsFromBundle();
if (clipRestore.restored || clipRestore.missing) {
  console.log(`[audio] klip dipulihkan dari bundle: ${clipRestore.restored}, sudah ada: ${clipRestore.alreadyThere}, hilang: ${clipRestore.missing}`);
}

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders(res, filePath) {
    // Pastikan MIME klip MP3 benar di semua platform.
    if (filePath.toLowerCase().endsWith('.mp3')) {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
    if (filePath.endsWith('manifest.json')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

const state = createState(config);

// ---------- Broadcast WebSocket ----------
const clients = new Set();
function broadcast(type, data) {
  const msg = JSON.stringify({ type, data });
  for (const ws of clients) {
    try {
      if (ws.readyState === 1) ws.send(msg);
    } catch (_) { /* satu klien rusak jangan ganggu yang lain */ }
  }
}
function emit(type, data) { broadcast(type, data); }

// ---------- Antrean + loop panggung ----------
const queue = createQueue({ emit, state });
queue.processLoop().catch((err) => console.error('[queue] loop mati:', err));

// ---------- TikTok ----------
let tiktokStatus = 'menunggu_live';
const tiktok = createTikTok({
  onChat: (user, text) => handleChat(queue, user, text),
  onGift: (user, gift) => handleGift(queue, user, gift),
  onStatus: (s) => {
    tiktokStatus = s;
    broadcast('status', { tiktok: s });
  },
});
tiktok.start();

// ---------- Persistensi berkala ----------
setInterval(() => {
  try { state.save(); } catch (_) {}
}, config.stateSaveIntervalMs);
process.on('SIGINT', () => { try { state.save(); } catch (_) {} process.exit(0); });
process.on('SIGTERM', () => { try { state.save(); } catch (_) {} process.exit(0); });

// ---------- HTTP ----------
app.get('/health', (req, res) => {
  res.json({
    ok: true,
    tiktok: tiktokStatus,
    queue: queue.stats(),
    diterima: state.state.diterima,
    ditolak: state.state.ditolak,
    uptimeSec: Math.floor(process.uptime()),
  });
});

// Proxy foto profil — hanya bila SHOW_PROFILE_PHOTO=true.
// Whitelist host CDN TikTok, batasi ukuran + tipe konten.
app.get('/avatar', async (req, res) => {
  try {
    if (!config.showProfilePhoto) return res.status(403).json({ error: 'foto profil nonaktif' });
    const raw = String(req.query.u || '');
    let url;
    try { url = new URL(raw); } catch (_) { return res.status(400).json({ error: 'url tidak valid' }); }
    if (url.protocol !== 'https:') return res.status(400).json({ error: 'hanya https' });
    if (!config.avatarCdnHosts.includes(url.hostname)) {
      return res.status(403).json({ error: 'host tidak diizinkan' });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const r = await fetch(url.toString(), { signal: controller.signal });
    clearTimeout(timer);
    if (!r.ok) return res.status(502).json({ error: 'gagal ambil foto' });
    const type = r.headers.get('content-type') || '';
    if (!type.startsWith('image/')) return res.status(502).json({ error: 'bukan gambar' });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > config.avatarMaxBytes) return res.status(502).json({ error: 'gambar terlalu besar' });
    res.set('Content-Type', type);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch (err) {
    res.status(502).json({ error: 'gagal ambil foto' });
  }
});

// --- Rate limit sederhana untuk admin (per IP) ---
const adminHits = new Map();
function adminRateLimited(req, res) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const hits = (adminHits.get(ip) || []).filter((t) => now - t < config.adminWindowMs);
  if (hits.length >= config.adminMaxPerWindow) return true;
  hits.push(now);
  adminHits.set(ip, hits);
  return false;
}
function requireAdmin(req, res) {
  if (!config.adminToken) {
    res.status(503).json({ error: 'ADMIN_TOKEN belum diatur' });
    return false;
  }
  if (req.headers['x-admin-token'] !== config.adminToken) {
    res.status(401).json({ error: 'token salah' });
    return false;
  }
  if (adminRateLimited(req, res)) {
    res.status(429).json({ error: 'terlalu banyak permintaan' });
    return false;
  }
  return true;
}

app.post('/admin/skip', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ ok: true, skipped: queue.skipCurrent() });
});

app.post('/admin/reset', (req, res) => {
  if (!requireAdmin(req, res)) return;
  queue.resetAll();
  res.json({ ok: true });
});

// ---------- Server + WebSocket ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function snapshot() {
  return {
    tiktok: tiktokStatus,
    queue: queue.queueSnapshot(),
    stats: { ...state.snapshot(), antrean: queue.stats().menunggu },
    murid: state.latestStudents(8),
    simEnabled: config.simEnabled,
    officerFx: config.officerFx,
    giftThresholds: {
      duluan: [config.giftDuluanMin, config.giftDuluanMax],
      prioritas: [config.giftPrioritasMin, config.giftPrioritasMax],
      tes: config.giftTesMin,
    },
  };
}

wss.on('connection', (ws) => {
  clients.add(ws);
  ws._msgTimes = [];
  try {
    ws.send(JSON.stringify({ type: 'snapshot', data: snapshot() }));
  } catch (_) {}

  ws.on('message', (raw) => {
    try {
      // Rate limit WS: maks N pesan per jendela per klien.
      const now = Date.now();
      ws._msgTimes = ws._msgTimes.filter((t) => now - t < config.wsWindowMs);
      if (ws._msgTimes.length >= config.wsMaxMsgPerWindow) return;
      ws._msgTimes.push(now);

      const msg = JSON.parse(String(raw));
      if (!msg || typeof msg.type !== 'string') return;

      // audio_ready / speech_done: SELALU diterima (bukan hanya simulasi),
      // tetap kena rate limit WS di atas. Klien mengirim audio_ready setelah
      // tombol MULAI diklik (suara aktif); server hanya menunggu speech_done
      // bila suara dinyatakan aktif (lihat queue.js).
      if (msg.type === 'audio_ready') {
        queue.setAudioReady(msg.ready !== false);
        return;
      }
      if (msg.type === 'speech_done') {
        queue.notifySpeechDone(msg.id ?? msg.data?.id);
        return;
      }

      // sim_comment / sim_gift: hanya bila SIM_ENABLED. Balas sim_ack ke
      // pengirim saja (bukan broadcast) memakai nilai return simulator/queue.
      if (msg.type === 'sim_comment' || msg.type === 'sim_gift') {
        const kind = msg.type === 'sim_comment' ? 'comment' : 'gift';
        let ack;
        if (!config.simEnabled) {
          ack = { kind, ok: false, reason: 'sim_nonaktif' };
        } else {
          const result = kind === 'comment'
            ? simComment(queue, String(msg.nickname || 'Penonton'), String(msg.text || ''))
            : simGift(queue, String(msg.nickname || 'Penonton'), Number(msg.coins || 0));
          ack = { kind, ok: !!(result && result.ok) };
          if (result && result.reason) ack.reason = result.reason;
          if (result && result.effect) ack.effect = result.effect;
        }
        try { ws.send(JSON.stringify({ type: 'sim_ack', data: ack })); } catch (_) {}
      }
    } catch (_) { /* pesan rusak: abaikan, jangan crash */ }
  });

  // Bila tidak ada klien tersisa, suara dianggap tidak aktif agar stage
  // berikutnya tidak menunggu speech_done yang tidak akan pernah datang.
  const dropClient = () => {
    clients.delete(ws);
    if (clients.size === 0) queue.setAudioReady(false);
  };
  ws.on('close', dropClient);
  ws.on('error', dropClient);
});

server.listen(config.port, () => {
  console.log(`[server] Akademi Superhero jalan di http://localhost:${config.port}`);
  console.log(`[server] sim=${config.simEnabled} | foto profil=${config.showProfilePhoto} | LLM=${config.llmApiKey ? 'aktif' : 'fallback'} | officerFx=${config.officerFx} | TikTok=@${config.tiktokUsername || '(belum diatur)'}`);
  console.log(`[server] buka http://localhost:${config.port}/?sim=1 untuk mode simulasi`);
});
