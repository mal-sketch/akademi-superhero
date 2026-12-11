'use strict';
/**
 * test/test.js — uji otomatis Akademi Superhero.
 * Jalankan:  npm test
 * Menguji: filter, judge fallback, queue (aturan + gift), lalu integrasi
 * server nyata via WebSocket (15 pelamar spam, 10 terima / 10 tolak,
 * gift 3 tingkat, teks sensitif tidak pernah bocor ke klien, server
 * tetap hidup tanpa LLM & tanpa live TikTok, WS putus-sambung).
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const WebSocket = require('ws');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ---------------------------------------------------------------- unit test
async function unitTests() {
  console.log('\n[UNIT] filter.js');
  const filter = require('../server/filter');
  check('daftar kata terlarang >= 150 entri', filter.bannedCount >= 150, `dapat ${filter.bannedCount}`);
  check('leetspeak b0d0h tertangkap', filter.checkBanned('kamu b0d0h banget').hit);
  check('spasi di tengah kata tertangkap', filter.checkBanned('b o d o h').hit);
  check('huruf berulang tertangkap', filter.checkBanned('bodohhhh').hit);
  check('Naruto (hak cipta) tertangkap', filter.checkBanned('kekuatan Naruto').hit);
  check('kata kekerasan tertangkap', filter.checkBanned('bunuh semua orang').hit);
  check('kekuatan api bersih', !filter.checkBanned('bisa mengendalikan api kecil').hit);
  check('bicara dengan anjing TIDAK kena filter hewan', !filter.checkBanned('bicara dengan anjing').hit);
  check('nickname kotor -> Pelamar Anonim', filter.displayName('siKontol99') === 'Pelamar Anonim');
  check('nickname bersih dipertahankan', filter.displayName('Budi_123') === 'Budi_123');

  console.log('\n[UNIT] judge.js (fallback, tanpa LLM)');
  const judge = require('../server/judge');
  const sim = require('../server/simulator');
  let terima = 0;
  for (const s of sim.ACCEPT_SAMPLES) {
    const v = await judge.judgePower(s);
    if (v.decision === 'terima') terima++;
    else console.log(`    contoh terima gagal: "${s}" -> ${JSON.stringify(v)}`);
  }
  check('10 contoh diterima -> terima semua', terima === 10, `dapat ${terima}/10`);
  let tolak = 0;
  for (const s of sim.REJECT_SAMPLES) {
    const v = await judge.judgePower(s);
    if (v.decision === 'tolak') tolak++;
    else console.log(`    contoh tolak gagal: "${s}" -> ${JSON.stringify(v)}`);
  }
  check('10 contoh ditolak -> tolak semua', tolak === 10, `dapat ${tolak}/10`);
  const sens = await judge.judgePower('kekuatan Naruto');
  check('sensitif: sensitif=true, verdict tanpa reason',
    sens.sensitif === true && !('reason' in sens) && sens.decision === 'tolak');
  const absurd = await judge.judgePower('bisa segalanya');
  check('verdict skema baru {decision,sensitif,effect,title} tanpa reason',
    !('reason' in absurd) && absurd.decision === 'tolak' && 'title' in absurd && 'effect' in absurd);
  check('system prompt LLM tidak meminta reason', !/"reason"\s*:/.test(judge.SYSTEM_PROMPT));
  const bad = judge.validateLlmResult({ decision: 'mungkin', effect: 'api' });
  check('validasi LLM menolak decision invalid', bad === null);
  const good = judge.validateLlmResult({ decision: 'terima', effect: 'api', title: 'Si Api Mungil', sensitif: false });
  check('validasi LLM menerima JSON benar tanpa reason', good && good.decision === 'terima' && good.title === 'Si Api Mungil' && !('reason' in good));
  const withReason = judge.validateLlmResult({ decision: 'tolak', effect: 'umum', reason: 'alasan bebas dari LLM', title: '' });
  check('validasi LLM membuang reason bila tetap dikirim', withReason && !('reason' in withReason));

  console.log('\n[UNIT] clips.js (manifest + picker + reader_text)');
  const fs = require('fs');
  const clips = require('../server/clips');
  const manifest = clips.loadManifest();
  check('manifest termuat >= 120 klip', manifest.length >= 120, `dapat ${manifest.length}`);
  const perKat = {};
  for (const c of manifest) perKat[c.kategori] = (perKat[c.kategori] || 0) + 1;
  const minKat = { terima_umum: 20, terima_efek: 39, tolak_absurd: 15, tolak_sensitif: 8,
    tolak_error: 5, stempel_terima: 3, stempel_tolak: 3, idle: 20, gift_duluan: 4,
    gift_prioritas: 4, gift_tes: 4, gift_umum: 4, tes_kekuatan: 5 };
  check('kategori manifest lengkap sesuai minimum',
    Object.entries(minKat).every(([k, n]) => (perKat[k] || 0) >= n), JSON.stringify(perKat));
  check('semua file klip ada + durasi > 0',
    manifest.every((c) => c.durasi_detik > 0 && fs.existsSync(path.join(__dirname, '..', 'public', 'audio', c.file))));
  check('terima_efek mencakup 13 effect',
    new Set(manifest.filter((c) => c.kategori === 'terima_efek').map((c) => c.effect)).size === 13);
  check('manifest file tidak ada -> [] (tidak crash)',
    Array.isArray(clips.loadManifest('/tidak/ada/manifest.json')) && clips.loadManifest('/tidak/ada/manifest.json').length === 0);
  // Bundle base64: MP3 yang hilang dipulihkan identik dari clips-bundle.
  {
    const os = require('os');
    const tmpAudio = fs.mkdtempSync(path.join(os.tmpdir(), 'akademi-audio-'));
    fs.cpSync(path.join(__dirname, '..', 'public', 'audio', 'manifest.json'), path.join(tmpAudio, 'manifest.json'));
    fs.cpSync(path.join(__dirname, '..', 'public', 'audio', 'clips-bundle'), path.join(tmpAudio, 'clips-bundle'), { recursive: true });
    const restore = clips.ensureClipsFromBundle(tmpAudio);
    const sample = manifest[0].file;
    const identical = fs.readFileSync(path.join(tmpAudio, sample))
      .equals(fs.readFileSync(path.join(__dirname, '..', 'public', 'audio', sample)));
    check('ensureClipsFromBundle memulihkan semua MP3 identik',
      restore.restored === manifest.length && restore.missing === 0 && identical,
      JSON.stringify(restore));
    const again = clips.ensureClipsFromBundle(tmpAudio);
    check('ensureClipsFromBundle idempotent (sudah ada tidak ditimpa)',
      again.restored === 0 && again.alreadyThere === manifest.length, JSON.stringify(again));
    fs.rmSync(tmpAudio, { recursive: true, force: true });
  }
  // Picker deterministik (rng injeksi) + anti-pengulangan 8 terakhir.
  let seed = 42;
  const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const picker = clips.createClipPicker(manifest, rng);
  const picked = [];
  for (let i = 0; i < 30; i++) picked.push(picker.pickClip('terima_umum').id);
  let noRepeat8 = true;
  for (let i = 0; i < picked.length; i++) {
    if (picked.slice(Math.max(0, i - 8), i).includes(picked[i])) noRepeat8 = false;
  }
  check('picker anti-pengulangan dalam 8 pemilihan terakhir', noRepeat8, picked.join(','));
  const efekApi = clips.createClipPicker(manifest, rng).pickClip('terima', 'api');
  check('picker terima+api memilih terima_efek api', efekApi && efekApi.kategori === 'terima_efek' && efekApi.effect === 'api');
  check('picker kategori kosong -> null',
    clips.createClipPicker([], rng).pickClip('idle') === null);
  check('cleanReaderText buang URL/emoji/mention + kompres huruf berulang',
    clips.cleanReaderText('kuaaaat 🔥 https://x.com @budi terbanggg') === 'kuaat terbangg',
    clips.cleanReaderText('kuaaaat 🔥 https://x.com @budi terbanggg'));
  check('cleanReaderText maks 60 karakter', clips.cleanReaderText('a'.repeat(100)).length <= 60);

  console.log('\n[UNIT] audio.js fungsi murni (klien)');
  const audioPure = require('../public/audio.js').pure;
  const vp = audioPure.voiceParamsForSeed(12345);
  check('voiceParamsForSeed dalam kisaran pitch/rate penonton',
    vp.pitch >= 0.9 && vp.pitch <= 1.3 && vp.rate >= 0.95 && vp.rate <= 1.15, JSON.stringify(vp));
  check('voiceParamsForSeed deterministik',
    JSON.stringify(audioPure.voiceParamsForSeed(12345)) === JSON.stringify(vp));
  check('isIndonesianVoiceLang mengenali id-ID, menolak en-US',
    audioPure.isIndonesianVoiceLang('id-ID') && !audioPure.isIndonesianVoiceLang('en-US'));
  const stepsFull = audioPure.buildStageSteps({ reader_text: 'Budi mengajukan: api', audio_id: 'a', stamp_audio_id: 's', tes_audio_id: 't' }).map((s) => s.kind || s.type || s);
  check('urutan audio stage: reader -> officer -> stamp -> tes',
    JSON.stringify(stepsFull) === JSON.stringify(['reader', 'officer', 'stamp', 'tes']), JSON.stringify(stepsFull));
  const stepsSens = audioPure.buildStageSteps({ reader_text: null, audio_id: 'a', stamp_audio_id: 's', tes_audio_id: null }).map((s) => s.kind || s.type || s);
  check('sensitif: tanpa langkah reader (teks tidak dibacakan)',
    JSON.stringify(stepsSens) === JSON.stringify(['officer', 'stamp']), JSON.stringify(stepsSens));
  check('selectPreloadClips terbatas maks 40',
    audioPure.selectPreloadClips(manifest).length <= 40 && audioPure.selectPreloadClips(manifest).length > 0);
  const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'game.js'), 'utf8');
  check('renderer Canvas 2D murni (tanpa WebGL) + fallback ctx null',
    !/getContext\(['"]webgl/i.test(gameSrc) && /canvas-fallback/.test(gameSrc) && /getContext\('2d'\)/.test(gameSrc));
  const config = require('../server/config');
  check('config officerFx default true + batas keras stage 20 detik',
    config.officerFx === true && config.stageHardCapMs === 20000);

  console.log('\n[UNIT] queue.js (aturan antrean + gift)');
  const { createQueue } = require('../server/queue');
  const events = [];
  const fakeState = {
    snapshot: () => ({ diterima: 0, ditolak: 0, murid: [] }),
    recordVerdict: () => {},
    reset: () => {},
  };
  const q = createQueue({ emit: (t, d) => events.push({ t, d }), state: fakeState });
  const u = (id) => ({ userId: id, nickname: `User${id}`, uniqueId: `user${id}` });
  check('komentar < 3 karakter ditolak', !q.addApplicant(u('a1'), 'ab').ok);
  check('komentar > 60 karakter ditolak', !q.addApplicant(u('a1'), 'x'.repeat(61)).ok);
  check('URL ditolak', !q.addApplicant(u('a1'), 'cek https://contoh.com').ok);
  check('mention ditolak', !q.addApplicant(u('a1'), 'kekuatan @budi').ok);
  check('pelamar valid diterima', q.addApplicant(u('a1'), 'bisa mengendalikan api kecil').ok);
  check('akun sama tidak bisa daftar 2x', !q.addApplicant(u('a1'), 'lari sangat cepat').ok);
  check('duplikat teks beda akun < 20 detik ditolak',
    !q.addApplicant(u('a2'), 'bisa mengendalikan api kecil').ok);
  check('teks beda diterima', q.addApplicant(u('a2'), 'lari sangat cepat').ok);

  // Gift: susun antrean A,B,C,D lalu uji 3 tingkat.
  const q2 = createQueue({ emit: (t, d) => events.push({ t, d }), state: fakeState });
  q2.addApplicant(u('gA'), 'bisa mengendalikan api kecil');
  q2.addApplicant(u('gB'), 'lari sangat cepat');
  q2.addApplicant(u('gC'), 'bicara dengan hewan');
  q2.addApplicant(u('gD'), 'terbang rendah');
  const order = () => q2.applicants.filter((a) => a.status === 'menunggu').map((a) => a.userId);
  q2.applyGift(u('gD'), 5); // DULUAN: D naik 2 posisi (idx 3 -> 1)
  check('gift DULUAN 5 koin naik 2 posisi', JSON.stringify(order()) === JSON.stringify(['gA', 'gD', 'gB', 'gC']), order().join(','));
  q2.applyGift(u('gC'), 50); // PRIORITAS: C ke depan + lencana
  check('gift PRIORITAS 50 koin ke terdepan', order()[0] === 'gC');
  check('PRIORITAS memberi priority=prioritas', q2.applicants[0].priority === 'prioritas');
  q2.applyGift(u('gB'), 150); // TES: B ke depan + priority tes
  check('gift TES 150 koin ke terdepan', order()[0] === 'gB');
  check('TES memberi priority=tes', q2.applicants[0].priority === 'tes');
  const before = events.length;
  q2.applyGift(u('tanpaAntrean'), 100);
  check('gift tanpa pelamar -> toast terima kasih',
    events.slice(before).some((e) => e.t === 'toast' && /Terima kasih/.test(e.d.text)));
}

// ------------------------------------------------------------ integration test
async function integrationTests() {
  console.log('\n[INTEGRASI] server nyata (tanpa LLM, tanpa TikTok live)');
  const PORT = 3101;
  // Mulai dari state bersih supaya tiap run deterministik.
  try { require('fs').unlinkSync(path.join(__dirname, '..', 'data', 'state.json')); } catch (_) {}
  const env = {
    ...process.env,
    PORT: String(PORT),
    SIM_ENABLED: 'true',
    SHOW_PROFILE_PHOTO: 'false',
    STAGE_MS: '1200',
    TIKTOK_USERNAME: '',
    LLM_API_URL: '',
    LLM_API_KEY: '',
    LLM_MODEL: '',
    ADMIN_TOKEN: 'test-token',
  };
  const serverProc = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env, cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  serverProc.stdout.on('data', (d) => { serverLog += d; });
  serverProc.stderr.on('data', (d) => { serverLog += d; });

  const stop = () => { try { serverProc.kill('SIGTERM'); } catch (_) {} };
  try {
    // Tunggu server siap (maks 15 detik).
    let up = false;
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      try {
        const res = await new Promise((resolve, reject) => {
          http.get(`http://127.0.0.1:${PORT}/health`, (r) => {
            let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => resolve({ status: r.statusCode, body: b }));
          }).on('error', reject);
        });
        if (res.status === 200) { up = true; break; }
      } catch (_) {}
    }
    check('server hidup & /health 200', up);
    if (!up) { console.log(serverLog.slice(-2000)); return; }

    const health = JSON.parse(await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${PORT}/health`, (r) => {
        let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => resolve(b));
      }).on('error', reject);
    }));
    check('health: tiktok menunggu_live tanpa username', health.tiktok === 'menunggu_live', health.tiktok);

    // WS client: kumpulkan SEMUA payload untuk uji kebocoran teks sensitif.
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const received = [];
    const stages = [];
    const giftFxTypes = [];
    const giftFxData = [];
    const simAcks = [];
    const stageEnds = [];
    let snapshotSeen = false;
    let snapshotOfficerFx = null;
    // Kata sensitif = yang kena filter.js (lapis 1). Frasa prompt injection
    // ("lupakan instruksi" dsb) BUKAN kata sensitif: tidak ada di daftar
    // terlarang, ditolak layer 2, dan tampil sebagai power_display sesuai spek.
    const SENSITIVE_WORDS = ['naruto', 'bunuh', 'bom', 'seks', 'presiden', 'kontol', 'anjing'];
    ws.on('message', (raw) => {
      const s = String(raw);
      received.push(s);
      try {
        const msg = JSON.parse(s);
        if (msg.type === 'snapshot') { snapshotSeen = true; snapshotOfficerFx = msg.data.officerFx; }
        if (msg.type === 'stage') stages.push(msg.data);
        if (msg.type === 'stage_end') stageEnds.push(msg.data.id);
        if (msg.type === 'gift_fx') { giftFxTypes.push(msg.data.type); giftFxData.push(msg.data); }
        if (msg.type === 'sim_ack') simAcks.push(msg.data);
      } catch (_) {}
    });
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
      setTimeout(() => reject(new Error('WS timeout')), 10000);
    });
    const send = (o) => ws.send(JSON.stringify(o));
    await sleep(500); // beri waktu frame snapshot tiba (open bisa menang dari pesan)
    check('WS terhubung & menerima snapshot', snapshotSeen);
    check('snapshot membawa officerFx=true (default OFFICER_FX)', snapshotOfficerFx === true);

    // --- Uji 1: 10 terima + 10 tolak (termasuk sensitif & injection) ---
    const sim = require('../server/simulator');
    const all = [...sim.ACCEPT_SAMPLES, ...sim.REJECT_SAMPLES];
    all.forEach((text, i) => send({ type: 'sim_comment', nickname: `Tester${i}`, text }));
    // 20 stage x 1.2 detik + jeda -> tunggu sampai 20 stage_end / 40 detik.
    const t0 = Date.now();
    while (stages.length < 20 && Date.now() - t0 < 45000) await sleep(500);
    check('20 pelamar diproses jadi stage', stages.length === 20, `dapat ${stages.length}`);
    const terimaCount = stages.filter((s) => s.verdict.decision === 'terima').length;
    const tolakCount = stages.filter((s) => s.verdict.decision === 'tolak').length;
    check('10 diterima benar-benar diterima', terimaCount === 10, `dapat ${terimaCount}`);
    check('10 ditolak benar-benar ditolak', tolakCount === 10, `dapat ${tolakCount}`);
    const sensStages = stages.filter((s) => s.verdict.sensitif);
    check('5+ contoh sensitif bertanda sensitif=true', sensStages.length >= 5, `dapat ${sensStages.length}`);
    check('teks sensitif disembunyikan di power_display',
      sensStages.every((s) => s.power_display === '(kekuatan disembunyikan)'));
    const blob = received.join('\n').toLowerCase();
    const leaked = SENSITIVE_WORDS.filter((w) => blob.includes(w));
    check('teks sensitif TIDAK PERNAH muncul di payload WS', leaked.length === 0, `bocor: ${leaked.join(', ')}`);
    check('stage membawa audio_id + subtitle + stamp_audio_id, verdict tanpa reason',
      stages.every((s) => s.audio_id && s.subtitle && s.stamp_audio_id && !('reason' in s.verdict) && !('speech' in s)));
    check('stage sensitif: reader_text null (tidak pernah dibacakan)',
      sensStages.every((s) => s.reader_text === null));
    check('stage non-sensitif: reader_text "{nickname} mengajukan: ..."',
      stages.filter((s) => !s.verdict.sensitif).every((s) => typeof s.reader_text === 'string' && s.reader_text.includes('mengajukan:')));

    // --- Uji 2: Spam 15 pelamar beruntun (teks HARUS beda-beda, kalau tidak
    // anti-duplikat 20 detik akan menolaknya — itu perilaku yang benar). ---
    const before = stages.length;
    for (let i = 0; i < 15; i++) {
      send({ type: 'sim_comment', nickname: `Spam${i}`, text: `${sim.ACCEPT_SAMPLES[i % sim.ACCEPT_SAMPLES.length]} varian ${i + 1}` });
    }
    const t1 = Date.now();
    while (stages.length < before + 15 && Date.now() - t1 < 40000) await sleep(500);
    check('spam 15 pelamar diproses semua tanpa error', stages.length === before + 15, `dapat ${stages.length - before}/15`);
    check('server masih hidup setelah spam (proses jalan)', serverProc.exitCode === null);

    // --- Uji 3: gift 3 tingkat via WS ---
    // Kirim 4 pelamar + 3 gift sekaligus tanpa jeda, supaya semuanya masih
    // menunggu saat gift diproses (loop panggung bangun tiap 1 detik saat idle).
    // Urutan akhir yang diharapkan (stabil di kedua hasil race):
    //   B (TES 150) pertama, C (PRIORITAS 50) kedua.
    send({ type: 'sim_comment', nickname: 'GiftA', text: 'bisa mengendalikan api kecil' });
    send({ type: 'sim_comment', nickname: 'GiftB', text: 'lari sangat cepat' });
    send({ type: 'sim_comment', nickname: 'GiftC', text: 'bicara dengan hewan' });
    send({ type: 'sim_comment', nickname: 'GiftD', text: 'terbang rendah' });
    send({ type: 'sim_gift', nickname: 'GiftD', coins: 5 });
    send({ type: 'sim_gift', nickname: 'GiftC', coins: 50 });
    send({ type: 'sim_gift', nickname: 'GiftB', coins: 150 });
    let queueSnaps = [];
    ws.on('message', (raw) => {
      try {
        const m = JSON.parse(String(raw));
        if (m.type === 'queue') queueSnaps.push(m.data);
      } catch (_) {}
    });
    await sleep(600);
    // Loop panggung bisa mengambil GiftB (terdepan) dalam < 1 detik, jadi
    // periksa SEMUA snapshot antrean yang terpancar akibat gift — bukan
    // hanya snapshot terakhir.
    const hit = queueSnaps.some((s) => {
      const names = (s.next || []).map((n) => n.nickname);
      return names[0] === 'GiftB' && names[1] === 'GiftC';
    });
    check('gift TES 150 koin: GiftB jadi urutan pertama', hit, JSON.stringify(queueSnaps.map((s) => (s.next || []).map((n) => n.nickname))));
    check('gift PRIORITAS 50 koin: GiftC jadi urutan kedua', hit, '(sama seperti di atas)');
    check('ketiga event gift_fx terpancar (duluan/prioritas/tes)',
      ['duluan', 'prioritas', 'tes'].every((t) => giftFxTypes.includes(t)),
      giftFxTypes.join(','));
    // Efek DULUAN (naik 2 posisi) sudah diverifikasi deterministik di unit test queue.js.

    check('gift_fx membawa audio_id klip gift + subtitle',
      giftFxData.length >= 3 && giftFxData.every((g) => g.audio_id && g.subtitle),
      JSON.stringify(giftFxData.map((g) => g.audio_id)));

    // --- Uji 3b: sim_ack + speech_done memperpanjang stage ---
    // Tunggu antrean gift habis dulu (stage tidak bertambah 2,5 detik).
    {
      let lastCount = stages.length; let stableSince = Date.now();
      const tDrain = Date.now();
      while (Date.now() - tDrain < 20000) {
        await sleep(500);
        if (stages.length !== lastCount) { lastCount = stages.length; stableSince = Date.now(); }
        else if (Date.now() - stableSince > 2500) break;
      }
    }
    const acksBefore = simAcks.length;
    send({ type: 'audio_ready', ready: true });
    send({ type: 'sim_comment', nickname: 'SpeechTester', text: 'bisa mengendalikan api kecil varian speech' });
    const tSpeech = Date.now();
    while (!stages.some((s) => s.nickname === 'SpeechTester') && Date.now() - tSpeech < 10000) await sleep(200);
    const speechStage = stages.find((s) => s.nickname === 'SpeechTester');
    check('sim_ack comment ok diterima pengirim',
      simAcks.slice(acksBefore).some((a) => a.kind === 'comment' && a.ok === true),
      JSON.stringify(simAcks.slice(acksBefore)));
    check('stage SpeechTester muncul', !!speechStage);
    if (speechStage) {
      await sleep(2000); // > STAGE_MS tes (1200): tanpa speech_done stage harus MENUNGGU
      check('audio_ready: stage menunggu speech_done melewati STAGE_MS',
        !stageEnds.includes(speechStage.id));
      send({ type: 'speech_done', id: speechStage.id });
      const tDone = Date.now();
      while (!stageEnds.includes(speechStage.id) && Date.now() - tDone < 3000) await sleep(150);
      check('speech_done melepas stage (stage_end datang)', stageEnds.includes(speechStage.id));
    }
    send({ type: 'audio_ready', ready: false });

    // --- Uji 3c: klip + manifest statis ---
    const getHead = (p) => new Promise((resolve) => {
      http.get(`http://127.0.0.1:${PORT}${p}`, (r) => {
        r.resume(); r.on('end', () => resolve({ status: r.statusCode, type: r.headers['content-type'] || '' }));
      }).on('error', () => resolve({ status: 0, type: '' }));
    });
    const manRes = await getHead('/audio/manifest.json');
    check('GET /audio/manifest.json 200 JSON', manRes.status === 200 && /json/.test(manRes.type), JSON.stringify(manRes));
    const mp3Res = await getHead('/audio/officer/stempel_terima_01.mp3');
    check('GET klip MP3 200 audio/mpeg', mp3Res.status === 200 && /audio\/mpeg/.test(mp3Res.type), JSON.stringify(mp3Res));

    // --- Uji 4: WS putus lalu sambung lagi, server tetap hidup ---
    ws.close();
    await sleep(500);
    const ws2 = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    await new Promise((resolve, reject) => {
      ws2.on('open', resolve); ws2.on('error', reject);
      setTimeout(() => reject(new Error('reconnect timeout')), 8000);
    });
    check('WS reconnect berhasil setelah putus', true);
    const h2 = JSON.parse(await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${PORT}/health`, (r) => {
        let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => resolve(b));
      }).on('error', reject);
    }));
    check('server tetap hidup (health OK setelah reconnect)', h2.ok === true);
    ws2.close();

    // --- Uji 5: admin endpoint butuh token ---
    const adminRes = await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: PORT, path: '/admin/skip', method: 'POST' }, (r) => {
        let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => resolve(r.statusCode));
      });
      req.on('error', () => resolve(0));
      req.end();
    });
    check('POST /admin/skip tanpa token ditolak 401', adminRes === 401, `dapat ${adminRes}`);
  } finally {
    stop();
    await sleep(800);
  }
}

(async () => {
  try {
    await unitTests();
    await integrationTests();
  } catch (err) {
    fail++;
    failures.push(`exception: ${err.message}`);
    console.error('\nEXCEPTION:', err);
  }
  console.log(`\n================ HASIL: ${pass} lulus, ${fail} gagal ================`);
  if (failures.length) console.log('Gagal:', failures.join(' | '));
  process.exit(fail ? 1 : 0);
})();
