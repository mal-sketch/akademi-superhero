# 🎓 AKADEMI SUPERHERO

Game web interaktif untuk live TikTok. Penonton mengetik kekuatan super di kolom
komentar, lalu **Kapten Gerbang** (karakter blocky original, digambar lewat kode)
menilai kekuatan itu: masuk akal = **DITERIMA** masuk akademi, aneh/asal/sensitif
= **DITOLAK** dengan candaan halus. Gift TikTok memberi keuntungan ke pelamar
(naik antrean, jalur prioritas, tes kekuatan). Tampilan vertikal 9:16, siap
disiarkan dari layar HP lewat Chrome.

> **Catatan penting:** proyek ini memakai `tiktok-live-connector` (unofficial,
> reverse-engineering API TikTok). TikTok sewaktu-waktu bisa mengubah sistemnya
> sehingga koneksi live gagal — aplikasi tetap jalan penuh dalam **mode simulasi**
> (`/?sim=1`) dan seluruh logika antrean/penilaian/gift bisa diuji tanpa live.

---

## Cara menjalankan lokal

```bash
npm install
cp .env.example .env   # lalu isi bila perlu; tanpa LLM & tanpa username pun jalan
npm start
```

Buka:

- `http://localhost:3000/?sim=1` — game + panel simulasi (uji tanpa live)
- `http://localhost:3000/?debug=1` — overlay FPS, status TikTok, jumlah antrean
- `http://localhost:3000/health` — status server (JSON)

Di halaman game, ketuk **MULAI SIARAN** (mengaktifkan audio & wake lock).

### Uji otomatis

```bash
npm test   # node test/test.js — unit + integrasi WS (lihat TEST-REPORT.md)
```

---

## Cara deploy gratis ke Render

1. Push proyek ini ke GitHub (jangan commit file `.env` — hanya `.env.example`).
2. Di [Render](https://render.com) → **New + → Web Service** → pilih repo ini.
3. Isi:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
4. Di tab **Environment**, isi variabel (lihat `.env.example`):
   - `TIKTOK_USERNAME` — username TikTok pemilik live, tanpa `@`
   - `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL` — endpoint chat completions
     kompatibel OpenAI (boleh dikosongkan → penilai fallback berbasis aturan)
   - `SIM_ENABLED` — `false` saat produksi (panel simulasi mati)
   - `SHOW_PROFILE_PHOTO` — `false` (default, avatar blocky) / `true` (foto profil)
   - `ADMIN_TOKEN` — token rahasia untuk `/admin/skip` dan `/admin/reset`
   - `STAGE_MS` — durasi minimum satu pelamar di panggung (default `9000`)
   - `OFFICER_FX` — `true` (default) = efek megafon ringan pada klip suara
     petugas; `false` = klip diputar bersih tanpa efek
5. Deploy. URL jadinya misal `https://akademi-superhero.onrender.com`.

### Menjaga server tidak tidur (paket gratis Render tidur setelah idle)

Ping `https://<domain-kamu>/health` tiap 10 menit lewat layanan uptime gratis,
misalnya [UptimeRobot](https://uptimerobot.com) (monitor HTTP, interval 5 menit)
atau cron-job.org. Endpoint `/health` ringan dan tidak butuh autentikasi.

---

## Cara live dari HP

1. Buka URL aplikasi di **Chrome HP** (bukan browser dalam aplikasi TikTok).
2. Ketuk **MULAI SIARAN** — layar tetap menyala (wake lock) dan suara aktif.
3. Buka aplikasi TikTok → mulai **LIVE** (kategori Game / berbagi layar).
4. Pindah kembali ke Chrome — game sudah tampil dan membaca komentar live.
5. Komentar penonton yang berisi kekuatan super otomatis masuk antrean dan
   dinilai Kapten Gerbang di layar.

### Tips tetap menyala

- Aktifkan **mode Jangan Ganggu** supaya notifikasi tidak menutupi layar.
- Colok **charger** selama live; pastikan **Wi-Fi stabil**.
- Jangan kunci layar; bila layar sempat mati, buka Chrome lagi dan ketuk
  MULAI SIARAN — WebSocket akan tersambung ulang otomatis (tiap 2 detik).
- Zona aman TikTok: konten utama game berada di 12%–68% tinggi layar
  (12% atas dan 30% bawah dibiarkan kosong dari elemen penting).

---

## Cara kerja

```
Komentar TikTok ─┐
                 ├─► queue.js (aturan antrean + gift) ─► judge.js ─► stage (WS) ─► Canvas
Komentar simulasi ┘   filter.js (lapis 1)   LLM / fallback (lapis 2)
```

- **Lapis 1 — filter lokal** (`server/filter.js`): normalisasi leetspeak
  (`0→o`, `1→i`, `3→e`, `4→a`, `5→s`, `7→t`, `@→a`), hapus simbol/emoji,
  kompres huruf berulang (`aaa→aa`), lalu cocokkan dengan daftar kata terlarang.
  Kena filter → langsung **tolak, sensitif=true, tanpa memanggil LLM**.
  Teks asli **tidak pernah** dikirim ke klien dan **tidak pernah dibacakan**;
  klien menerima `power_display = "(kekuatan disembunyikan)"`,
  `reader_text = null`, dan klip petugas kategori `tolak_sensitif` yang
  generik.
  Nickname yang kena filter tampil sebagai **"Pelamar Anonim"**.
- **Lapis 2 — penilai LLM** (`server/judge.js`): chat completions kompatibel
  OpenAI, suhu 0.4, timeout `LLM_TIMEOUT_MS`, coba ulang 1x, validasi JSON
  ketat (decision harus `terima`/`tolak`, effect harus salah satu enum),
  cache 200 entri. Keluaran penilai hanya
  `{"decision","sensitif","effect","title"}` — **tidak ada kolom `reason`
  bebas**; kalimat yang diucapkan petugas dipilih server dari pustaka klip
  rekaman (lihat "Suara" di bawah). LLM gagal/timeout setelah retry → tolak
  dengan penanda internal `error` → klip kategori `tolak_error`
  (*"Petugas lagi pusing, coba lagi nanti ya!"*).
- **Fallback tanpa LLM:** bila `LLM_API_KEY` kosong, penilai aturan memeriksa
  kata kunci efek (api, es, petir, cepat, terbang, hewan, sembuh, angin,
  cahaya, kuat, tak terlihat, telekinesis, …) dan menolak bila ada kata
  absolut (`semua`, `tak terbatas`, `mahakuasa`, …).
- **Antrean** (`server/queue.js`): komentar < 3 atau > 60 karakter, berisi URL,
  atau mention `@` diabaikan. Satu pelamar aktif per akun, cooldown 60 detik
  setelah selesai dinilai. Antrean maks 30. Duplikat teks persis dari akun
  berbeda dalam 20 detik diabaikan.
- **Gift** (nilai = `diamondCount × repeatCount`; gift streak hanya diproses
  saat `repeatEnd`): 1–9 koin **DULUAN** (naik 2 posisi), 10–99 **PRIORITAS**
  (ke terdepan + lencana PRIORITY PASS), 100+ **TES KEKUATAN** (prioritas +
  demo panjang). Pengirim tanpa pelamar mendapat toast terima kasih.
  Gift untuk pelamar yang sedang di panggung hanya memicu confetti kecil.
- **Loop panggung:** ambil terdepan → nilai → kirim `stage` → tunggu
  `max(STAGE_MS, speech_done)` dengan batas keras 20 detik → `stage_end` →
  lanjut. `speech_done` hanya ditunggu bila klien menyatakan suara aktif
  (pesan `audio_ready` setelah tombol MULAI SIARAN); tanpa itu stage
  berakhir di `STAGE_MS` seperti biasa. Selagi satu pelamar di panggung,
  pelamar berikut langsung dinilai di latar belakang (pre-fetch).
- **Persistensi** (`server/state.js`): statistik + daftar murid disimpan ke
  `data/state.json` tiap 30 detik dan dimuat saat start. Disk hosting gratis
  bisa terhapus sewaktu-waktu — ini bukan penyimpanan permanen.

### WebSocket (`/ws`)

Server → klien (`{type, data}`): `snapshot` (termasuk `officerFx`), `status`,
`queue`, `stage`, `stage_end`, `stats`, `gift_fx`, `toast`, `idle`, dan
`sim_ack` (balasan khusus pengirim untuk `sim_comment`/`sim_gift`).
Event `stage` membawa `audio_id` + `subtitle` klip petugas, `reader_text`
(bacaan komentar, `null` bila sensitif), `stamp_audio_id`/`stamp_text`,
`tes_audio_id`/`tes_text` (hanya gift TES), dan `officer_fx`.
`gift_fx`/`toast`/`idle` juga membawa `audio_id` + `subtitle` klipnya.
Klien → server: `audio_ready` dan `speech_done` (selalu diterima);
`sim_comment`, `sim_gift` (hanya diproses bila `SIM_ENABLED=true`, selain
itu dibalas `sim_ack` `ok:false`).

### Endpoint HTTP

| Endpoint | Keterangan |
|---|---|
| `GET /health` | Status server (keep-alive/ping) |
| `GET /avatar?u=...` | Proxy foto profil — hanya bila `SHOW_PROFILE_PHOTO=true`, whitelist host CDN TikTok, maks 200 KB |
| `POST /admin/skip` | Lewati pelamar di panggung (header `x-admin-token`) |
| `POST /admin/reset` | Kosongkan antrean + statistik (header `x-admin-token`) |

---

## Cara mengedit daftar kata terlarang

Buka `server/filter.js`, edit array `BANNED` — satu entri per baris:

```js
['kataterlarang', 'kategori'],
```

Kategori yang tersedia: `sara`, `politik`, `seksual`, `kekerasan`,
`selfharm`, `narkoba`, `hate`, `makian`, `orang_nyata`, `hak_cipta`.
Kategori hanya dipakai untuk log server; klien tidak pernah menerima
kategori maupun kata yang cocok — hanya alasan generik.

Aturan pencocokan:

- Entri **panjang (> 4 huruf)** dicocokkan sebagai substring pada teks yang
  sudah dinormalisasi — jadi `b0d0h`, `b o d o h`, dan `bodohhhh` semuanya kena.
- Entri **pendek (≤ 4 huruf)** hanya cocok sebagai kata utuh — supaya `anal`
  tidak kena di kata `analisa`.
- Nama hewan (`anjing`, `babi`, `monyet`) **sengaja tidak** ada di daftar,
  supaya kekuatan sah seperti *"bicara dengan anjing"* tidak tertolak;
  makian yang memakai kata itu ditangkap layer 2 (LLM/fallback menolak
  karena tidak ada kata kunci efek).

Setelah mengedit, jalankan `npm test` untuk memastikan contoh terima/tolak
masih lolos.

## Cara mengubah ambang gift

Buka `server/config.js` (atau atur lewat environment bila sudah ditambah):

```js
giftDuluanMin: 1, giftDuluanMax: 9, giftDuluanSteps: 2,
giftPrioritasMin: 10, giftPrioritasMax: 99,
giftTesMin: 100,
```

Angka yang tampil di legenda gift pada layar game diambil dari config yang
sama, jadi tidak perlu mengedit frontend. Restart server setelah mengubah.

---

## Cara menambah klip suara petugas baru

1. Rekam/buat file MP3 mono (24–44,1 kHz, ±64 kbps, loudness sekitar
   -16 LUFS, hening awal/akhir dipangkas), simpan sebagai
   `public/audio/officer/<id>.mp3` dengan id mengikuti pola yang ada
   (mis. `terima_umum_21`, `idle_21`, `terima_efek_api_04`).
2. Tambahkan entri ke array di `public/audio/manifest.json`:
   `{"id":"terima_umum_21","kategori":"terima_umum","effect":null,"teks":"Kalimatnya!","durasi_detik":2.5,"file":"officer/terima_umum_21.mp3"}`
   (`effect` hanya diisi untuk kategori `terima_efek`). Teks manifest
   dipakai sebagai subtitle dan sebagai fallback bacaan bila klip gagal.
3. Jalankan `node tools/pack-officer-clips.js` untuk memperbarui bundle
   base64 di `public/audio/clips-bundle/` (lihat catatan bundle di bawah).
4. Restart server (manifest dimuat saat start) dan jalankan `npm test` —
   tes memverifikasi semua file di manifest ada dan durasinya > 0.

Untuk membuat ulang seluruh pustaka klip dari daftar kalimat di
`tools/generate-officer-clips.js` (idempotent, klip yang sudah valid
dilewati): `node tools/generate-officer-clips.js`, lalu
`node tools/pack-officer-clips.js`.

**Catatan bundle klip:** file MP3 di `public/audio/officer/` tidak ikut
ke GitHub (jalur push yang tersedia hanya membawa teks UTF-8, bukan
biner). Sebagai gantinya klip dikemas sebagai teks base64 di
`public/audio/clips-bundle/bundle-*.json` yang ikut ter-push; saat server
start, `ensureClipsFromBundle` (server/clips.js) memulihkan MP3 yang
belum ada di disk dari bundle itu. Jadi impor segar dari GitHub (mis. di
Bonto) tetap mendapat semua klip tanpa upload manual.

---

## Keputusan desain (hal ambigu → opsi paling sederhana)

- **Avatar default blocky** dari hash username; foto profil hanya bila
  `SHOW_PROFILE_PHOTO=true` (default `false`) — lebih aman & tanpa
  ketergantungan CDN.
- **Suara petugas = klip rekaman**, bukan TTS saat live. 134 klip MP3 di
  `public/audio/officer/` (satu karakter suara konsisten, dinormalisasi
  -16 LUFS) + `public/audio/manifest.json`. Server memilih klip per kategori
  (terima per effect/umum, tolak absurd/sensitif/error, stempel, idle, gift
  per tingkat, tes kekuatan), acak dengan anti-pengulangan 8 pemilihan
  terakhir (global). Tidak ada API TTS eksternal yang dipanggil saat live.
- **Bacaan komentar penonton** memakai Web Speech API (`speechSynthesis`,
  `id-ID`) di HP: *"{nickname} mengajukan: {kekuatan}"*, pitch/rate
  divariasikan dari hash username. Bila tidak ada suara Indonesia di
  perangkat, bacaan dilewati dan hanya teks yang tampil. Teks sensitif
  tidak pernah dibacakan. Urutan suara per pelamar: bacaan penonton →
  klip petugas → klip stempel (+SFX) → klip tes kekuatan (bila gift TES);
  klip yang gagal dimuat diganti Web Speech membaca teks subtitle.
  Setelah tombol MULAI SIARAN, klien mem-preload terbatas maks 40 klip
  yang sering dipakai; sisanya dimuat saat dibutuhkan lalu di-cache.
- **Efek megafon** ringan (highpass + distorsi halus + kompresor WebAudio)
  pada klip petugas, dikontrol env `OFFICER_FX` (default `true`).
- **Suara efek** dibuat dengan osilator WebAudio — tanpa file audio eksternal.
- **Tombol mute tersembunyi:** ketuk sudut kiri atas layar 3 kali.
- **Koneksi TikTok** memakai `tiktok-live-connector` v2.6.0
  (`TikTokLiveConnection`, `WebcastEvent`, `ControlEvent`) — nama class/event/
  field dicek langsung dari README dan type definitions paket yang terpasang.
  Bila TikTok belum live / username salah, server tetap jalan dan status
  klien menunjukkan `menunggu_live` dengan auto-reconnect backoff 5→30 detik.
- **Frontend murni Canvas 2D** (540×960 logis, DPR dibatasi 1.5, 30 fps),
  tanpa framework dan tanpa aset gambar — semua visual digambar lewat kode.
- **Satu service Node** menyajikan frontend statis + WebSocket, supaya mudah
  deploy ke hosting gratis (Render/Railway).
- **Panel simulasi** hanya tampil di `/?sim=1` dan hanya bila
  `SIM_ENABLED=true`; pesan `sim_comment`/`sim_gift` dari klien juga ditolak
  server bila simulasi nonaktif.

---

## Struktur proyek

```
akademi-superhero/
  package.json            (script "start": "node server/index.js")
  .env.example
  README.md
  TEST-REPORT.md          (hasil pengujian)
  server/
    index.js              (Express + WebSocket + orkestrasi)
    config.js             (semua angka dan pengaturan)
    tiktok.js             (koneksi TikTok + auto-reconnect)
    queue.js              (antrean pelamar + logika gift)
    judge.js              (filter + penilai LLM + fallback)
    filter.js             (normalisasi teks + daftar kata terlarang)
    state.js              (statistik, daftar murid, simpan ke JSON)
    simulator.js          (komentar/gift palsu)
  public/
    index.html
    style.css
    game.js               (render, animasi, state machine klien)
    audio.js              (urutan suara, klip petugas, Web Speech, SFX)
    audio/
      manifest.json       (daftar 134 klip petugas)
      officer/*.mp3       (klip suara Kapten Gerbang)
  tools/
    generate-officer-clips.js  (generator klip, idempotent)
  test/
    test.js               (uji unit + integrasi, dijalankan `npm test`)
  data/
    state.json            (dibuat otomatis saat server berjalan)
```
