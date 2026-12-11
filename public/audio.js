'use strict';
/* audio.js — TTS (Web Speech API, id-ID) + efek suara WebAudio (osilator).
   Tanpa file audio eksternal. Tidak pernah throw bila API tidak tersedia. */
(function () {
  let ctx = null;
  let muted = false;
  let idVoice = null;

  function ensureCtx() {
    try {
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    } catch (_) { return null; }
  }

  function pickVoice() {
    try {
      const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
      idVoice = voices.find((v) => /^id([-_]|$)/i.test(v.lang)) || null;
    } catch (_) { idVoice = null; }
  }
  if ('speechSynthesis' in window) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }

  /** Ucapkan teks sebagai Kapten Gerbang (pitch agak rendah, rate 1.0). */
  function speak(text) {
    try {
      if (muted || !('speechSynthesis' in window)) return;
      const clean = String(text || '').slice(0, 200);
      if (!clean) return;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'id-ID';
      u.pitch = 0.85;
      u.rate = 1.0;
      if (idVoice) u.voice = idVoice;
      speechSynthesis.speak(u);
    } catch (_) { /* TTS tidak tersedia: subtitle saja */ }
  }

  function tone(freq, dur, type, vol, when) {
    if (muted) return;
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
      osc.connect(gain).connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch (_) {}
  }

  function thud() { // stempel jatuh
    if (muted) return;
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
      osc.connect(gain).connect(ac.destination);
      osc.start(t0); osc.stop(t0 + 0.25);
    } catch (_) {}
    tone(1200, 0.05, 'square', 0.05, 0);
  }
  function accept() { tone(523, 0.14, 'triangle', 0.18, 0); tone(659, 0.14, 'triangle', 0.18, 0.1); tone(784, 0.25, 'triangle', 0.2, 0.2); }
  function reject() { tone(392, 0.18, 'sawtooth', 0.08, 0); tone(311, 0.3, 'sawtooth', 0.08, 0.15); }
  function giftDing() { tone(1047, 0.12, 'sine', 0.15, 0); tone(1319, 0.2, 'sine', 0.15, 0.09); }
  function pop() { tone(700, 0.07, 'square', 0.08, 0); }

  function toggleMute() {
    muted = !muted;
    try { if (muted && 'speechSynthesis' in window) speechSynthesis.cancel(); } catch (_) {}
    return muted;
  }
  function isMuted() { return muted; }
  function unlock() { ensureCtx(); }

  window.AkademiAudio = { speak, thud, accept, reject, giftDing, pop, toggleMute, isMuted, unlock };
})();
