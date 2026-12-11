'use strict';
/**
 * tiktok.js — koneksi TikTok LIVE (tiktok-live-connector v2.6.x).
 *
 * API yang dipakai (dicek dari README + type definitions paket v2.6.0):
 *   const { TikTokLiveConnection, WebcastEvent, ControlEvent } =
 *     await import('tiktok-live-connector');  // ESM: JANGAN pakai require()
 *   const conn = new TikTokLiveConnection(username, { enableExtendedGiftInfo: true });
 *   await conn.connect()            // reject UserOfflineError bila belum live
 *   conn.on(WebcastEvent.CHAT, data => ...)       // data.user, data.comment
 *   conn.on(WebcastEvent.GIFT, data => ...)       // data.giftId, data.repeatCount,
 *                                                 // data.repeatEnd, data.giftDetails
 *   conn.on(WebcastEvent.MEMBER, data => ...)
 *   conn.on(WebcastEvent.STREAM_END, data => ...)
 *   conn.on(ControlEvent.DISCONNECTED, () => ...)
 *   conn.disconnect()
 *
 * Gift: nilai = diamondCount x repeatCount. Gift streak (giftType 1) hanya
 * diproses saat repeatEnd=true; gift non-streak diproses langsung.
 * Auto-reconnect: coba lagi tiap 5 detik, backoff sampai maks 30 detik.
 * Server TIDAK PERNAH crash karena koneksi TikTok gagal.
 */
const config = require('./config');

let TikTokLiveConnection = null;
let WebcastEvent = null;
let ControlEvent = null;
let libLoadPromise = null;
// tiktok-live-connector v2.6.0 adalah ES Module murni: require() di CommonJS
// melempar ERR_REQUIRE_ESM, jadi harus dimuat dengan dynamic import().
// (Perbaikan 2026-12-11: di Bonto, require() gagal diam-diam dan live TikTok
// tidak pernah tersambung; server hanya jalan dalam mode simulasi.)
function ensureLib() {
  if (TikTokLiveConnection) return Promise.resolve(true);
  if (!libLoadPromise) {
    libLoadPromise = import('tiktok-live-connector').then((lib) => {
      TikTokLiveConnection = lib.TikTokLiveConnection;
      WebcastEvent = lib.WebcastEvent;
      ControlEvent = lib.ControlEvent;
      return true;
    }).catch((err) => {
      console.warn(`[tiktok] paket tiktok-live-connector tidak bisa dimuat: ${err.message}`);
      libLoadPromise = null;
      return false;
    });
  }
  return libLoadPromise;
}

function extractUser(data) {
  const u = data?.user || {};
  const pic = u.profilePicture;
  const profilePictureUrl =
    (Array.isArray(pic?.urls) && pic.urls[0]) ||
    (Array.isArray(pic?.url) && pic.url[0]) ||
    (typeof pic === 'string' ? pic : null) ||
    u.profilePictureUrl || null;
  return {
    userId: String(u.userId ?? u.uniqueId ?? 'anon'),
    uniqueId: String(u.uniqueId || u.nickname || 'anon'),
    nickname: String(u.nickname || u.uniqueId || 'Penonton'),
    profilePictureUrl,
  };
}

function extractGift(data) {
  const details = data?.giftDetails || {};
  const ext = data?.extendedGiftInfo || {};
  const diamondCount = Number(
    data?.diamondCount ?? details.diamondCount ?? ext.diamond_count ??
    ext.diamondCount ?? ext.cost ?? 1
  ) || 1;
  const repeatCount = Number(data?.repeatCount ?? 1) || 1;
  const repeatEnd = data?.repeatEnd === true || data?.repeatEnd === 1;
  const giftType = Number(
    data?.gift?.gift_type ?? details.giftType ?? data?.giftType ?? 0
  ) || 0;
  const giftName = String(
    data?.giftName ?? ext.name ?? details.giftName ?? `Gift #${data?.giftId ?? '?'}`
  );
  return { giftName, diamondCount, repeatCount, giftType, repeatEnd };
}

function createTikTok({ onChat, onGift, onStatus }) {
  let status = 'menunggu_live'; // menunggu_live | terhubung | terputus
  let connection = null;
  let reconnectTimer = null;
  let delayMs = config.reconnectInitialMs;
  let stopped = false;

  function setStatus(next) {
    if (status === next) return;
    status = next;
    console.log(`[tiktok] status: ${next}`);
    try { onStatus(next); } catch (e) { console.warn(`[tiktok] onStatus: ${e.message}`); }
  }
  function getStatus() { return status; }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    const wait = delayMs;
    delayMs = Math.min(delayMs * 2, config.reconnectMaxMs);
    console.log(`[tiktok] coba sambung lagi dalam ${wait / 1000} detik...`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect().catch(() => {});
    }, wait);
  }

  async function connect() {
    if (stopped) return;
    if (!config.tiktokUsername) {
      setStatus('menunggu_live');
      return; // tanpa username: diam menunggu konfigurasi, jangan spam reconnect
    }
    if (!TikTokLiveConnection) {
      const loaded = await ensureLib();
      if (!loaded) {
        setStatus('terputus');
        scheduleReconnect();
        return;
      }
    }
    try {
      connection = new TikTokLiveConnection(config.tiktokUsername, {
        enableExtendedGiftInfo: true,
        processInitialData: false,
      });

      connection.on(WebcastEvent.CHAT, (data) => {
        try {
          const user = extractUser(data);
          const comment = String(data?.comment || '');
          if (comment) onChat(user, comment);
        } catch (err) { console.warn(`[tiktok] chat: ${err.message}`); }
      });

      connection.on(WebcastEvent.GIFT, (data) => {
        try {
          const gift = extractGift(data);
          // Streak (giftType 1): proses HANYA saat streak selesai.
          if (gift.giftType === 1 && !gift.repeatEnd) return;
          const user = extractUser(data);
          const coins = gift.diamondCount * gift.repeatCount;
          onGift(user, { ...gift, coins });
        } catch (err) { console.warn(`[tiktok] gift: ${err.message}`); }
      });

      connection.on(WebcastEvent.MEMBER, () => {
        // Join penonton: dicatat saja, tidak masuk antrean.
      });

      connection.on(WebcastEvent.STREAM_END, () => {
        console.log('[tiktok] live berakhir');
        setStatus('menunggu_live');
        try { connection.disconnect(); } catch (_) {}
        connection = null;
        scheduleReconnect();
      });

      connection.on(ControlEvent.DISCONNECTED, () => {
        console.log('[tiktok] terputus dari live');
        setStatus('terputus');
        connection = null;
        scheduleReconnect();
      });

      const state = await connection.connect();
      delayMs = config.reconnectInitialMs; // reset backoff setelah berhasil
      setStatus('terhubung');
      console.log(`[tiktok] terhubung ke @${config.tiktokUsername} (roomId ${state?.roomId})`);
    } catch (err) {
      const name = err?.constructor?.name || err?.name || 'Error';
      console.warn(`[tiktok] gagal terhubung (${name}): ${err.message || err}`);
      setStatus('menunggu_live');
      connection = null;
      scheduleReconnect();
    }
  }

  function start() {
    stopped = false;
    connect().catch(() => {});
  }

  function stop() {
    stopped = true;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    try { connection?.disconnect(); } catch (_) {}
    connection = null;
  }

  return { start, stop, getStatus, setStatus };
}

module.exports = { createTikTok, extractUser, extractGift };
