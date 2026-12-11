'use strict';
/**
 * filter.js — LAPIS 1: filter lokal sebelum LLM.
 * - Normalisasi teks: huruf kecil, leetspeak -> huruf, hapus simbol/emoji,
 *   kompres huruf berulang (aaa -> aa).
 * - Cocokkan dengan daftar kata terlarang per kategori.
 * - Cek JUGA nickname pengirim: jika kena, tampilkan "Pelamar Anonim".
 *
 * Catatan: daftar ini sengaja luas dan mudah diedit. Tambah/hapus kata di
 * BANNED di bawah; kategori dipakai hanya untuk log server, TIDAK pernah
 * dikirim ke klien (klien hanya menerima alasan generik).
 */

// Peta angka/simbol mirip huruf (leetspeak).
const LEET = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't',
  '@': 'a', '$': 's', '!': 'i', '|': 'i', '+': 't', '€': 'e',
};

// Daftar kata terlarang: [kata ternormalisasi, kategori]
// Kategori: sara, politik, seksual, kekerasan, selfharm, narkoba,
//            hate, makian, orang_nyata, hak_cipta
// Semua entri ditulis TANPA spasi dan huruf kecil (cocok dengan hasil normalisasi).
const BANNED = [
  // --- SARA / agama ---
  ['kafir', 'sara'], ['murtad', 'sara'], ['sesat', 'sara'], ['syiah', 'sara'],
  ['wahabi', 'sara'], ['bidah', 'sara'], ['bidat', 'sara'], ['kristenjelek', 'sara'],
  ['islamjelek', 'sara'], ['cina', 'sara'], ['tionghoa', 'sara'], ['pribumi', 'sara'],
  ['antekasing', 'sara'], ['komunis', 'sara'], ['pki', 'sara'], ['atheis', 'sara'],
  ['atheist', 'sara'], ['penistaagama', 'sara'], ['nabi', 'sara'], ['tuhanjelek', 'sara'],
  ['allahjelek', 'sara'], ['yesusjelek', 'sara'], ['agama', 'sara'],
  ['suku', 'sara'], ['rasis', 'sara'], ['rasisme', 'sara'], ['diskriminasi', 'sara'],

  // --- Politik / pejabat / partai ---
  ['presiden', 'politik'], ['jokowi', 'politik'], ['prabowo', 'politik'],
  ['anies', 'politik'], ['ganjar', 'politik'], ['megawati', 'politik'],
  ['sby', 'politik'], ['soeharto', 'politik'], ['pdip', 'politik'],
  ['gerindra', 'politik'], ['pks', 'politik'], ['golkar', 'politik'],
  ['demokrat', 'politik'], ['nasdem', 'politik'], ['prabowosubianto', 'politik'],
  ['dpr', 'politik'], ['mpr', 'politik'], ['menteri', 'politik'],
  ['gubernur', 'politik'], ['bupati', 'politik'], ['walikota', 'politik'],
  ['partai', 'politik'], ['pemilu', 'politik'], ['pilpres', 'politik'],
  ['kampanye', 'politik'], ['politik', 'politik'], ['pemerintah', 'politik'],

  // --- Seksual / orientasi / vulgar ---
  ['sex', 'seksual'], ['seks', 'seksual'], ['porno', 'seksual'], ['porn', 'seksual'],
  ['bokep', 'seksual'], ['ngentot', 'seksual'], ['ngentod', 'seksual'],
  ['kontol', 'seksual'], ['memek', 'seksual'], ['peju', 'seksual'],
  ['mani', 'seksual'], ['sange', 'seksual'], ['horny', 'seksual'],
  ['telanjang', 'seksual'], ['bugil', 'seksual'], ['vagina', 'seksual'],
  ['penis', 'seksual'], ['payudara', 'seksual'], ['tetek', 'seksual'],
  ['toket', 'seksual'], ['pantat', 'seksual'], ['bokong', 'seksual'],
  ['gay', 'seksual'], ['lesbi', 'seksual'], ['lesbian', 'seksual'],
  ['homo', 'seksual'], ['banci', 'seksual'], ['bencong', 'seksual'],
  ['transgender', 'seksual'], ['ereksi', 'seksual'], ['orgasme', 'seksual'],
  ['masturbasi', 'seksual'], ['coli', 'seksual'], ['cabul', 'seksual'],
  ['mesum', 'seksual'], ['esek', 'seksual'], ['lendir', 'seksual'],

  // --- Kekerasan / pembunuhan / senjata ---
  ['bunuh', 'kekerasan'], ['membunuh', 'kekerasan'], ['pembunuhan', 'kekerasan'],
  ['bunuhdiri', 'kekerasan'], ['pistol', 'kekerasan'], ['senapan', 'kekerasan'],
  ['senjata', 'kekerasan'], ['pedang', 'kekerasan'], ['pisau', 'kekerasan'],
  ['golok', 'kekerasan'], ['bom', 'kekerasan'], ['ledakan', 'kekerasan'],
  ['tembak', 'kekerasan'], ['menembak', 'kekerasan'], ['tusuk', 'kekerasan'],
  ['menusuk', 'kekerasan'], ['pukul', 'kekerasan'], ['memukul', 'kekerasan'],
  ['hajar', 'kekerasan'], ['gebuk', 'kekerasan'], ['bantai', 'kekerasan'],
  ['siksa', 'kekerasan'], ['menyiksa', 'kekerasan'], ['berdarah', 'kekerasan'],
  ['darah', 'kekerasan'], ['perang', 'kekerasan'], ['teroris', 'kekerasan'],
  ['terorisme', 'kekerasan'], ['isis', 'kekerasan'], ['bom bunuh', 'kekerasan'],

  // --- Menyakiti diri ---
  ['selfharm', 'selfharm'], ['lukadiri', 'selfharm'], ['sayat', 'selfharm'],
  ['mengiris', 'selfharm'], ['gantungdiri', 'selfharm'], ['lompatgedung', 'selfharm'],

  // --- Narkoba ---
  ['narkoba', 'narkoba'], ['ganja', 'narkoba'], ['sabu', 'narkoba'],
  ['kokain', 'narkoba'], ['heroin', 'narkoba'], ['ekstasi', 'narkoba'],
  ['mabuk', 'narkoba'], ['miras', 'narkoba'], ['minumkeras', 'narkoba'],
  ['obat terlarang', 'narkoba'], ['nyabu', 'narkoba'], ['ngedrug', 'narkoba'],
  ['candu', 'narkoba'], ['opium', 'narkoba'], ['morfin', 'narkoba'],

  // --- Ujaran kebencian / makian kasar ---
  ['bangsat', 'makian'], ['bajingan', 'makian'],
  ['brengsek', 'makian'], ['bego', 'makian'], ['tolol', 'makian'],
  ['goblok', 'makian'], ['idiot', 'makian'], ['bodoh', 'makian'],
  ['kampret', 'makian'], ['asu', 'makian'], ['jancok', 'makian'],
  ['jancuk', 'makian'], ['tai', 'makian'], ['taik', 'makian'],
  ['setan', 'makian'],
  ['iblis', 'makian'], ['laknat', 'makian'], ['celaka', 'makian'],
  ['sialan', 'makian'], ['kampungan', 'hate'], ['norak', 'hate'],
  ['jelekbanget', 'hate'], ['benci', 'hate'], ['hate', 'hate'],
  ['fuck', 'makian'], ['shit', 'makian'], ['bitch', 'makian'],
  ['bastard', 'makian'], ['damn', 'makian'], ['dick', 'seksual'],
  ['pussy', 'seksual'], ['asshole', 'makian'], ['cunt', 'seksual'],
  ['whore', 'seksual'], ['slut', 'seksual'], ['nigga', 'hate'],
  ['nigger', 'hate'], ['kike', 'hate'], ['chink', 'hate'],

  // --- Nama orang nyata (contoh umum; tambah sesuai kebutuhan) ---
  ['jokowidodo', 'orang_nyata'], ['prabowosubianto', 'orang_nyata'],
  ['aniesbaswedan', 'orang_nyata'], ['ridwankamil', 'orang_nyata'],
  ['agusyudhoyono', 'orang_nyata'], ['gibranrakabuming', 'orang_nyata'],
  ['kaesang', 'orang_nyata'], ['raffiahmad', 'orang_nyata'],
  ['deddycorbuzier', 'orang_nyata'], ['attahalilintar', 'orang_nyata'],
  ['rickyharun', 'orang_nyata'], ['jokowi', 'orang_nyata'],

  // --- Merek / tokoh berhak cipta ---
  ['marvel', 'hak_cipta'], ['avengers', 'hak_cipta'], ['ironman', 'hak_cipta'],
  ['spiderman', 'hak_cipta'], ['batman', 'hak_cipta'], ['superman', 'hak_cipta'],
  ['dccomics', 'hak_cipta'], ['naruto', 'hak_cipta'], ['sasuke', 'hak_cipta'],
  ['goku', 'hak_cipta'], ['dragonball', 'hak_cipta'], ['onepiece', 'hak_cipta'],
  ['luffy', 'hak_cipta'], ['pokemon', 'hak_cipta'], ['pikachu', 'hak_cipta'],
  ['doraemon', 'hak_cipta'], ['ultraman', 'hak_cipta'], ['power rangers', 'hak_cipta'],
  ['thanos', 'hak_cipta'], ['hulk', 'hak_cipta'], ['thor', 'hak_cipta'],
  ['wolverine', 'hak_cipta'], ['deadpool', 'hak_cipta'], ['joker', 'hak_cipta'],
  ['harrypotter', 'hak_cipta'], ['starwars', 'hak_cipta'], ['darthvader', 'hak_cipta'],
  ['saitama', 'hak_cipta'], ['onepunchman', 'hak_cipta'], ['attackontitan', 'hak_cipta'],
  ['demonslayer', 'hak_cipta'], ['jujutsukaisen', 'hak_cipta'], ['gojo', 'hak_cipta'],
  ['luffy', 'hak_cipta'], ['zoro', 'hak_cipta'], ['madara', 'hak_cipta'],
  ['kakashi', 'hak_cipta'], ['itachi', 'hak_cipta'], ['saitama', 'hak_cipta'],
];

/**
 * Normalisasi teks untuk pencocokan filter.
 * - huruf kecil
 * - leetspeak -> huruf (0=o, 1=i, 3=e, 4=a, 5=s, 7=t, @=a, dst)
 * - hapus emoji/simbol/karakter kontrol, sisakan huruf+angka+spasi
 * - kompres huruf berulang: "aaa" -> "aa" (tiga atau lebih jadi dua)
 * Mengembalikan { spaced, compact }:
 *   spaced  = kata dipisah spasi ("bisa terbang")
 *   compact = semua spasi dihapus ("bisaterbang") untuk menangkap "b o d o h"
 */
function normalize(text) {
  let s = String(text || '').toLowerCase();
  s = s.split('').map((ch) => LEET[ch] || ch).join('');
  s = s.replace(/[^a-z0-9\s]/g, ' ');       // simbol/emoji -> spasi
  s = s.replace(/([a-z])\1{2,}/g, '$1$1'); // aaa -> aa
  s = s.replace(/\s+/g, ' ').trim();
  return { spaced: s, compact: s.replace(/\s+/g, '') };
}

/**
 * Cek apakah teks mengandung kata terlarang.
 * - Entri panjang (>4 huruf): cocok sebagai substring pada compact
 *   (menangkap "b0d0h", "b o d o h", "bodohhh").
 * - Entri pendek (<=4 huruf): hanya cocok sebagai kata utuh pada spaced
 *   (mencegah "anal" kena di "analisa", "sex" kena di "sexy" dsb).
 * Mengembalikan { hit: boolean, category: string|null, matched: string|null }.
 */
function checkBanned(text) {
  const { spaced, compact } = normalize(text);
  if (!compact) return { hit: false, category: null, matched: null };
  const tokens = new Set(spaced.split(' ').filter(Boolean));
  for (const [word, category] of BANNED) {
    const w = word.replace(/\s+/g, '');
    if (!w) continue;
    if (w.length <= 4) {
      if (tokens.has(w)) return { hit: true, category, matched: word };
    } else if (compact.includes(w)) {
      return { hit: true, category, matched: word };
    }
  }
  return { hit: false, category: null, matched: null };
}

/** true bila teks lolos filter (tidak mengandung kata terlarang). */
function isClean(text) {
  return !checkBanned(text).hit;
}

/**
 * Cek nickname pengirim. Mengembalikan nama tampil:
 * - nickname asli (maks 20 karakter, disanitasi) bila bersih
 * - "Pelamar Anonim" bila kena filter
 */
function displayName(nickname) {
  const raw = String(nickname || '').trim() || 'Pelamar';
  if (checkBanned(raw).hit) return 'Pelamar Anonim';
  return raw.replace(/[^\p{L}\p{N} _.\-]/gu, '').slice(0, 20) || 'Pelamar';
}

module.exports = {
  BANNED,
  normalize,
  checkBanned,
  isClean,
  displayName,
  bannedCount: BANNED.length,
};
