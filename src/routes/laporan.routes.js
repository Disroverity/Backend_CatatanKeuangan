// Endpoint laporan: ringkasan, rekap kategori pengeluaran, dan daftar transaksi per rentang tanggal.
const express = require('express');
const { dbp } = require('../config/db');
const { tanggalValid } = require('../utils/format');

const router = express.Router();

router.get('/', async (req, res) => {
  const { startDate, endDate } = req.query;
  const adaFilter = Boolean(startDate && endDate);
  if (adaFilter && (!tanggalValid(startDate) || !tanggalValid(endDate))) {
    return res.status(400).json({ success: false, message: 'Format tanggal tidak valid (YYYY-MM-DD)!' });
  }

  // Rentang setengah-terbuka [start, end+1 hari) bekerja untuk kolom DATE maupun DATETIME.
  const filter = (alias) => (adaFilter ? ` AND ${alias}.date >= ? AND ${alias}.date < DATE_ADD(?, INTERVAL 1 DAY)` : '');
  const params = adaFilter
    ? [req.userId, startDate, endDate, req.userId, startDate, endDate]
    : [req.userId, req.userId];

  const [rows] = await dbp.query(
    `SELECT p.pemasukan_id AS id, p.nama_catatan, 'Pemasukan' AS jenis,
            p.kategori, p.jumlah, DATE_FORMAT(p.date, '%Y-%m-%d') AS tanggal, p.deskripsi
       FROM pemasukan p JOIN catatan_keuangan c ON p.catatan_id = c.catatan_id
      WHERE c.user_id = ?${filter('p')}
     UNION ALL
     SELECT g.pengeluaran_id AS id, g.nama_catatan, 'Pengeluaran' AS jenis,
            g.kategori, g.jumlah, DATE_FORMAT(g.date, '%Y-%m-%d') AS tanggal, g.deskripsi
       FROM pengeluaran g JOIN catatan_keuangan c ON g.catatan_id = c.catatan_id
      WHERE c.user_id = ?${filter('g')}
     ORDER BY tanggal DESC, id DESC`,
    params
  );

  let totalPemasukan = 0;
  let totalPengeluaran = 0;
  const kategori = {};
  for (const item of rows) {
    const nominal = Number(item.jumlah) || 0;
    if (item.jenis === 'Pemasukan') {
      totalPemasukan += nominal;
    } else {
      totalPengeluaran += nominal;
      const k = item.kategori || 'Lainnya';
      kategori[k] = (kategori[k] || 0) + nominal;
    }
  }

  res.json({
    success: true,
    ringkasan: { total_pemasukan: totalPemasukan, total_pengeluaran: totalPengeluaran, saldo: totalPemasukan - totalPengeluaran },
    kategori_pengeluaran: kategori,
    transaksi: rows,
  });
});

module.exports = router;
