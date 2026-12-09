// Endpoint preset / input cepat. Semua terproteksi JWT dan hanya menyentuh preset milik user.
const express = require('express');
const { dbp } = require('../config/db');
const { catatLog } = require('../services/log.service');
const { tambahTransaksi } = require('../services/transaksi.service');
const { rp, angka } = require('../utils/format');

const router = express.Router();

router.get('/', async (req, res) => {
  const [rows] = await dbp.query('SELECT * FROM preset WHERE user_id = ? ORDER BY preset_id DESC', [req.userId]);
  res.json({ success: true, data: rows });
});

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  const jumlah = angka(b.jumlah);
  if (typeof b.nama_catatan !== 'string' || !b.nama_catatan.trim() || !Number.isFinite(jumlah) || jumlah <= 0) {
    return res.status(400).json({ success: false, message: 'Data preset tidak valid!' });
  }
  const jenis = b.jenis || 'Pengeluaran';
  const [result] = await dbp.query(
    'INSERT INTO preset (user_id, jenis, jumlah, kategori, deskripsi, nama_catatan) VALUES (?, ?, ?, ?, ?, ?)',
    [req.userId, jenis, jumlah, b.kategori || 'Lainnya', b.deskripsi || '', b.nama_catatan.trim()]
  );
  catatLog(req.userId, 'Preset Cepat', 'Tambah Preset Baru', `${b.nama_catatan} (${jenis}) • ${rp(jumlah)}`);
  res.json({ success: true, message: 'Preset berhasil disimpan!', id: result.insertId });
});

// Membuat transaksi otomatis dari preset untuk tanggal hari ini.
router.post('/quick-input', async (req, res) => {
  const [rows] = await dbp.query('SELECT * FROM preset WHERE preset_id = ? AND user_id = ?',
    [req.body?.preset_id, req.userId]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Preset tidak ditemukan!' });

  const p = rows[0];
  const jumlah = Number(p.jumlah) || 0;
  const tanggal = new Date().toLocaleDateString('en-CA');
  const hasil = await tambahTransaksi({
    userId: req.userId, jenis: p.jenis, namaCatatan: p.nama_catatan,
    jumlah, kategori: p.kategori, tanggal, deskripsi: p.deskripsi,
  });
  catatLog(req.userId, 'Preset Cepat', `Eksekusi Input Cepat (${hasil.jenis})`, `${p.nama_catatan} • ${rp(jumlah)}`);
  res.json({
    success: true,
    message: `Input cepat "${p.nama_catatan}" berhasil dicatat!`,
    data: {
      id: hasil.id, nama_catatan: p.nama_catatan, jenis: hasil.jenis, kategori: hasil.kategori,
      jumlah, tanggal, deskripsi: p.deskripsi || '',
    },
  });
});

router.put('/:presetId', async (req, res) => {
  const b = req.body ?? {};
  const jumlah = angka(b.jumlah);
  if (typeof b.nama_catatan !== 'string' || !b.nama_catatan.trim() || !Number.isFinite(jumlah) || jumlah <= 0) {
    return res.status(400).json({ success: false, message: 'Data preset tidak valid!' });
  }
  const [result] = await dbp.query(
    'UPDATE preset SET jenis = ?, nama_catatan = ?, jumlah = ?, deskripsi = ? WHERE preset_id = ? AND user_id = ?',
    [b.jenis, b.nama_catatan.trim(), jumlah, b.deskripsi ?? '', req.params.presetId, req.userId]
  );
  if (result.affectedRows === 0) return res.status(404).json({ success: false, message: 'Preset tidak ditemukan!' });
  catatLog(req.userId, 'Preset Cepat', 'Edit Preset Cepat', `${b.nama_catatan} (${b.jenis}) • ${rp(jumlah)}`);
  res.json({ success: true, message: 'Preset berhasil diperbarui!' });
});

router.delete('/:presetId', async (req, res) => {
  const [rows] = await dbp.query('SELECT nama_catatan FROM preset WHERE preset_id = ? AND user_id = ?',
    [req.params.presetId, req.userId]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Preset tidak ditemukan!' });

  await dbp.query('DELETE FROM preset WHERE preset_id = ? AND user_id = ?', [req.params.presetId, req.userId]);
  catatLog(req.userId, 'Preset Cepat', 'Hapus Preset Cepat', `Preset "${rows[0].nama_catatan}" dihapus`);
  res.json({ success: true, message: 'Preset berhasil dihapus!' });
});

module.exports = router;
