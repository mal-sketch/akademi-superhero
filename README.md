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
   - `STAGE_MS` — durasi satu pelamar di panggung (default `9000`)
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
  Teks asli **tidak pernah** dikirim ke klien; klien menerima
  `power_display = "(kekuatan disembunyikan)"` dan alasan generik.
  Nickname yang kena filter tampil sebagai **"Pelamar Anonim"**.
- **Lapis 2 — penilai LLM** (`server/judge.js`): chat completions kompatibel
  OpenAI, suhu 0.4, timeout `LLM_TIMEOUT_MS`, coba ulang 1x, validasi JSON
  ketat (decision harus `terima`/`tolak`, effect harus salah satu enum),
  cache 200 entri. Gagal → tolak dengan alasan
  *"Petugas lagi pusing, coba lagi nanti ya!"*.
- **Fallback tanpa LLM:** bila `LLM_API_KEY` kosong, penilai aturan memeriksa
  kata kunci efek (api, es, petir, cepat, terbang, hewan, sembuh, angin,
  cahaya, kuat, tak terlihat, telekinesis, …) dan menolak bila ada kata
  absolut (`semua`, `tak terbatas`, `mahakuasa`, …). 10 template alasan
  terima + 10 template alasan tolak, dipilih acak.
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
  `STAGE_MS` → `stage_end` → lanjut. Selagi satu pelamar di panggung,
  pelamar berikut langsung dinilai di latar belakang (pre-fetch).
- **Persistensi** (`server/state.js`): statistik + daftar murid disimpan ke
  `data/state.json` tiap 30 detik dan dimuat saat start. Disk hosting gratis
  bisa terhapus sewaktu-waktu — ini bukan penyimpanan permanen.

### WebSocket (`/ws`)

Server → klien (`{type, data}`): `snapshot`, `status`, `queue`, `stage`,
`stage_end`, `stats`, `gift_fx`, `toast`, `idle`.
Klien → server (hanya bila `SIM_ENABLED=true`): `sim_comment`, `sim_gift`.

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

## Keputusan desain (hal ambigu → opsi paling sederhana)

- **Avatar default blocky** dari hash username; foto profil hanya bila
  `SHOW_PROFILE_PHOTO=true` (default `false`) — lebih aman & tanpa
  ketergantungan CDN.
- **TTS** memakai Web Speech API (`speechSynthesis`, `id-ID`) — gratis,
  tanpa API key; bila suara Indonesia tidak ada di perangkat, hanya subtitle
  yang tampil (tidak error).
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
    audio.js              (TTS + efek suara sederhana)
  test/
    test.js               (uji unit + integrasi, dijalankan `npm test`)
  data/
    state.json            (dibuat otomatis saat server berjalan)
```
