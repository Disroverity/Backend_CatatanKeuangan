// Log aktivitas. Klien hanya bisa menulis/membaca log MILIKNYA sendiri (user dari token).
const express = require('express');
const { dbp } = require('../config/db');
const { catatLog } = require('../services/log.service');

const router = express.Router();
const potong = (v, max, fallback) => String(v ?? fallback).slice(0, max);

router.post('/', async (req, res) => {
  const { modul, aksi, detail } = req.body ?? {};
  await catatLog(req.userId, potong(modul, 50, 'Sistem'), potong(aksi, 100, 'Aktivitas'), potong(detail, 1000, ''));
  res.json({ success: true });
});

router.get('/', async (req, res) => {
  const [rows] = await dbp.query(
    `SELECT log_id, user_id, modul, aksi, detail,
            DATE_FORMAT(waktu_kejadian, '%d %b %Y - %H:%i:%s') AS waktu_format
       FROM activity_log WHERE user_id = ?
      ORDER BY waktu_kejadian DESC, log_id DESC LIMIT 150`,
    [req.userId]
  );
  res.json({ success: true, logs: rows });
});

module.exports = router;
