'use strict';
/**
 * queue.js — antrean pelamar + logika gift + loop pemrosesan panggung.
 *
 * Aturan pendaftaran (dari komentar):
 * - Abaikan komentar < 3 atau > 60 karakter, berisi URL, atau mention @.
 * - Satu pelamar aktif per akun; cooldown 60 detik setelah selesai dinilai.
 * - Antrean maksimal 30. Penuh -> abaikan (jangan error).
 * - Duplikat teks persis dari akun berbeda dalam 20 detik terakhir: abaikan.
 *
 * Efek gift (nilai koin = diamondCount x repeatCount):
 * - DULUAN 1-9: naik 2 posisi. PRIORITAS 10-99: ke terdepan + lencana.
 * - TES 100+: seperti prioritas + demo panjang. Tanpa pelamar -> toast.
 *
 * Loop: ambil terdepan -> judge -> kirim "stage" -> tunggu -> "stage_end"
 * -> lanjut. Saat satu pelamar di panggung, pelamar berikut langsung
 * dinilai di latar belakang (pre-fetch) agar tidak ada jeda.
 *
 * SUARA: petugas = klip MP3 rekaman (clips.js dari manifest); komentar
 * penonton dibacakan Web Speech di HP klien (reader_text). Payload stage
 * membawa audio_id/subtitle (klip petugas), stamp_audio_id/stamp_text,
 * tes_audio_id/tes_text (khusus priority 'tes'), reader_text, officer_fx.
 * Verdict di payload TANPA reason dan tanpa penanda error internal.
 *
 * speech_done: stage menunggu max(STAGE_MS, speech_done) dengan batas
 * keras config.stageHardCapMs (20 detik) — TAPI hanya menunggu speech_done
 * bila klien menyatakan suara aktif lewat setAudioReady(true) (pesan WS
 * "audio_ready"). Bila suara tidak aktif, stage berakhir di STAGE_MS
 * seperti biasa. Admin skip memotong kapan pun.
 */
const config = require('./config');
const { displayName, normalize } = require('./filter');
const { judgePower } = require('./judge');
const { loadManifest, createClipPicker, cleanReaderText, fallbackSubtitle } = require('./clips');

let nextId = 1;

function sanitizeText(text, maxLen = 60) {
  return String(text || '')
    .replace(/[\u0000-\u001F\u007F]/g, '') // hapus karakter kontrol
    .trim()
    .slice(0, maxLen);
}

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const IDLE_LINES = [
  'Ayo ketik kekuatan supermu di komentar!',
  'Belum ada pelamar nih, sepi amat!',
  'Gerbang akademi buka! Siapa berani daftar?',
  'Ketik kekuatanmu, Kapten tunggu di sini!',
  'Akademi butuh murid baru! Ayo daftar!',
];

function createQueue({ emit, state, clipPicker }) {
  // Manifest klip dimuat sekali saat start; kosong/rusak -> picker null-safe
  // (audio_id null, subtitle fallback generik). clipPicker bisa diinjeksi tes.
  const picker = clipPicker || createClipPicker(loadManifest());
  const applicants = [];            // urutan antrean (status menunggu/dinilai/panggung)
  const cooldowns = new Map();      // userId -> timestamp boleh melamar lagi
  const recentTexts = [];           // [{ norm, at }] untuk anti-duplikat
  let current = null;               // pelamar yang sedang di panggung
  let skipRequested = false;
  let processing = false;
  // Idle pertama ~2 detik setelah start (bukan langsung, agar klien yang
  // baru connect sempat menerimanya), berikutnya berkala ~14 detik.
  let lastIdleAt = Date.now() - 12000;
  let audioReady = false;     // klien menyatakan suara aktif (audio_ready)
  let speechDoneForId = null; // id stage yang urutan suaranya sudah selesai

  function queueSnapshot() {
    return {
      count: applicants.filter((a) => a.status === 'menunggu').length,
      next: applicants
        .filter((a) => a.status === 'menunggu')
        .slice(0, 5)
        .map((a) => ({ nickname: a.displayNickname, priority: a.priority })),
    };
  }

  /** Pilih klip -> { audio_id, subtitle } (null + fallback bila tak ada). */
  function clipFields(kategori, effect) {
    let clip = null;
    try { clip = picker.pickClip(kategori, effect); } catch (_) { clip = null; }
    return {
      audio_id: clip ? clip.id : null,
      subtitle: clip ? clip.teks : fallbackSubtitle(kategori),
    };
  }

  function emitGiftFx(type, nickname) {
    const kategori = {
      duluan: 'gift_duluan', prioritas: 'gift_prioritas',
      tes: 'gift_tes', terimakasih: 'gift_umum',
    }[type] || 'gift_umum';
    emit('gift_fx', {
      type, nickname, ...clipFields(kategori), officer_fx: config.officerFx,
    });
  }

  function findActive(userId) {
    return applicants.find((a) => a.userId === userId);
  }

  /** Daftarkan pelamar dari komentar. Mengembalikan { ok, reason?, applicant? }. */
  function addApplicant(user, rawPower) {
    try {
      // Cek panjang pada teks ASLI (sebelum dipotong) — kalau tidak,
      // komentar 61 karakter akan terpotong jadi 60 lalu lolos.
      const rawLen = String(rawPower || '').trim().length;
      if (rawLen < config.commentMinLen) return { ok: false, reason: 'terlalu_pendek' };
      if (rawLen > config.commentMaxLen) return { ok: false, reason: 'terlalu_panjang' };
      const power = sanitizeText(rawPower, config.commentMaxLen);
      if (/https?:\/\/|www\./i.test(power)) return { ok: false, reason: 'url' };
      if (/@\w/.test(power)) return { ok: false, reason: 'mention' };

      const userId = String(user?.userId || user?.uniqueId || 'anon');
      const now = Date.now();

      if (findActive(userId)) return { ok: false, reason: 'sudah_antre' };
      const cd = cooldowns.get(userId);
      if (cd && now < cd) return { ok: false, reason: 'cooldown' };

      // Anti-duplikat: teks persis (ternormalisasi) dari akun berbeda < 20 detik.
      const norm = normalize(power).compact;
      for (let i = recentTexts.length - 1; i >= 0; i--) {
        if (now - recentTexts[i].at > config.duplicateWindowMs) {
          recentTexts.splice(0, i + 1);
          break;
        }
        if (recentTexts[i].norm === norm && recentTexts[i].userId !== userId) {
          return { ok: false, reason: 'duplikat' };
        }
      }
      recentTexts.push({ norm, userId, at: now });
      if (recentTexts.length > 100) recentTexts.splice(0, recentTexts.length - 100);

      const waiting = applicants.filter((a) => a.status === 'menunggu').length;
      if (waiting >= config.queueMax) return { ok: false, reason: 'antrean_penuh' };

      const nickname = String(user?.nickname || user?.uniqueId || 'Pelamar');
      const applicant = {
        id: nextId++,
        userId,
        nickname: sanitizeText(nickname, 30),
        displayNickname: displayName(nickname),
        power,
        avatarSeed: hashSeed(userId),
        avatarUrl: config.showProfilePhoto ? (user?.profilePictureUrl || null) : null,
        createdAt: now,
        priority: 'normal',
        status: 'menunggu',
        verdict: null,
      };
      applicants.push(applicant);
      emit('queue', queueSnapshot());
      return { ok: true, applicant };
    } catch (err) {
      console.warn(`[queue] addApplicant gagal: ${err.message}`);
      return { ok: false, reason: 'error' };
    }
  }

  /** Terapkan efek gift ke antrean. coins = diamondCount x repeatCount. */
  function applyGift(user, coins) {
    try {
      const value = Math.max(0, Math.floor(Number(coins) || 0));
      const userId = String(user?.userId || user?.uniqueId || 'anon');
      const nickname = displayName(user?.nickname || user?.uniqueId || 'Pelamar');

      // Gift untuk pelamar yang sedang di panggung: confetti + terima kasih saja.
      if (current && current.userId === userId) {
        emitGiftFx('terimakasih', current.displayNickname);
        return { ok: true, effect: 'terimakasih' };
      }

      const idx = applicants.findIndex(
        (a) => a.userId === userId && a.status === 'menunggu'
      );
      if (idx === -1) {
        emit('toast', {
          text: `Terima kasih ${nickname}! Ketik kekuatan supermu di komentar`,
          ...clipFields('gift_umum'),
          officer_fx: config.officerFx,
        });
        return { ok: true, effect: 'tanpa_pelamar' };
      }

      const applicant = applicants[idx];
      if (value >= config.giftTesMin) {
        applicant.priority = 'tes';
        applicants.splice(idx, 1);
        applicants.unshift(applicant);
        emitGiftFx('tes', applicant.displayNickname);
        emit('queue', queueSnapshot());
        return { ok: true, effect: 'tes' };
      }
      if (value >= config.giftPrioritasMin) {
        applicant.priority = 'prioritas';
        applicants.splice(idx, 1);
        applicants.unshift(applicant);
        emitGiftFx('prioritas', applicant.displayNickname);
        emit('queue', queueSnapshot());
        return { ok: true, effect: 'prioritas' };
      }
      if (value >= config.giftDuluanMin) {
        const newIdx = Math.max(0, idx - config.giftDuluanSteps);
        applicants.splice(idx, 1);
        applicants.splice(newIdx, 0, applicant);
        emitGiftFx('duluan', applicant.displayNickname);
        emit('queue', queueSnapshot());
        return { ok: true, effect: 'duluan' };
      }
      return { ok: true, effect: 'terlalu_kecil' };
    } catch (err) {
      console.warn(`[queue] applyGift gagal: ${err.message}`);
      return { ok: false, reason: 'error' };
    }
  }

  /** Nilai satu pelamar (dipakai loop utama & pre-fetch). */
  async function judgeApplicant(applicant) {
    try {
      const verdict = await judgePower(applicant.power);
      applicant.verdict = verdict;
      return verdict;
    } catch (err) {
      console.warn(`[queue] judge gagal: ${err.message}`);
      // Penanda INTERNAL error:true -> klip tolak_error; tidak ke klien.
      const verdict = {
        decision: 'tolak', sensitif: false, effect: 'umum', title: '', error: true,
      };
      applicant.verdict = verdict;
      return verdict;
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Loop pemrosesan utama — berjalan terus selama server hidup. */
  async function processLoop() {
    if (processing) return;
    processing = true;
    while (true) {
      try {
        const next = applicants.find((a) => a.status === 'menunggu');
        if (!next) {
          // Antrean kosong -> kirim idle berkala ~14 detik.
          const now = Date.now();
          if (now - lastIdleAt > 14000) {
            lastIdleAt = now;
            const f = clipFields('idle');
            const line = f.audio_id
              ? f.subtitle
              : IDLE_LINES[Math.floor(Math.random() * IDLE_LINES.length)];
            emit('idle', {
              line, audio_id: f.audio_id, subtitle: line, officer_fx: config.officerFx,
            });
          }
          await sleep(1000);
          continue;
        }

        current = next;
        current.status = 'dinilai';
        emit('queue', queueSnapshot());

        // Pakai hasil pre-fetch bila ada, kalau tidak nilai sekarang.
        const verdict = current.verdict || (await judgeApplicant(current));
        current.status = 'panggung';

        // PRE-FETCH: nilai pelamar berikut di latar belakang selagi panggung jalan.
        const following = applicants.find((a) => a.status === 'menunggu');
        if (following && !following.verdict) {
          judgeApplicant(following).catch(() => {});
        }

        const powerDisplay = verdict.sensitif
          ? '(kekuatan disembunyikan)'
          : sanitizeText(current.power, 60);

        // Pemilihan klip petugas:
        // terima -> terima_efek[effect] || terima_umum;
        // tolak+sensitif -> tolak_sensitif; tolak+error -> tolak_error;
        // tolak lain -> tolak_absurd.
        const mainKategori = verdict.decision === 'terima'
          ? 'terima'
          : verdict.sensitif ? 'tolak_sensitif'
          : verdict.error ? 'tolak_error' : 'tolak_absurd';
        const mainClip = clipFields(mainKategori, verdict.effect);
        const stampClip = clipFields(
          verdict.decision === 'terima' ? 'stempel_terima' : 'stempel_tolak');
        // Klip tes hanya untuk priority 'tes'; klien memutarnya saat demo
        // dimulai, setelah klip stempel.
        const tesClip = current.priority === 'tes'
          ? clipFields('tes_kekuatan')
          : { audio_id: null, subtitle: null };
        // Bacaan penonton: TIDAK untuk teks sensitif. Nickname memakai
        // displayNickname (sudah "Pelamar Anonim" bila kena filter).
        const readerText = verdict.sensitif
          ? null
          : `${current.displayNickname} mengajukan: ${cleanReaderText(current.power) || 'kekuatan super'}`;

        speechDoneForId = null;
        emit('stage', {
          id: current.id,
          nickname: current.displayNickname,
          avatarSeed: current.avatarSeed,
          avatarUrl: current.avatarUrl,
          power_display: powerDisplay,
          priority: current.priority,
          verdict: {
            decision: verdict.decision,
            effect: verdict.effect,
            title: verdict.title,
            sensitif: verdict.sensitif,
          },
          audio_id: mainClip.audio_id,
          subtitle: mainClip.subtitle,
          reader_text: readerText,
          stamp_audio_id: stampClip.audio_id,
          stamp_text: stampClip.subtitle,
          tes_audio_id: tesClip.audio_id,
          tes_text: tesClip.subtitle,
          officer_fx: config.officerFx,
          stageMs: config.stageMs,
        });
        emit('queue', queueSnapshot());

        // Tunggu max(STAGE_MS, speech_done) — speech_done hanya ditunggu
        // bila klien menyatakan suara aktif (audioReady); batas keras
        // stageHardCapMs untuk perpanjangan karena suara. Admin skip
        // memotong kapan pun. Bila suara tidak aktif: berakhir di STAGE_MS.
        const started = Date.now();
        const stageId = current.id;
        while (true) {
          if (skipRequested) { skipRequested = false; break; }
          const elapsed = Date.now() - started;
          const speechPending = audioReady && speechDoneForId !== stageId;
          const limit = speechPending
            ? Math.max(config.stageMs, config.stageHardCapMs)
            : config.stageMs;
          if (elapsed >= limit) break;
          await sleep(50);
        }

        // Selesai: perbarui statistik, kirim stage_end, keluarkan dari antrean.
        state.recordVerdict(verdict, current.displayNickname);
        emit('stage_end', { id: current.id });
        emit('stats', {
          ...state.snapshot(),
          antrean: applicants.filter((a) => a.status === 'menunggu').length,
        });
        cooldowns.set(current.userId, Date.now() + config.cooldownMs);
        const i = applicants.indexOf(current);
        if (i !== -1) applicants.splice(i, 1);
        current = null;
        emit('queue', queueSnapshot());
      } catch (err) {
        console.warn(`[queue] loop error (tetap jalan): ${err.message}`);
        current = null;
        await sleep(1000);
      }
    }
  }

  function skipCurrent() {
    if (current) { skipRequested = true; return true; }
    return false;
  }

  function resetAll() {
    if (current) skipRequested = true;
    applicants.length = 0;
    cooldowns.clear();
    recentTexts.length = 0;
    current = null;
    skipRequested = false;
    state.reset();
    emit('queue', queueSnapshot());
    emit('stats', { ...state.snapshot(), antrean: 0 });
  }

  /** Klien menyatakan suara aktif/tidak (pesan WS "audio_ready"). */
  function setAudioReady(ready) {
    audioReady = ready === true;
    return audioReady;
  }

  /** Klien selesai memutar urutan suara stage id (pesan WS "speech_done"). */
  function notifySpeechDone(id) {
    if (current && Number(id) === current.id) {
      speechDoneForId = current.id;
      return true;
    }
    return false;
  }

  function stats() {
    return {
      menunggu: applicants.filter((a) => a.status === 'menunggu').length,
      total: applicants.length,
      current: current ? current.id : null,
    };
  }

  return {
    applicants,
    addApplicant,
    applyGift,
    judgeApplicant,
    processLoop,
    skipCurrent,
    setAudioReady,
    notifySpeechDone,
    resetAll,
    queueSnapshot,
    stats,
    get current() { return current; },
  };
}

module.exports = { createQueue, sanitizeText, hashSeed, IDLE_LINES, cleanReaderText };
