// Endpoint transaksi (pemasukan & pengeluaran). Semua terproteksi JWT.
const express = require('express');
const { dbp } = require('../config/db');
const { catatLog } = require('../services/log.service');
const { tambahTransaksi, ubahTransaksi, hapusTransaksi, normalisasiJenis } = require('../services/transaksi.service');
const { rp, angka, tanggalValid } = require('../utils/format');

const router = express.Router();

// Validasi bersama untuk POST dan PUT. Mengembalikan pesan error, atau null bila valid.
function validasiTransaksi({ nama_catatan, jumlah, tanggal }) {
  if (typeof nama_catatan !== 'string' || !nama_catatan.trim()) return 'Nama catatan wajib diisi!';
  if (!Number.isFinite(jumlah) || jumlah <= 0) return 'Jumlah harus lebih dari 0!';
  if (!tanggalValid(tanggal)) return 'Format tanggal tidak valid (YYYY-MM-DD)!';
  return null;
}

// Riwayat gabungan pemasukan + pengeluaran milik user yang login.
router.get('/', async (req, res) => {
  const [rows] = await dbp.query(
    `SELECT p.pemasukan_id AS id, p.nama_catatan, 'Pemasukan' AS jenis,
            p.kategori, p.jumlah, DATE_FORMAT(p.date, '%Y-%m-%d') AS tanggal,
            p.deskripsi, p.created_at
       FROM pemasukan p JOIN catatan_keuangan c ON p.catatan_id = c.catatan_id
      WHERE c.user_id = ?
     UNION ALL
     SELECT g.pengeluaran_id AS id, g.nama_catatan, 'Pengeluaran' AS jenis,
            g.kategori, g.jumlah, DATE_FORMAT(g.date, '%Y-%m-%d') AS tanggal,
            g.deskripsi, g.created_at
       FROM pengeluaran g JOIN catatan_keuangan c ON g.catatan_id = c.catatan_id
      WHERE c.user_id = ?
     ORDER BY tanggal DESC, created_at DESC, id DESC`,
    [req.userId, req.userId]
  );
  res.json({ success: true, data: rows });
});

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  const jumlah = angka(b.jumlah);
  const pesan = validasiTransaksi({ nama_catatan: b.nama_catatan, jumlah, tanggal: b.tanggal });
  if (pesan) return res.status(400).json({ success: false, message: pesan });

  const hasil = await tambahTransaksi({
    userId: req.userId, jenis: b.jenis, namaCatatan: b.nama_catatan.trim(), jumlah,
    kategori: b.kategori, tanggal: b.tanggal, deskripsi: b.deskripsi,
  });
  catatLog(req.userId, 'Catatan Keuangan', `Tambah Transaksi ${hasil.jenis}`,
    `${b.nama_catatan} - ${rp(jumlah)} (${hasil.kategori})`);
  res.json({ success: true, message: `${hasil.jenis} berhasil disimpan!`, id: hasil.id });
});

router.put('/:id', async (req, res) => {
  const b = req.body ?? {};
  const jenisLama = normalisasiJenis(b.jenis_lama || b.jenis || req.query.jenis);
  const jenisBaru = normalisasiJenis(b.jenis_baru || b.jenis || jenisLama);
  const tanggal = b.date || b.tanggal;
  const jumlah = angka(b.jumlah);
  const pesan = validasiTransaksi({ nama_catatan: b.nama_catatan, jumlah, tanggal });
  if (pesan) return res.status(400).json({ success: false, message: pesan });

  const dataLama = await ubahTransaksi({
    userId: req.userId, id: req.params.id, jenisLama, jenisBaru,
    namaCatatan: b.nama_catatan.trim(), jumlah, kategori: b.kategori, tanggal, deskripsi: b.deskripsi,
  });
  if (!dataLama) return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan!' });

  catatLog(req.userId, 'Catatan Keuangan', `Edit Transaksi (${jenisBaru})`,
    `"${dataLama.nama_catatan}" (${rp(dataLama.jumlah)}) -> "${b.nama_catatan}" (${rp(jumlah)})`);
  res.json({ success: true, message: 'Transaksi berhasil diperbarui!' });
});

router.delete('/:id', async (req, res) => {
  const jenis = normalisasiJenis(req.query.jenis);
  const dataLama = await hapusTransaksi({ userId: req.userId, id: req.params.id, jenis });
  if (!dataLama) return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan!' });

  catatLog(req.userId, 'Catatan Keuangan', `Hapus Transaksi (${jenis})`,
    `Menghapus "${dataLama.nama_catatan}" senilai ${rp(dataLama.jumlah)}`);
  res.json({ success: true, message: 'Transaksi berhasil dihapus!' });
});

module.exports = router;
