'use strict';
/**
 * generate-officer-clips.js — rekaman offline suara Kapten Gerbang.
 *
 * Menghasilkan 134 klip MP3 di public/audio/officer/ + public/audio/manifest.json.
 * Suara konsisten untuk SEMUA klip: avocado_v2:magnus, bahasa id, speed 105.
 * Tidak ada panggilan TTS saat live; script ini hanya dijalankan manual.
 *
 * Pakai:
 *   node tools/generate-officer-clips.js                 # semua 134 klip
 *   node tools/generate-officer-clips.js --kategori idle,stempel_terima
 *   node tools/generate-officer-clips.js --id terima_umum_01
 *   node tools/generate-officer-clips.js --force         # buat ulang semua terpilih
 *
 * Idempotent: klip yang file-nya sudah ada dan lolos verifikasi dilewati
 * (kecuali --force). Paralelisme maks 4. Kegagalan TTS yang tidak pulih
 * setelah 1 retry menghentikan pengambilan kerja baru dan dilaporkan;
 * tidak pernah menulis file audio kosong/palsu. Klip yang gagal verifikasi
 * dibuat ulang maks 2x; bila tetap gagal, id-nya dilaporkan di ringkasan.
 *
 * manifest.json hanya ditulis bila ke-134 klip lengkap dan terverifikasi,
 * supaya manifest tidak pernah berisi daftar parsial.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'public', 'audio');
const OFFICER_DIR = path.join(AUDIO_DIR, 'officer');
const MANIFEST_PATH = path.join(AUDIO_DIR, 'manifest.json');
const TTS_BIN = '/opt/hatch/bin/tts';
const VOICE = 'avocado_v2:magnus';
const LANGUAGE = 'id';
const SPEED = '105';
const MAX_PARALLEL = 4;
const TARGET_LUFS = -16;
const MAX_TRUE_PEAK = -1; // dBTP

// ---------------------------------------------------------------------------
// Definisi klip. teks = subtitle bersih (masuk manifest).
// tts  = teks yang dikirim ke TTS bila perlu beda (stempel); default = teks.
// ---------------------------------------------------------------------------
const TEKS = {
  terima_umum: [
    'Selamat datang di Akademi Superhero, kadet!',
    'Wah, kekuatanmu resmi diakui akademi!',
    'Masuk, masuk! Gerbang terbuka untukmu!',
    'Nah, ini baru calon pahlawan!',
    'Keren! Namamu tercatat di daftar kadet!',
    'Akhirnya ada yang layak juga!',
    'Silakan masuk, jangan lari di koridor!',
    'Bagus! Kapten Gerbang menyetujui kamu!',
    'Kamu lolos! Ambil seragammu di dalam!',
    'Mantap! Akademi bangga padamu!',
    'Hei, kadet baru! Senyum dong!',
    'Lolos seleksi! Jangan sombong dulu ya!',
    'Wah, aura pahlawanmu terasa sampai sini!',
    'Masuk saja, kantin ada di sebelah kiri!',
    'Hebat! Satu langkah jadi pahlawan!',
    'Kamu diterima! Jaga sikap selama latihan!',
    'Bagus sekali, gerbang kubuka lebar-lebar!',
    'Selamat! Mulai hari ini kamu kadet!',
    'Nah begitu dong, kekuatan yang masuk akal!',
    'Resmi! Kamu bagian dari akademi ini!',
  ],
  tolak_absurd: [
    'Hmm, itu kekuatan atau lelucon?',
    'Maaf, itu terlalu aneh untuk akademi!',
    'Kekuatan tanpa batas? Curang itu namanya!',
    'Waduh, itu bukan kekuatan, itu mengarang!',
    'Ditolak! Coba pikirkan yang masuk akal!',
    'Hei, gerbang ini bukan tempat bercanda!',
    'Itu mah semua orang juga bisa!',
    'Terlalu mustahil, kadet! Coba lagi!',
    'Kapten tidak percaya, pulang dulu sana!',
    'Kekuatanmu belum jelas, perjelas dulu ya!',
    'Wah, itu sih namanya asal bunyi!',
    'Tidak masuk akal, gerbang tetap tertutup!',
    'Coba lagi dengan kekuatan yang wajar!',
    'Hmm, akademi belum siap untuk itu!',
    'Ditolak halus, jangan patah semangat ya!',
  ],
  tolak_sensitif: [
    'Waduh, itu nggak boleh masuk akademi!',
    'Maaf, yang itu tidak bisa diterima!',
    'Berhenti! Itu melanggar aturan gerbang!',
    'Tidak bisa, kadet! Coba yang lain!',
    'Kapten bilang tidak untuk yang ini!',
    'Wah, jangan yang itu ya!',
    'Itu di luar aturan akademi, maaf!',
    'Gerbang tertutup untuk yang satu ini!',
  ],
  tolak_error: [
    'Petugas lagi pusing, coba lagi nanti ya!',
    'Aduh, alat penilaiku lagi ngadat!',
    'Sebentar, kapten perlu minum dulu!',
    'Sistem gerbang error, ulangi sebentar lagi!',
    'Wah, catatanku hilang, coba lagi ya!',
  ],
  idle: [
    'Ayo ketik kekuatan supermu!',
    'Gerbang menunggu, siapa pelamar berikutnya?',
    'Hei, jangan malu, tulis kekuatanmu!',
    'Kapten bosan nih, ayo melamar!',
    'Satu komentar, satu kesempatan jadi kadet!',
    'Kekuatan apa yang kamu punya? Ceritakan!',
    'Ayo, akademi membuka pendaftaran sekarang!',
    'Jangan cuma menonton, ikut melamar dong!',
    'Tulis kekuatanmu, biar kapten menilai!',
    'Siapa berani jadi pahlawan berikutnya?',
    'Gerbang terbuka, pelamar ditunggu ya!',
    'Ayo tunjukkan bakat supermu di komentar!',
    'Kapten siap menilai, mana pelamarnya?',
    'Masih kosong nih, ayo isi daftar kadet!',
    'Kekuatan kecil juga boleh, asal jujur!',
    'Jangan takut ditolak, coba dulu saja!',
    'Pahlawan berikutnya mungkin kamu, ayo melamar!',
    'Ketik sekarang, stempelku sudah siap!',
    'Akademi menunggu kadet baru, ayo cepat!',
    'Berani melamar? Kapten menunggu di gerbang!',
  ],
  gift_duluan: [
    'Wah, gift besar! Kamu langsung duluan!',
    'Terima kasih! Antrean kulewati untukmu!',
    'Gift diterima, silakan maju paling depan!',
    'Luar biasa! Kapten prioritaskan kamu sekarang!',
  ],
  gift_prioritas: [
    'Terima kasih gift-nya, kamu naik prioritas!',
    'Wah, pendukung setia! Antreanmu kumajukan!',
    'Gift masuk, namamu kutandai khusus!',
    'Makasih banyak, kamu didahulukan sedikit ya!',
  ],
  gift_tes: [
    'Gift untuk tes kekuatan? Siap, mulai!',
    'Terima kasih! Tes khusus kubuka untukmu!',
    'Wah, berani tes? Kapten siapkan arena!',
    'Gift diterima, ayo buktikan kekuatanmu!',
  ],
  gift_umum: [
    'Terima kasih gift-nya, kadet baik hati!',
    'Wah, gift lagi! Akademi senang sekali!',
    'Makasih dukungannya, gerbang makin semangat!',
    'Gift diterima dengan hormat, terima kasih!',
  ],
  tes_kekuatan: [
    'Tunjukkan kekuatanmu, kadet!',
    'Ayo, buktikan di arena sekarang!',
    'Kapten menonton, jangan grogi ya!',
    'Satu, dua, tiga, keluarkan kekuatanmu!',
    'Tes dimulai, tunjukkan yang terbaik!',
  ],
};

const EFEK = {
  api: [
    'Api kecil? Jangan bakar kantin ya!',
    'Wah, pengendali api! Jauhi perpustakaan!',
    'Api menyala, kadet diterima!',
  ],
  es: [
    'Es dingin! Kulkas akademi aman bersamamu!',
    'Wah, bisa bikin es! Masuk, kadet!',
    'Dingin sekali! Gerbang kubuka untukmu!',
  ],
  petir: [
    'Petir menyambar! Hati-hati sama antena ya!',
    'Wah, listriknya kuat! Kamu diterima!',
    'Kilat di tangan, silakan masuk kadet!',
  ],
  kecepatan: [
    'Cepat sekali! Jangan nabrak gerbang ya!',
    'Wah, larimu kayak kilat! Masuk!',
    'Kecepatan tinggi, kadet resmi diterima!',
  ],
  terbang: [
    'Bisa terbang? Parkir di atap saja!',
    'Wah, terbang! Jangan lupa turun ya!',
    'Langit terbuka, kamu diterima kadet!',
  ],
  hewan: [
    'Bisa bicara sama hewan? Keren sekali!',
    'Wah, teman burungmu ikut masuk juga!',
    'Kucingmu setuju, kamu diterima kadet!',
  ],
  penyembuh: [
    'Penyembuh datang! Ruang perawatan senang sekali!',
    'Wah, bisa menyembuhkan! Masuk, kadet!',
    'Tangan penyembuh, akademi butuh kamu!',
  ],
  telekinesis: [
    'Benda melayang! Awas gerbangku roboh ya!',
    'Wah, pikiranmu kuat! Kamu diterima!',
    'Melayang semua! Silakan masuk, kadet!',
  ],
  tak_terlihat: [
    'Hei, kamu di mana? Oh, diterima!',
    'Tak terlihat tapi tercatat, masuk kadet!',
    'Wah, hilang! Tapi namamu ada!',
  ],
  kekuatan_fisik: [
    'Kuat sekali! Tolong angkat gerbang ini!',
    'Otot baja, kadet resmi diterima!',
    'Wah, tenagamu besar! Masuk, jangan merusak!',
  ],
  angin: [
    'Angin bertiup, kadet baru datang!',
    'Wah, pengendali angin! Topiku hampir terbang!',
    'Sejuk sekali, silakan masuk kadet!',
  ],
  cahaya: [
    'Cahaya terang! Mataku silau, masuk saja!',
    'Wah, bersinar! Kamu diterima, kadet!',
    'Terang benderang, gerbang terbuka untukmu!',
  ],
  umum: [
    'Kekuatan unik! Akademi penasaran, masuk kadet!',
    'Wah, belum pernah kulihat! Diterima!',
    'Misterius sekali, silakan masuk dan buktikan!',
  ],
};

// Stempel: teks manifest bersih; teks TTS divariasikan untuk penekanan.
const STEMPEL = {
  stempel_terima: [
    { teks: 'DITERIMA!', tts: 'DITERIMA!' },
    { teks: 'DITERIMA!', tts: 'Di-te-ri-ma!' },
    { teks: 'DITERIMA!', tts: 'DITERIMA!!' },
  ],
  stempel_tolak: [
    { teks: 'DITOLAK!', tts: 'DITOLAK!' },
    { teks: 'DITOLAK!', tts: 'Di-to-lak!' },
    { teks: 'DITOLAK!', tts: 'DITOLAK!!' },
  ],
};

const JUMLAH_WAJIB = {
  terima_umum: 20, terima_efek: 39, tolak_absurd: 15, tolak_sensitif: 8,
  tolak_error: 5, stempel_terima: 3, stempel_tolak: 3, idle: 20,
  gift_duluan: 4, gift_prioritas: 4, gift_tes: 4, gift_umum: 4,
  tes_kekuatan: 5,
};

function pad(n) { return String(n).padStart(2, '0'); }

function buildClips() {
  const clips = [];
  const add = (kategori, effect, items) => {
    items.forEach((item, i) => {
      const teks = typeof item === 'string' ? item : item.teks;
      const tts = typeof item === 'string' ? item : (item.tts || item.teks);
      const id = effect
        ? `${kategori}_${effect}_${pad(i + 1)}`
        : `${kategori}_${pad(i + 1)}`;
      clips.push({ id, kategori, effect: effect || null, teks, tts, file: `officer/${id}.mp3` });
    });
  };
  add('terima_umum', null, TEKS.terima_umum);
  for (const [effect, items] of Object.entries(EFEK)) add('terima_efek', effect, items);
  add('tolak_absurd', null, TEKS.tolak_absurd);
  add('tolak_sensitif', null, TEKS.tolak_sensitif);
  add('tolak_error', null, TEKS.tolak_error);
  add('stempel_terima', null, STEMPEL.stempel_terima);
  add('stempel_tolak', null, STEMPEL.stempel_tolak);
  add('idle', null, TEKS.idle);
  add('gift_duluan', null, TEKS.gift_duluan);
  add('gift_prioritas', null, TEKS.gift_prioritas);
  add('gift_tes', null, TEKS.gift_tes);
  add('gift_umum', null, TEKS.gift_umum);
  add('tes_kekuatan', null, TEKS.tes_kekuatan);
  return clips;
}

function validateDefinitions(clips) {
  const errors = [];
  if (clips.length !== 134) errors.push(`total klip ${clips.length}, wajib 134`);
  const seen = new Set();
  const perKategori = {};
  for (const c of clips) {
    if (seen.has(c.id)) errors.push(`id duplikat: ${c.id}`);
    seen.add(c.id);
    perKategori[c.kategori] = (perKategori[c.kategori] || 0) + 1;
    if (!c.teks || !c.tts) errors.push(`teks kosong: ${c.id}`);
  }
  for (const [kat, wajib] of Object.entries(JUMLAH_WAJIB)) {
    if (perKategori[kat] !== wajib) errors.push(`kategori ${kat}: ${perKategori[kat] || 0}, wajib ${wajib}`);
  }
  // Cek kata terlarang memakai filter server yang sama (hanya membaca).
  try {
    const { checkBanned } = require(path.join(ROOT, 'server', 'filter.js'));
    for (const c of clips) {
      const hit = checkBanned(c.teks);
      if (hit.hit) errors.push(`${c.id} mengandung kata terlarang "${hit.matched}": ${c.teks}`);
    }
  } catch (e) {
    console.error(`[peringatan] tidak bisa memuat server/filter.js untuk cek kata terlarang: ${e.message}`);
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Util proses
// ---------------------------------------------------------------------------
function run(cmd, args, { stdin = null, timeoutMs = 180000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + String(err) }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    if (stdin !== null) child.stdin.write(stdin);
    child.stdin.end();
  });
}

async function probeDuration(file) {
  const r = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', file]);
  const d = parseFloat(r.stdout.trim());
  return Number.isFinite(d) ? d : null;
}

async function volumeStats(file) {
  const r = await run('ffmpeg', ['-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
  const mean = /mean_volume:\s*(-?[\d.]+) dB/.exec(r.stderr);
  const max = /max_volume:\s*(-?[\d.]+) dB/.exec(r.stderr);
  return {
    meanDb: mean ? parseFloat(mean[1]) : null,
    maxDb: max ? parseFloat(max[1]) : null,
  };
}

/** Verifikasi satu file klip. Mengembalikan {ok, durasi, meanDb, maxDb, alasan}. */
async function verifyClip(clip, file) {
  const hasil = { ok: false, durasi: null, meanDb: null, maxDb: null, alasan: '' };
  if (!fs.existsSync(file) || fs.statSync(file).size < 1000) {
    hasil.alasan = 'file tidak ada / terlalu kecil';
    return hasil;
  }
  hasil.durasi = await probeDuration(file);
  if (hasil.durasi === null) { hasil.alasan = 'ffprobe gagal membaca durasi'; return hasil; }
  const minDurasi = clip.kategori.startsWith('stempel_') ? 0.3 : 0.5;
  if (!(hasil.durasi > minDurasi)) { hasil.alasan = `durasi ${hasil.durasi}s <= ${minDurasi}s`; return hasil; }
  if (hasil.durasi > 5.5) { hasil.alasan = `durasi ${hasil.durasi}s > 5.5s`; return hasil; }
  const vol = await volumeStats(file);
  hasil.meanDb = vol.meanDb;
  hasil.maxDb = vol.maxDb;
  if (vol.meanDb === null || vol.meanDb <= -40) {
    hasil.alasan = `mean_volume ${vol.meanDb} dB (hening?)`;
    return hasil;
  }
  hasil.ok = true;
  return hasil;
}

// Pangkas hening awal & akhir (areverse untuk ujung belakang).
const TRIM = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,'
  + 'areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse';

/** Ukur loudness dengan loudnorm print_format=json (prefix = filter sebelum ukur). */
async function measureLoudness(file, prefix = '') {
  const r = await run('ffmpeg', ['-i', file, '-af',
    `${prefix}loudnorm=I=${TARGET_LUFS}:TP=${MAX_TRUE_PEAK}:LRA=11:print_format=json`,
    '-f', 'null', '-']);
  const m = /\{[\s\S]*?"input_i"[\s\S]*?\}/.exec(r.stderr);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    return { inputI: parseFloat(j.input_i), inputTp: parseFloat(j.input_tp) };
  } catch { return null; }
}

class TtsError extends Error {}

/** Satu percobaan penuh: TTS -> trim -> normalisasi -> encode -> verifikasi.
 *  Menulis ke tmpOut; pemanggil yang memindahkan ke tujuan bila ok. */
async function generateOnce(clip, tmpDir, tmpOut) {
  const raw = path.join(tmpDir, `${clip.id}.raw.mp3`);
  const tts = await run(TTS_BIN, ['speak', '--voice', VOICE, '--language', LANGUAGE,
    '--speed', SPEED, '--output', raw, '--text-stdin'], { stdin: clip.tts });
  if (tts.code !== 0 || !fs.existsSync(raw) || fs.statSync(raw).size < 1000) {
    throw new TtsError(`TTS gagal untuk ${clip.id} (exit ${tts.code}): ${(tts.stderr || tts.stdout).trim().slice(0, 500)}`);
  }
  // Normalisasi ke -16 LUFS. Suara TTS ini peaky (crest ~17-20 dB), jadi
  // gain murni yang dibatasi true peak -1 dBTP hanya sampai sekitar -18 LUFS.
  // Karena itu gain terukur dari loudnorm ditambah limiter puncak 0,78
  // (-2,2 dB; overshoot antar-sampel MP3 bisa menambah sampai ~1 dB),
  // lalu hasil encode diukur ulang dan gain dikoreksi sampai loudness
  // akhir dalam 0,6 LU dari target DAN true peak <= -1,05 dBTP.
  const loud = await measureLoudness(raw, `${TRIM},`);
  let gainDb = 0;
  if (loud && Number.isFinite(loud.inputI) && Number.isFinite(loud.inputTp)) {
    gainDb = TARGET_LUFS - loud.inputI;
    const kelebihanPeak = (loud.inputTp + gainDb) - (MAX_TRUE_PEAK - 0.5);
    if (kelebihanPeak > 0) gainDb += Math.min(2.2, 0.55 * kelebihanPeak);
  }
  let tpSudahDikoreksi = false;
  for (let koreksi = 0; koreksi < 5; koreksi += 1) {
    const enc = await run('ffmpeg', ['-y', '-i', raw, '-af',
      `${TRIM},volume=${gainDb.toFixed(2)}dB,alimiter=limit=0.78:level=false`,
      '-ac', '1', '-ar', '24000', '-codec:a', 'libmp3lame', '-b:a', '64k', tmpOut]);
    if (enc.code !== 0) {
      return { ok: false, alasan: `ffmpeg encode gagal: ${enc.stderr.trim().slice(-300)}` };
    }
    const hasil = await measureLoudness(tmpOut);
    if (!hasil || !Number.isFinite(hasil.inputI)) break;
    if (Number.isFinite(hasil.inputTp) && hasil.inputTp > MAX_TRUE_PEAK - 0.05) {
      // True peak lewat batas: turunkan gain secukupnya, lalu terima
      // loudness apa adanya (jangan naikkan lagi, nanti berosilasi).
      gainDb -= (hasil.inputTp - (MAX_TRUE_PEAK - 0.15));
      tpSudahDikoreksi = true;
      continue;
    }
    const selisih = TARGET_LUFS - hasil.inputI;
    if (Math.abs(selisih) <= 0.6) break;
    if (tpSudahDikoreksi && Math.abs(selisih) <= 1.1) break;
    gainDb += selisih * 0.9;
  }
  return verifyClip(clip, tmpOut);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2);
  const argVal = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
  };
  const force = argv.includes('--force');
  const kategoriFilter = argVal('--kategori') ? argVal('--kategori').split(',').map((s) => s.trim()) : null;
  const idFilter = argVal('--id') ? argVal('--id').split(',').map((s) => s.trim()) : null;

  const clips = buildClips();
  const defErrors = validateDefinitions(clips);
  if (defErrors.length) {
    console.error('Definisi klip tidak valid:\n- ' + defErrors.join('\n- '));
    process.exit(1);
  }

  const selected = clips.filter((c) =>
    (!kategoriFilter || kategoriFilter.includes(c.kategori))
    && (!idFilter || idFilter.includes(c.id)));
  if (!selected.length) { console.error('Tidak ada klip terpilih.'); process.exit(1); }

  fs.mkdirSync(OFFICER_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'officer-clips-'));

  const stats = {
    terpilih: selected.length, dibuat: 0, dilewati: 0, percobaanUlang: 0,
    gagal: [], fatalTts: null,
  };
  const durasi = new Map(); // id -> durasi terverifikasi
  let fatal = null;
  let cursor = 0;

  async function processClip(clip) {
    const dest = path.join(AUDIO_DIR, clip.file);
    if (!force && fs.existsSync(dest)) {
      const v = await verifyClip(clip, dest);
      if (v.ok) { stats.dilewati += 1; durasi.set(clip.id, v.durasi); console.log(`[skip] ${clip.id} (${v.durasi.toFixed(2)}s)`); return; }
      console.log(`[ulang] ${clip.id} file lama tidak lolos: ${v.alasan}`);
    }
    // Maks 3 percobaan total (1 awal + 2 ulang) untuk kegagalan verifikasi.
    // Kegagalan TTS: 1 retry, lalu fatal (berhenti mengambil kerja baru).
    let ttsGagal = 0;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (attempt > 1) stats.percobaanUlang += 1;
      const tmpOut = path.join(tmpDir, `${clip.id}.out.mp3`);
      try {
        const v = await generateOnce(clip, tmpDir, tmpOut);
        if (v.ok) {
          fs.copyFileSync(tmpOut, dest); // copy, bukan rename: tmp bisa beda device (EXDEV)
          fs.unlinkSync(tmpOut);
          stats.dibuat += 1;
          durasi.set(clip.id, v.durasi);
          console.log(`[ok] ${clip.id} (${v.durasi.toFixed(2)}s, mean ${v.meanDb} dB, percobaan ${attempt})`);
          return;
        }
        console.log(`[gagal-verifikasi] ${clip.id} percobaan ${attempt}: ${v.alasan}`);
        try { fs.unlinkSync(tmpOut); } catch { /* abaikan */ }
        if (attempt === 3) stats.gagal.push({ id: clip.id, alasan: v.alasan });
      } catch (e) {
        if (e instanceof TtsError) {
          ttsGagal += 1;
          console.error(`[gagal-tts] ${e.message} (kegagalan TTS ke-${ttsGagal})`);
          if (ttsGagal >= 2) { // 1 retry sudah dipakai dan tetap gagal
            if (!fatal) { fatal = e.message; stats.fatalTts = e.message; }
            stats.gagal.push({ id: clip.id, alasan: 'TTS gagal setelah 1 retry' });
            return;
          }
          attempt -= 1; // retry TTS tidak memakan jatah ulang verifikasi
          stats.percobaanUlang += 1;
        } else {
          stats.gagal.push({ id: clip.id, alasan: String(e && e.message || e) });
          return;
        }
      }
    }
  }

  async function worker() {
    while (!fatal && cursor < selected.length) {
      const clip = selected[cursor];
      cursor += 1;
      await processClip(clip);
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, selected.length) }, worker));
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // Manifest: hanya bila ke-134 lengkap & terverifikasi (cek ulang yang belum
  // tercatat durasinya, mis. klip di luar pilihan run ini).
  const manifest = [];
  const belumLengkap = [];
  for (const clip of clips) {
    let d = durasi.get(clip.id);
    if (d === undefined) {
      const v = await verifyClip(clip, path.join(AUDIO_DIR, clip.file));
      if (v.ok) d = v.durasi;
    }
    if (d === undefined) { belumLengkap.push(clip.id); continue; }
    manifest.push({
      id: clip.id,
      kategori: clip.kategori,
      effect: clip.effect,
      teks: clip.teks,
      durasi_detik: Math.round(d * 100) / 100,
      file: clip.file,
    });
  }
  if (!belumLengkap.length) {
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`[manifest] ${MANIFEST_PATH} ditulis (${manifest.length} entri)`);
  } else {
    console.log(`[manifest] belum ditulis, ${belumLengkap.length} klip belum lengkap: ${belumLengkap.slice(0, 10).join(', ')}${belumLengkap.length > 10 ? ', ...' : ''}`);
  }

  const perKategori = {};
  for (const c of clips) perKategori[c.kategori] = (perKategori[c.kategori] || 0) + 1;
  const durasiSemua = manifest.map((m) => m.durasi_detik);
  let totalBytes = 0;
  for (const c of clips) {
    const p = path.join(AUDIO_DIR, c.file);
    if (fs.existsSync(p)) totalBytes += fs.statSync(p).size;
  }
  if (fs.existsSync(MANIFEST_PATH)) totalBytes += fs.statSync(MANIFEST_PATH).size;

  console.log(JSON.stringify({
    ringkasan: stats,
    per_kategori: perKategori,
    manifest_entri: manifest.length,
    belum_lengkap: belumLengkap,
    total_bytes_audio: totalBytes,
    durasi_min: durasiSemua.length ? Math.min(...durasiSemua) : null,
    durasi_max: durasiSemua.length ? Math.max(...durasiSemua) : null,
  }, null, 2));

  if (fatal) { console.error(`BERHENTI: kegagalan TTS tidak pulih. ${fatal}`); process.exit(2); }
  if (stats.gagal.length) process.exit(3);
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
module.exports = { buildClips, validateDefinitions };
