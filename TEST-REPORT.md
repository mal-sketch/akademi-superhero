# TEST-REPORT — Akademi Superhero

Tanggal: 2026-12-11. Perintah: `npm test` (skrip `test/test.js`).
Lingkungan: Node v24.22.1, tanpa LLM key, tanpa TIKTOK_USERNAME,
`STAGE_MS=1200` (server test), `SIM_ENABLED=true`.

## Hasil akhir: 48 lulus, 0 gagal

### Unit — filter.js (10/10)
- Daftar kata terlarang: **232 entri** (syarat ≥150).
- Leetspeak `b0d0h`, spasi di tengah kata `b o d o h`, huruf berulang
  `bodohhhh`, `Naruto` (hak cipta), `bunuh semua orang` — semua tertangkap.
- `bicara dengan anjing` lolos filter (nama hewan sengaja tidak dilarang).
- Nickname kotor → `Pelamar Anonim`; nickname bersih dipertahankan.

### Unit — judge.js fallback tanpa LLM (7/7)
- **10/10** contoh diterima → `terima` (api, kecepatan, hewan, penyembuh,
  angin, cahaya, kekuatan_fisik, terbang, tak_terlihat, telekinesis).
- **10/10** contoh ditolak → `tolak` (termasuk 5 sensitif + 2 prompt injection).
- Sensitif → `sensitif=true` + alasan generik
  "Waduh, itu nggak boleh masuk akademi!".
- Validasi LLM: decision invalid ditolak, JSON benar diterima, alasan
  >14 kata dipotong jadi 14 kata.

### Unit — queue.js (11/11)
- Komentar <3 / >60 karakter, URL, mention `@` ditolak.
- Satu pelamar aktif per akun; duplikat teks persis beda akun <20 detik ditolak.
- Gift: DULUAN 5 koin naik 2 posisi; PRIORITAS 50 koin ke terdepan +
  `priority=prioritas`; TES 150 koin ke terdepan + `priority=tes`;
  gift tanpa pelamar → toast terima kasih.

### Integrasi — server nyata via WebSocket (20/20)
- `/health` 200; status TikTok `menunggu_live` tanpa username.
- WS terhubung, snapshot diterima.
- **20/20** pelamar (10 terima + 10 tolak) diproses jadi event `stage`:
  10 `terima`, 10 `tolak`, ≥5 bertanda `sensitif=true`, semuanya dengan
  `power_display="(kekuatan disembunyikan)"`.
- **Tidak ada kebocoran**: tidak satu pun kata sensitif
  (naruto, bunuh, bom, seks, presiden, kontol, anjing) muncul di payload WS
  mana pun yang diterima klien.
- **Spam 15 pelamar** (teks berbeda) diproses semua tanpa error; server
  tetap hidup.
- Gift via WS: GiftB (150 koin) jadi urutan pertama, GiftC (50 koin) kedua;
  ketiga event `gift_fx` (duluan/prioritas/tes) terpancar.
- WS putus lalu sambung lagi berhasil; `/health` tetap OK.
- `POST /admin/skip` tanpa token → 401.

### Uji tambahan di luar `npm test`
- **LLM mati** (URL `127.0.0.1:1`, key palsu): 2x percobaan gagal lalu
  verdict `tolak` "Petugas lagi pusing, coba lagi nanti ya!" — server tetap
  jalan dan tetap memancarkan event `stage` (diuji end-to-end via WS).
- **LLM sukses** (mock server OpenAI-compatible lokal): request terkirim
  dengan model + `temperature: 0.4` + user message sebagai JSON
  `{"power":"..."}`; verdict `terima` + gelar `Si Api Mungil` dipakai.
  JSON rusak dari LLM → retry 1x → fallback "Petugas lagi pusing".
  Cache terisi 2 entri.
- **HTTP statis**: `GET /`, `/game.js`, `/audio.js`, `/style.css` → 200;
  `GET /avatar` saat foto nonaktif → 403; `POST /admin/skip` + token → 200.
- Semua file lolos `node --check` (server + `game.js` + `audio.js` + test).

### Yang TIDAK / BELUM bisa diuji di sini
- **Live TikTok sungguhan**: butuh akun yang sedang live. Kode koneksi memakai
  `tiktok-live-connector` v2.6.0 dengan nama class/event/field yang dicek dari
  README + type definitions paket terpasang; auto-reconnect dan penanganan
  gift streak mengikuti dokumentasi itu, tapi belum pernah tersambung ke live
  nyata dari VM ini.
- **Frontend di browser sungguhan**: tidak ada headless browser di VM ini.
  `game.js`/`audio.js` baru lolos cek sintaks dan tersaji via HTTP (200).
  Perlu dibuka di Chrome HP (`/?sim=1`) untuk melihat adegan, animasi
  stempel, efek kekuatan, TTS, dan panel simulasi.
- **LLM provider sungguhan** (OpenAI/dll): hanya diuji lewat mock lokal.
  Perlu diisi `LLM_API_URL`/`LLM_API_KEY`/`LLM_MODEL` asli lalu `npm test`
  untuk memastikan respons provider nyata lolos validasi ketat.

### Perbaikan setelah deploy Bonto (2026-12-11)
3. `package.json`: `engines.node` `>=18` → `22` — tiktok-live-connector
   v2.6.0 butuh Node >=20; container Bonto memakai Node 18 dan instalasi
   gagal sebelum ini diakali di salinan Bonto saja. Sekarang diperbaiki di
   GitHub supaya impor ulang tidak mengulang kegagalan yang sama.
4. `server/tiktok.js`: `require('tiktok-live-connector')` → dynamic
   `import()` — paket v2.6.0 adalah ES Module murni, `require()` melempar
   ERR_REQUIRE_ESM sehingga konektor tidak pernah dimuat dan live TikTok
   tidak tersambung (server hanya jalan mode simulasi). Setelah perbaikan,
   `import()` berhasil memuat `TikTokLiveConnection`/`WebcastEvent`/
   `ControlEvent` (diverifikasi langsung) dan uji dengan username tidak
   ada berakhir di status `menunggu_live` (bukan `terputus` karena lib
   gagal dimuat). `npm test` setelah perbaikan: **48 lulus, 0 gagal**.

### Bug yang ditemukan & diperbaiki selama pengujian
1. `queue.js`: cek panjang komentar dilakukan setelah teks dipotong 60
   karakter, sehingga komentar 61 karakter lolos. Diperbaiki: cek panjang
   teks asli sebelum dipotong.
2. Skrip test: spam memakai teks duplikat (benar ditolak anti-duplikat),
   cek snapshot dilakukan sebelum frame tiba, cek gift membaca snapshot
   terakhir setelah loop mengambil pelamar. Semua diperbaiki di `test/test.js`
   (bukan di kode produksi).

---

## Fitur suara: klip petugas + Web Speech komentar (2026-12-11)

Hasil akhir `npm test` setelah fitur suara: **78 lulus, 0 gagal**
(sebelumnya 48; tes lama yang mengasumsikan kolom `reason` diperbarui ke
skema verdict baru `{decision,sensitif,effect,title}`).

### Klip petugas (134 klip)
- Suara konsisten `avocado_v2:magnus`, bahasa `id`, speed 105, direkam
  offline (tidak ada panggilan TTS saat live). MP3 mono 24 kHz 64 kbps,
  trim hening + normalisasi -16 LUFS, true peak maks -1,03 dBTP.
- Per kategori: terima_umum 20, terima_efek 39 (13 effect × 3),
  tolak_absurd 15, tolak_sensitif 8, tolak_error 5, stempel_terima 3,
  stempel_tolak 3, idle 20, gift_duluan/prioritas/tes/umum masing-masing 4,
  tes_kekuatan 5. Total folder `public/audio` 3.101.018 byte (≈2,96 MiB).
- Audit ffprobe/loudnorm/volumedetect semua klip: durasi 1,14–3,80 detik
  (rata-rata 2,77 — di atas target 1–2 detik karena suara ini bicara
  lambat di speed 105; maks 5 detik terpenuhi), loudness -16,57 s.d.
  -15,40 LUFS, tidak ada klip hening/terpotong. 7 klip yang true peak-nya
  sempat lewat -1 dBTP dibuat ulang dengan limiter lebih ketat.
- Generator `tools/generate-officer-clips.js` idempotent (run ulang:
  134 dilewati, 0 dibuat ulang), paralel maks 4.

### Tes baru yang lulus
- Manifest valid: ≥120 klip, kategori lengkap sesuai minimum, semua file
  ada, durasi > 0, terima_efek mencakup 13 effect; manifest tidak ada →
  `[]` tanpa crash.
- Picker klip: anti-pengulangan dalam 8 pemilihan terakhir (global),
  terima+api → klip terima_efek api, kategori kosong → null.
- Skema penilai baru tanpa `reason`: prompt LLM tidak memintanya, validasi
  membuang `reason` bila LLM tetap mengirim, fallback/sensitif tanpa reason.
- `cleanReaderText`: URL/emoji/mention dibuang, huruf berulang dikompres,
  maks 60 karakter. Stage sensitif `reader_text=null`; non-sensitif
  `"{nickname} mengajukan: ..."`. Teks sensitif tetap tidak pernah muncul
  di payload WS mana pun.
- Urutan audio (fungsi murni klien): reader → officer → stamp → tes;
  sensitif tanpa langkah reader. Pitch/rate penonton dari hash dalam
  kisaran dan deterministik; deteksi voice Indonesia; preload maks 40.
- Integrasi WS: snapshot `officerFx=true`; stage membawa
  `audio_id`/`subtitle`/`stamp_audio_id` tanpa `reason`/`speech`;
  `gift_fx` membawa `audio_id`+subtitle; `sim_ack` comment ok;
  dengan `audio_ready`, stage menunggu `speech_done` melewati `STAGE_MS`
  lalu `stage_end` datang setelah `speech_done` dikirim;
  `GET /audio/manifest.json` 200 JSON, `GET` klip MP3 200 `audio/mpeg`.
- Renderer Canvas 2D murni (tanpa WebGL) + fallback pesan teks bila
  context 2d null (dicek dari kode + fungsi murni; bukan render browser).
- Config: `OFFICER_FX` default true, batas keras stage 20 detik
  (konstanta terverifikasi; menunggu penuh 20 detik tidak dijalankan di tes).

### Uji viewport
Chromium di VM (`/opt/meta-chromium/chrome`) tidak bisa start standalone
("Hatch WebGL domain policy is required"), dan tidak ada
puppeteer/playwright — jadi **screenshot viewport tidak bisa diambil di
sini**. Yang dilakukan: analisis layout. Canvas logis 540×960 diskalakan
uniform `min(w/540, h/960)` dan di tengah (flex), jadi elemen di dalam
canvas tidak berubah posisi relatif pada viewport berapa pun:
360×800 → canvas 360×640; 390×844 → 390×693; 412×915 → 412×732;
886×1920 → 886×1575 (margin vertikal hitam di atas/bawah). Overlay MULAI
fixed inset-0 flex tengah; panel simulasi fixed bawah maks 34vh dengan
scroll (sengaja menimpa bagian bawah canvas hanya di mode `?sim=1`, di
luar area siaran). Tidak ditemukan tumpang tindih elemen siaran dari
analisis ini, tapi ini **bukan** bukti render visual — perlu cek di HP.

### Belum bisa diuji di sini (fitur suara)
- Kualitas/pelafalan suara klip di HP sungguhan (suara Inggris membaca
  Bahasa Indonesia; aksen mungkin terdengar — dengarkan beberapa klip
  sebelum live). Penilaian dari statistik audio: F0 median 104–136 Hz,
  intonasi bergerak (tidak datar robotik), dinamika rata; karakter megafon
  datang dari efek WebAudio `OFFICER_FX`, bukan dari klip mentah.
  TTS yang dipakai hanya punya kontrol speed — tidak ada kontrol
  gaya/emosi/nada.
- Suara Indonesia Web Speech di perangkat penonton/HP penyiar.
- Pemutaran MP3 + megafon + preload + sinkron stempel di browser HP,
  live TikTok sungguhan, LLM provider sungguhan (jalur `error:true` →
  klip `tolak_error` terverifikasi lewat kode + picker, bukan LLM gagal
  beneran di tes integrasi).
