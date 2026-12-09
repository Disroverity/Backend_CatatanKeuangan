// Mencatat aktivitas pengguna ke tabel activity_log. Gagal mencatat tidak boleh menggagalkan request.
const { dbp } = require('../config/db');

async function catatLog(userId, modul, aksi, detail = '') {
  if (!userId) return;
  try {
    await dbp.query(
      'INSERT INTO activity_log (user_id, modul, aksi, detail) VALUES (?, ?, ?, ?)',
      [userId, modul, aksi, detail]
    );
  } catch (err) {
    console.error('[LOGGING] Gagal mencatat aktivitas:', err.message);
  }
}

module.exports = { catatLog };
