'use strict';
/* audio.js — mesin suara Akademi Superhero.
 *
 * Sumber suara:
 * - Petugas (Kapten Gerbang): klip MP3 rekaman /audio/officer/*.mp3 dari
 *   /audio/manifest.json, diberi efek megafon WebAudio (bila officer_fx).
 * - Bacaan komentar penonton: Web Speech API id-ID di HP, HANYA bila ada
 *   suara Indonesia (voice lang id*) di perangkat; pitch/rate divariasikan
 *   per penonton dari hash username/avatarSeed.
 * - SFX: WebAudio prosedural (thud, fanfare, buzzer, ding, pop, langkah
 *   kaki, ambience keramaian pelan).
 * TIDAK ada TTS eksternal saat live.
 *
 * Urutan suara per stage (berurutan, tanpa tumpang tindih):
 *   1. bacaan penonton (reader_text; dilewati bila null / tak ada suara id)
 *   2. klip petugas (subtitle = teks manifest, mulut kapten bergerak)
 *   3. klip stempel + SFX thud/fanfare/buzzer; stempel visual muncul
 *      sinkron saat klip stempel mulai (callback onStamp)
 *   4. klip tes_kekuatan bila ada, saat demo dimulai (callback onDemo)
 * Setelah urutan selesai -> callback onDone (game.js mengirim speech_done).
 * Antrean audio dibatalkan bersih saat stage_end / mute (cancelSequence).
 *
 * Fallback: klip gagal dimuat/diputar -> Web Speech membaca teks subtitle
 * dengan pitch petugas lebih rendah (~0.85), urutan tetap lanjut. Bila
 * tidak ada suara Indonesia, subtitle tampil sebagai teks dengan jeda
 * seperlunya agar urutan tidak macet.
 *
 * Preload/cache: setelah tombol MULAI (unlock), ambil /audio/manifest.json
 * lalu preload terbatas bertahap maks ~40 klip kategori penting (stempel,
 * terima_umum, tolak_*, idle) memakai fetch + decodeAudioData ke cache
 * buffer; dimuat 2 sekaligus dengan jeda antar-batch agar tidak membanjiri
 * jaringan HP. Klip lain dimuat saat dibutuhkan lalu di-cache.
 *
 * Fungsi murni (UMD ringan, bisa dites di Node tanpa browser):
 *   hashSeed, voiceParamsForSeed, isIndonesianVoiceLang, buildStageSteps,
 *   selectPreloadClips, PRELOAD_CATEGORIES, MAX_PRELOAD.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.AkademiAudio = api.engine;
    root.AkademiAudioPure = api.pure;
  }
})(typeof window !== 'undefined' ? window : null, function () {
  // ---------- Fungsi murni ----------
  function hashSeed(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.abs(Math.floor(value));
    const s = String(value || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return Math.abs(h);
  }

  /**
   * Pitch/rate bacaan penonton dari hash username/avatarSeed:
   * pitch ~0.9-1.3, rate ~0.95-1.15 (beda dari petugas 0.85/1.0).
   * Deterministik: penonton yang sama selalu dapat suara yang sama.
   */
  function voiceParamsForSeed(seedOrName) {
    const h = hashSeed(seedOrName);
    const pitch = 0.9 + ((h % 41) / 100);            // 0.90 .. 1.30
    const rate = 0.95 + ((Math.floor(h / 41) % 21) / 100); // 0.95 .. 1.15
    return { pitch: Math.round(pitch * 100) / 100, rate: Math.round(rate * 100) / 100 };
  }

  function isIndonesianVoiceLang(lang) {
    return /^id([-_]|$)/i.test(String(lang || ''));
  }

  /**
   * Urutan langkah audio satu stage sebagai data murni:
   * reader -> officer -> stamp -> tes (tes hanya bila tes_audio_id/teks ada).
   */
  function buildStageSteps(stage) {
    const d = stage || {};
    const steps = [];
    if (d.reader_text) {
      steps.push({
        kind: 'reader', text: d.reader_text,
        seed: d.avatarSeed !== undefined ? d.avatarSeed : d.nickname,
      });
    }
    steps.push({ kind: 'officer', audio_id: d.audio_id || null, text: d.subtitle || '' });
    steps.push({
      kind: 'stamp', audio_id: d.stamp_audio_id || null, text: d.stamp_text || '',
      decision: d.verdict && d.verdict.decision === 'terima' ? 'terima' : 'tolak',
    });
    if (d.tes_audio_id || d.tes_text) {
      steps.push({ kind: 'tes', audio_id: d.tes_audio_id || null, text: d.tes_text || '' });
    }
    return steps;
  }

  const PRELOAD_CATEGORIES = [
    'stempel_terima', 'stempel_tolak', 'terima_umum',
    'tolak_absurd', 'tolak_sensitif', 'tolak_error', 'idle',
  ];
  const MAX_PRELOAD = 40;

  /**
   * Pilih klip preload maks `max` dari kategori penting, round-robin antar
   * kategori agar semua kategori kebagian walau manifest besar.
   */
  function selectPreloadClips(manifest, max) {
    const limit = Math.max(0, Math.floor(max === undefined ? MAX_PRELOAD : max));
    if (!Array.isArray(manifest) || !limit) return [];
    const byCat = PRELOAD_CATEGORIES.map((cat) =>
      manifest.filter((c) => c && c.kategori === cat && c.id && c.file));
    const out = [];
    let round = 0;
    while (out.length < limit) {
      let added = false;
      for (const list of byCat) {
        if (round < list.length && out.length < limit) { out.push(list[round]); added = true; }
      }
      if (!added) break;
      round++;
    }
    return out;
  }

  const pure = {
    hashSeed, voiceParamsForSeed, isIndonesianVoiceLang,
    buildStageSteps, selectPreloadClips, PRELOAD_CATEGORIES, MAX_PRELOAD,
  };

  // ---------- Mesin audio browser (tidak jalan di Node) ----------
  const inBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (!inBrowser) return { pure, engine: null };

  let ctx = null;
  let master = null;
  let muted = false;
  let active = false;          // tombol MULAI sudah diklik (unlock)
  let officerFx = true;        // flag dari server (snapshot/stage/...)
  let idVoice = null;
  let handlers = { onSubtitle: null, onSpeaking: null };

  const manifestById = new Map();
  let manifestPromise = null;
  const bufferCache = new Map();   // audio_id -> AudioBuffer
  const bufferLoading = new Map(); // audio_id -> Promise<AudioBuffer|null>

  let sequenceToken = 0;       // naik tiap cancel: langkah lama berhenti
  let stageSequenceActive = false;
  let announcementActive = false;
  let currentSource = null;    // BufferSource yang sedang bunyi
  let lastIdleClipAt = 0;

  let ambienceNodes = null;

  function ensureCtx() {
    try {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        master = ctx.createGain();
        master.gain.value = 0.9;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    } catch (_) { return null; }
  }

  function pickVoice() {
    try {
      const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
      idVoice = voices.find((v) => isIndonesianVoiceLang(v.lang)) || null;
    } catch (_) { idVoice = null; }
    return idVoice;
  }
  if ('speechSynthesis' in window) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }
  function hasIndonesianVoice() { return !!pickVoice(); }

  function setHandlers(h) { handlers = { ...handlers, ...(h || {}) }; }
  function emitSubtitle(text) { try { if (handlers.onSubtitle) handlers.onSubtitle(text); } catch (_) {} }
  function emitSpeaking(on) { try { if (handlers.onSpeaking) handlers.onSpeaking(!!on); } catch (_) {} }
  function setOfficerFx(on) { officerFx = on !== false; }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // ---------- Manifest + cache buffer ----------
  function ensureManifest() {
    if (manifestPromise) return manifestPromise;
    manifestPromise = (async () => {
      try {
        const res = await fetch('/audio/manifest.json', { cache: 'no-cache' });
        if (!res.ok) { manifestPromise = null; return []; } // boleh coba lagi nanti
        const data = await res.json();
        const list = Array.isArray(data) ? data : [];
        for (const c of list) {
          if (c && c.id && c.file) manifestById.set(String(c.id), c);
        }
        return list;
      } catch (_) {
        manifestPromise = null; // boleh coba lagi nanti
        return []; // manifest belum ada: fallback subtitle teks
      }
    })();
    return manifestPromise;
  }

  async function loadBuffer(audioId) {
    if (!audioId) return null;
    if (bufferCache.has(audioId)) return bufferCache.get(audioId);
    if (bufferLoading.has(audioId)) return bufferLoading.get(audioId);
    const promise = (async () => {
      try {
        await ensureManifest();
        const clip = manifestById.get(String(audioId));
        if (!clip) return null;
        const ac = ensureCtx();
        if (!ac) return null;
        const res = await fetch('/audio/' + String(clip.file).replace(/^\/+/, ''));
        if (!res.ok) return null;
        const buf = await ac.decodeAudioData(await res.arrayBuffer());
        bufferCache.set(audioId, buf);
        return buf;
      } catch (_) {
        return null;
      } finally {
        bufferLoading.delete(audioId);
      }
    })();
    bufferLoading.set(audioId, promise);
    return promise;
  }

  /** Preload bertahap maks ~40 klip penting (lihat komentar kepala file). */
  async function preload() {
    const manifest = await ensureManifest();
    const clips = selectPreloadClips(manifest, MAX_PRELOAD);
    for (let i = 0; i < clips.length; i += 2) {
      if (!active) return;
      await Promise.all(clips.slice(i, i + 2).map((c) => loadBuffer(c.id)));
      await sleep(150); // jeda antar-batch: jangan banjiri jaringan HP
    }
  }

  // ---------- Rantai megafon ----------
  function megaphoneInput(ac) {
    // highpass ~400Hz + waveshaper distorsi ringan + kompresor.
    const hp = ac.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 400;
    const shaper = ac.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 128) - 1;
      curve[i] = Math.tanh(1.6 * x); // distorsi ringan, tidak pecah
    }
    shaper.curve = curve;
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 6;
    hp.connect(shaper);
    shaper.connect(comp);
    comp.connect(master);
    return hp;
  }

  function playBuffer(buf, useFx) {
    return new Promise((resolve) => {
      const ac = ensureCtx();
      if (!ac || !buf) { resolve(false); return; }
      try {
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.connect(useFx ? megaphoneInput(ac) : master);
        currentSource = src;
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          if (currentSource === src) currentSource = null;
          resolve(ok);
        };
        src.onended = () => finish(true);
        src.start();
        // Pengaman: jangan gantung urutan bila onended tidak datang.
        setTimeout(() => finish(true), (buf.duration + 1.5) * 1000);
      } catch (_) { resolve(false); }
    });
  }

  // ---------- Web Speech ----------
  function speakUtterance(text, pitch, rate) {
    return new Promise((resolve) => {
      const clean = String(text || '').trim().slice(0, 200);
      if (!clean || muted || !('speechSynthesis' in window) || !pickVoice()) {
        resolve(false);
        return;
      }
      try {
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = 'id-ID';
        u.voice = idVoice;
        u.pitch = pitch;
        u.rate = rate;
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(true); } };
        u.onend = finish;
        u.onerror = finish;
        speechSynthesis.speak(u);
        // Pengaman timeout: perkiraan durasi + longgar, maks 9 detik.
        setTimeout(finish, Math.min(9000, 1200 + clean.length * 110));
      } catch (_) { resolve(false); }
    });
  }

  /** Bacaan penonton: hanya bila ada suara Indonesia; selain itu lewati. */
  async function speakReader(text, seed) {
    if (!text || muted || !active) return;
    if (!hasIndonesianVoice()) return; // teks saja (subtitle tetap tampil)
    const { pitch, rate } = voiceParamsForSeed(seed);
    await speakUtterance(text, pitch, rate);
  }

  /** Fallback petugas: subtitle dibaca pitch rendah ~0.85. */
  async function speakOfficerFallback(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (hasIndonesianVoice()) {
      await speakUtterance(clean, 0.85, 1.0);
    } else {
      // Tanpa suara Indonesia: subtitle teks saja, jeda seperlunya.
      await sleep(Math.max(700, Math.min(2500, clean.length * 55)));
    }
  }

  /**
   * Putar satu klip petugas/stempel/gift/idle/tes.
   * Subtitle tampil + mulut kapten bergerak selama klip (atau fallback).
   */
  async function playOfficerClip(audioId, fallbackText, token) {
    const text = String(fallbackText || '').trim();
    emitSubtitle(text || null);
    emitSpeaking(true);
    try {
      let played = false;
      if (audioId && !muted) {
        const buf = await loadBuffer(audioId);
        if (token !== undefined && token !== sequenceToken) return; // dibatalkan
        if (buf) played = await playBuffer(buf, officerFx);
      }
      if (!played && (token === undefined || token === sequenceToken)) {
        await speakOfficerFallback(text);
      }
    } finally {
      emitSpeaking(false);
    }
  }

  // ---------- Urutan stage ----------
  /**
   * Putar urutan suara stage. callbacks: onStamp, onDemo, onDone.
   * onDone hanya dipanggil bila urutan selesai tanpa dibatalkan.
   */
  async function playStage(stage, callbacks) {
    const cb = callbacks || {};
    const token = ++sequenceToken;
    stageSequenceActive = true;
    if (stage && stage.officer_fx !== undefined) setOfficerFx(stage.officer_fx);
    try {
      for (const step of buildStageSteps(stage)) {
        if (token !== sequenceToken || muted || !active) return false;
        if (step.kind === 'reader') {
          emitSubtitle(step.text);
          await speakReader(step.text, step.seed);
        } else if (step.kind === 'stamp') {
          // Stempel visual + SFX sinkron saat klip stempel mulai.
          try { if (cb.onStamp) cb.onStamp(); } catch (_) {}
          thud();
          if (step.decision === 'terima') accept(); else reject();
          await playOfficerClip(step.audio_id, step.text, token);
        } else if (step.kind === 'tes') {
          try { if (cb.onDemo) cb.onDemo(); } catch (_) {}
          await playOfficerClip(step.audio_id, step.text, token);
        } else {
          await playOfficerClip(step.audio_id, step.text, token);
        }
      }
      if (token !== sequenceToken) return false;
      emitSubtitle(null);
      try { if (cb.onDone) cb.onDone(); } catch (_) {}
      return true;
    } finally {
      if (token === sequenceToken) stageSequenceActive = false;
      emitSpeaking(false);
    }
  }

  /**
   * Klip gift/idle/toast: hanya bila suara aktif dan tidak ada urutan stage
   * (ding SFX tetap bunyi dari game.js; klip tidak menumpuk stage).
   */
  async function playAnnouncement(data, opts) {
    const d = data || {};
    if (!active || muted || stageSequenceActive || announcementActive) return false;
    if (!d.audio_id && !d.subtitle) return false;
    if (opts && opts.idle) {
      const now = Date.now();
      if (now - lastIdleClipAt < 12000) return false; // jeda min ~12 detik
      lastIdleClipAt = now;
    }
    if (d.officer_fx !== undefined) setOfficerFx(d.officer_fx);
    announcementActive = true;
    const token = sequenceToken; // cancelSequence membatalkan announcement ini
    try {
      await playOfficerClip(d.audio_id || null, d.subtitle || '', token);
      emitSubtitle(null);
      return true;
    } finally {
      announcementActive = false;
      emitSpeaking(false);
    }
  }

  /** Batalkan antrean audio bersih (stage_end / mute). */
  function cancelSequence() {
    sequenceToken++;
    stageSequenceActive = false;
    announcementActive = false;
    try { if (currentSource) currentSource.stop(); } catch (_) {}
    currentSource = null;
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (_) {}
    emitSpeaking(false);
  }

  // ---------- SFX prosedural ----------
  function tone(freq, dur, type, vol, when) {
    if (muted || !active) return;
    const ac = ensureCtx();
    if (!ac) return;
    try {
      const t0 = ac.currentTime + (when || 0);
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch (_) {}
  }

  function noiseBurst(dur, filterFreq, vol, type) {
    if (muted || !active) return;
    const ac = ensureCtx();
    if (!ac) return;
    try {
      const len = Math.max(1, Math.floor(ac.sampleRate * dur));
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ac.createBufferSource();
      src.buffer = buf;
      const filter = ac.createBiquadFilter();
      filter.type = type || 'lowpass';
      filter.frequency.value = filterFreq;
      const gain = ac.createGain();
      gain.gain.value = vol;
      src.connect(filter).connect(gain).connect(master);
      src.start();
    } catch (_) {}
  }

  function thud() { // stempel jatuh
    if (muted || !active) return;
    const ac = ensureCtx();
    if (!ac) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, t0);
      osc.frequency.exponentialRampToValueAtTime(55, t0 + 0.15);
      gain.gain.setValueAtTime(0.35, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      osc.connect(gain).connect(master);
      osc.start(t0); osc.stop(t0 + 0.25);
    } catch (_) {}
    tone(1200, 0.05, 'square', 0.05, 0);
  }
  function accept() { tone(523, 0.14, 'triangle', 0.18, 0); tone(659, 0.14, 'triangle', 0.18, 0.1); tone(784, 0.25, 'triangle', 0.2, 0.2); }
  function reject() { tone(392, 0.18, 'sawtooth', 0.08, 0); tone(311, 0.3, 'sawtooth', 0.08, 0.15); }
  function giftDing(level) {
    // Ding divariasikan per tingkat gift.
    if (level === 'tes') {
      [1047, 1319, 1568, 2093].forEach((f, i) => tone(f, 0.18, 'sine', 0.15, i * 0.09));
    } else if (level === 'prioritas') {
      [1047, 1319, 1568].forEach((f, i) => tone(f, 0.16, 'sine', 0.15, i * 0.09));
    } else if (level === 'duluan') {
      tone(1047, 0.12, 'sine', 0.15, 0); tone(1319, 0.2, 'sine', 0.15, 0.09);
    } else {
      tone(988, 0.14, 'sine', 0.13, 0); tone(1175, 0.18, 'sine', 0.13, 0.09);
    }
  }
  function pop() { tone(700, 0.07, 'square', 0.08, 0); }
  function footstep() { noiseBurst(0.07, 500, 0.05, 'lowpass'); }

  // Ambience keramaian pelan: noise terfilter volume sangat rendah, ikut mute.
  function startAmbience() {
    const ac = ensureCtx();
    if (!ac || ambienceNodes) return;
    try {
      const len = ac.sampleRate * 2;
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const ch = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02; // brown-ish, lembut
        ch[i] = last * 3.5;
      }
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      const gain = ac.createGain();
      gain.gain.value = muted ? 0 : 0.012;
      src.connect(filter).connect(gain).connect(master);
      src.start();
      ambienceNodes = { src, gain };
    } catch (_) {}
  }
  function updateAmbience() {
    if (ambienceNodes && ctx) {
      try {
        ambienceNodes.gain.gain.setTargetAtTime(muted || !active ? 0 : 0.012, ctx.currentTime, 0.2);
      } catch (_) {}
    }
  }

  // ---------- Kontrol ----------
  function unlock() {
    active = true;
    ensureCtx();
    pickVoice();
    startAmbience();
    updateAmbience();
    preload().catch(() => {});
  }
  function toggleMute() {
    muted = !muted;
    if (muted) cancelSequence(); // antrean audio + speechSynthesis berhenti
    updateAmbience();
    return muted;
  }
  function isMuted() { return muted; }
  function isActive() { return active && !muted; }
  function isStageSequenceActive() { return stageSequenceActive; }

  /** Kompatibilitas lama: ucapkan sebagai petugas (fallback pitch 0.85). */
  function speak(text) {
    if (!active || muted) return;
    speakOfficerFallback(text);
  }

  const engine = {
    unlock, toggleMute, isMuted, isActive, isStageSequenceActive,
    setHandlers, setOfficerFx, hasIndonesianVoice,
    playStage, playAnnouncement, cancelSequence, preload,
    speak, thud, accept, reject, giftDing, pop, footstep,
    pure,
  };
  return { pure, engine };
});
