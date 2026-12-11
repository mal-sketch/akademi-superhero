'use strict';
/**
 * state.js — statistik + daftar murid, disimpan ke JSON.
 * Catatan: disk hosting gratis bisa terhapus sewaktu-waktu; file ini hanya
 * untuk ketahanan antar restart biasa, bukan penyimpanan permanen.
 */
const fs = require('fs');
const path = require('path');

function createState(config) {
  const filePath = path.join(process.cwd(), config.stateFile);
  const state = {
    diterima: 0,
    ditolak: 0,
    students: [], // [{ nickname, title, effect, at }] — terbaru di akhir
  };

  function load() {
    try {
      if (!fs.existsSync(filePath)) return;
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (typeof data.diterima === 'number') state.diterima = data.diterima;
      if (typeof data.ditolak === 'number') state.ditolak = data.ditolak;
      if (Array.isArray(data.students)) state.students = data.students.slice(-50);
      console.log(`[state] dimuat: ${state.diterima} diterima, ${state.ditolak} ditolak, ${state.students.length} murid`);
    } catch (err) {
      console.warn(`[state] gagal memuat ${config.stateFile}: ${err.message}`);
    }
  }

  // Hanya tulis bila berubah sejak simpan terakhir. Penting di hosting
  // yang menjalankan nodemon (mis. Bonto): menulis data/state.json tiap
  // 30 detik memicu restart server berulang (nodemon memantau .json).
  let dirty = false;

  function save() {
    if (!dirty) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
      fs.renameSync(tmp, filePath);
      dirty = false;
    } catch (err) {
      console.warn(`[state] gagal menyimpan: ${err.message}`);
    }
  }

  function recordVerdict(verdict, nickname) {
    if (verdict.decision === 'terima') {
      state.diterima += 1;
      state.students.push({
        nickname,
        title: verdict.title || 'Si Murid Baru',
        effect: verdict.effect || 'umum',
        at: Date.now(),
      });
      if (state.students.length > 50) state.students = state.students.slice(-50);
    } else {
      state.ditolak += 1;
    }
    dirty = true;
  }

  function latestStudents(n = 8) {
    return state.students.slice(-n).reverse();
  }

  function reset() {
    state.diterima = 0;
    state.ditolak = 0;
    state.students = [];
    dirty = true;
    save();
  }

  function snapshot() {
    return {
      diterima: state.diterima,
      ditolak: state.ditolak,
      murid: latestStudents(8),
    };
  }

  load();
  return { state, load, save, recordVerdict, latestStudents, reset, snapshot };
}

module.exports = { createState };
