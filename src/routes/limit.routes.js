// Pengaturan limit pengeluaran harian (satu baris per user, butuh UNIQUE/PRIMARY KEY pada user_id).
const express = require('express');
const { dbp } = require('../config/db');
const { catatLog } = require('../services/log.service');
const { rp, angka } = require('../utils/format');

const router = express.Router();

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  const limit = b.jumlah_limit === undefined ? 100000 : angka(b.jumlah_limit);
  const ambang = b.ambang_persen === undefined ? 80 : parseInt(b.ambang_persen, 10);
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isInteger(ambang) || ambang < 1 || ambang > 100) {
    return res.status(400).json({ success: false, message: 'Pengaturan limit tidak valid!' });
  }

  await dbp.query(
    `INSERT INTO limit_pengeluaran_harian (user_id, is_aktif, jumlah_limit, ambang_persen, notif_push)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE is_aktif = VALUES(is_aktif), jumlah_limit = VALUES(jumlah_limit),
                             ambang_persen = VALUES(ambang_persen), notif_push = VALUES(notif_push)`,
    [req.userId, b.is_aktif ? 1 : 0, limit, ambang, b.notif_push ? 1 : 0]
  );
  catatLog(req.userId, 'Target Keuangan', 'Pengaturan Limit Harian',
    b.is_aktif ? `Aktif • Batas ${rp(limit)} (Ambang ${ambang}%)` : 'Limit pengeluaran harian dinonaktifkan');
  res.json({ success: true, message: 'Pengaturan limit pengeluaran harian disimpan!' });
});

module.exports = router;
