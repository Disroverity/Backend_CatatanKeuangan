// Endpoint profil pengguna yang sedang login (tanpa userId di URL).
const express = require('express');
const bcrypt = require('bcryptjs');
const { dbp } = require('../config/db');
const { catatLog } = require('../services/log.service');

const router = express.Router();
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.get('/', async (req, res) => {
  const [rows] = await dbp.query('SELECT * FROM user WHERE user_id = ? LIMIT 1', [req.userId]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });

  const u = rows[0];
  const username = u.username || 'user';
  res.json({
    success: true,
    profil: {
      user_id: u.user_id,
      username,
      nama_lengkap: u.nama_lengkap && u.nama_lengkap.trim() !== '' ? u.nama_lengkap : username,
      email: u.email && u.email.trim() !== '' ? u.email : `${username.toLowerCase().replace(/\s+/g, '')}@mail.com`,
      no_telp: u.no_telp || '',
      foto_profil: u.foto_profil || 'avatar_1',
      notif_aktif: u.notif_aktif ?? 1,
    },
  });
});

router.put('/', async (req, res) => {
  const { nama_lengkap, email, no_telp, foto_profil } = req.body ?? {};
  if (typeof nama_lengkap !== 'string' || !nama_lengkap.trim() || typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Data profil tidak boleh kosong' });
  }
  if (!EMAIL_REGEX.test(email.trim())) {
    return res.status(400).json({ success: false, message: 'Format email tidak valid' });
  }
  await dbp.query(
    'UPDATE user SET nama_lengkap = ?, email = ?, no_telp = ?, foto_profil = ? WHERE user_id = ?',
    [nama_lengkap.trim(), email.trim(), String(no_telp || '').trim(), foto_profil || 'avatar_1', req.userId]
  );
  catatLog(req.userId, 'Profil', 'Memperbarui Data Profil', `Nama: ${nama_lengkap.trim()} • Email: ${email.trim()}`);
  res.json({ success: true, message: 'Profil berhasil diperbarui!' });
});

router.put('/password', async (req, res) => {
  const { password_lama, password_baru, konfirmasi_password } = req.body ?? {};
  if (!password_lama || !password_baru || !konfirmasi_password) {
    return res.status(400).json({ success: false, message: 'Semua kolom password wajib diisi!' });
  }
  if (typeof password_baru !== 'string' || typeof password_lama !== 'string'
      || password_baru !== konfirmasi_password || password_baru.length < 4) {
    return res.status(400).json({ success: false, message: 'Password baru minimal 4 karakter dan harus sama dengan konfirmasi' });
  }

  const [rows] = await dbp.query('SELECT password FROM user WHERE user_id = ? LIMIT 1', [req.userId]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
  if (!(await bcrypt.compare(password_lama, rows[0].password))) {
    // Bukan 401: kode 401 dicadangkan untuk token tidak valid (klien akan otomatis logout).
    return res.status(400).json({ success: false, message: 'Password lama salah' });
  }

  await dbp.query('UPDATE user SET password = ? WHERE user_id = ?', [await bcrypt.hash(password_baru, 10), req.userId]);
  catatLog(req.userId, 'Profil', 'Mengubah Password Akun', 'Kata sandi akun berhasil diperbarui');
  res.json({ success: true, message: 'Password berhasil diubah!' });
});

router.put('/notifikasi', async (req, res) => {
  const val = req.body?.notif_aktif ? 1 : 0;
  await dbp.query('UPDATE user SET notif_aktif = ? WHERE user_id = ?', [val, req.userId]);
  catatLog(req.userId, 'Profil', 'Mengubah Preferensi Notifikasi',
    val === 1 ? 'Notifikasi aplikasi diaktifkan' : 'Notifikasi aplikasi dinonaktifkan');
  res.json({ success: true, message: 'Pengaturan notifikasi disimpan!' });
});

module.exports = router;
