// Endpoint target keuangan. Semua terproteksi JWT dan hanya menyentuh target milik user.
const express = require('express');
const { dbp } = require('../config/db');
const { catatLog } = require('../services/log.service');
const { rp, angka, tanggalValid } = require('../utils/format');

const router = express.Router();

const LIMIT_DEFAULT = { is_aktif: 0, jumlah_limit: 100000, ambang_persen: 80, notif_push: 1 };

// Daftar target + pengaturan limit harian + total pengeluaran hari ini.
router.get('/', async (req, res) => {
  const [targets] = await dbp.query(
    `SELECT target_id, user_id, jenis, nama_target, nominal_target, nominal_terkumpul,
            DATE_FORMAT(tenggat, '%Y-%m-%d') AS tenggat, keterangan, batasi_harian
       FROM target_keuangan WHERE user_id = ? ORDER BY tenggat ASC, target_id DESC`,
    [req.userId]
  );
  const [limits] = await dbp.query('SELECT * FROM limit_pengeluaran_harian WHERE user_id = ? LIMIT 1', [req.userId]);
  const [hari] = await dbp.query(
    `SELECT COALESCE(SUM(g.jumlah), 0) AS total_hari_ini
       FROM pengeluaran g JOIN catatan_keuangan c ON g.catatan_id = c.catatan_id
      WHERE c.user_id = ? AND DATE(g.date) = CURDATE()`,
    [req.userId]
  );
  res.json({
    success: true,
    targets,
    limit_harian: limits[0] ?? LIMIT_DEFAULT,
    pengeluaran_hari_ini: Number(hari[0]?.total_hari_ini || 0),
  });
});

router.post('/', async (req, res) => {
  const b = req.body ?? {};
  const nominalTarget = angka(b.nominal_target);
  const terkumpul = b.nominal_terkumpul === undefined ? 0 : angka(b.nominal_terkumpul);

  if (!b.jenis || typeof b.nama_target !== 'string' || !b.nama_target.trim()
      || !Number.isFinite(nominalTarget) || nominalTarget <= 0 || !tanggalValid(b.tenggat)) {
    return res.status(400).json({ success: false, message: 'Data target belum lengkap!' });
  }
  if (!Number.isFinite(terkumpul) || terkumpul < 0) {
    return res.status(400).json({ success: false, message: 'Nominal terkumpul tidak valid!' });
  }

  const [result] = await dbp.query(
    `INSERT INTO target_keuangan (user_id, jenis, nama_target, nominal_target, nominal_terkumpul, tenggat, keterangan, batasi_harian)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.userId, b.jenis, b.nama_target.trim(), nominalTarget, terkumpul, b.tenggat, b.keterangan || '', b.batasi_harian ? 1 : 0]
  );

  if (b.batasi_harian) {
    await dbp.query(
      `INSERT INTO limit_pengeluaran_harian (user_id, is_aktif, jumlah_limit, ambang_persen, notif_push)
       VALUES (?, 1, 100000, 80, 1) ON DUPLICATE KEY UPDATE is_aktif = 1`,
      [req.userId]
    );
  }
  catatLog(req.userId, 'Target Keuangan', `Buat Target ${b.jenis}`,
    `${b.nama_target} • Target ${rp(nominalTarget)} (Tenggat: ${b.tenggat})`);
  res.json({ success: true, message: 'Target keuangan berhasil disimpan!', target_id: result.insertId });
});

// Menambah nominal terkumpul pada target.
router.post('/:targetId/progres', async (req, res) => {
  const nominal = angka(req.body?.tambahan_nominal);
  if (!Number.isFinite(nominal) || nominal <= 0) {
    return res.status(400).json({ success: false, message: 'Nominal tambahan harus lebih dari Rp 0!' });
  }
  const [rows] = await dbp.query('SELECT nama_target FROM target_keuangan WHERE target_id = ? AND user_id = ?',
    [req.params.targetId, req.userId]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Target tidak ditemukan!' });

  await dbp.query(
    'UPDATE target_keuangan SET nominal_terkumpul = nominal_terkumpul + ? WHERE target_id = ? AND user_id = ?',
    [nominal, req.params.targetId, req.userId]
  );
  catatLog(req.userId, 'Target Keuangan', 'Tambah Progres Target', `${rows[0].nama_target} • +${rp(nominal)}`);
  res.json({ success: true, message: `Berhasil menambahkan progres sebesar ${rp(nominal)}!` });
});

router.put('/:targetId', async (req, res) => {
  const b = req.body ?? {};
  const nominalTarget = angka(b.nominal_target);
  const terkumpul = b.nominal_terkumpul === undefined ? 0 : angka(b.nominal_terkumpul);
  if (!b.jenis || typeof b.nama_target !== 'string' || !b.nama_target.trim()
      || !Number.isFinite(nominalTarget) || nominalTarget <= 0 || !tanggalValid(b.tenggat)
      || !Number.isFinite(terkumpul) || terkumpul < 0) {
    return res.status(400).json({ success: false, message: 'Data target tidak valid!' });
  }
  const [result] = await dbp.query(
    `UPDATE target_keuangan
        SET jenis = ?, nama_target = ?, nominal_target = ?, nominal_terkumpul = ?, tenggat = ?, keterangan = ?
      WHERE target_id = ? AND user_id = ?`,
    [b.jenis, b.nama_target.trim(), nominalTarget, terkumpul, b.tenggat, b.keterangan || '', req.params.targetId, req.userId]
  );
  if (result.affectedRows === 0) return res.status(404).json({ success: false, message: 'Target tidak ditemukan!' });
  catatLog(req.userId, 'Target Keuangan', 'Edit Target Keuangan', `${b.nama_target} (${b.jenis}) • ${rp(nominalTarget)}`);
  res.json({ success: true, message: 'Target keuangan berhasil diperbarui!' });
});

router.delete('/:targetId', async (req, res) => {
  const [rows] = await dbp.query('SELECT nama_target FROM target_keuangan WHERE target_id = ? AND user_id = ?',
    [req.params.targetId, req.userId]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Target tidak ditemukan!' });

  await dbp.query('DELETE FROM target_keuangan WHERE target_id = ? AND user_id = ?', [req.params.targetId, req.userId]);
  catatLog(req.userId, 'Target Keuangan', 'Hapus Target Keuangan', `Target "${rows[0].nama_target}" dihapus`);
  res.json({ success: true, message: 'Target keuangan berhasil dihapus!' });
});

module.exports = router;
