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
