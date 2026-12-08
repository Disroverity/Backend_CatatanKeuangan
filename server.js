// Server backend Express.js untuk aplikasi catatan keuangan FinFlow.
require('dotenv').config();
const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;

// Mengaktifkan CORS agar aplikasi klien dapat mengakses API lintas origin.
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());

// Memparsing body permintaan masuk berformat JSON.
app.use(express.json());

// Membuat koneksi ke database MySQL catatan_keuangan_db.
const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  dateStrings: true,
  waitForConnections: true,
  connectionLimit: 10
});
const dbp = db.promise(); // versi async/await untuk kode baru

// Menjalankan koneksi awal ke database dan mencetak statusnya ke konsol.
db.query('SELECT 1', (err) => {
  console.log(err
    ? `[DATABASE] Gagal terhubung ke MySQL: ${err.message}`
    : `[DATABASE] Terhubung ke MySQL (${process.env.DB_NAME})`);
});

// Menghasilkan ID pengguna unik berformat USR-XXXXXX.
function generateUserId() {
  const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `USR-${randomHex}`;
}

// Menyimpan catatan aktivitas pengguna ke tabel activity_log.
function catatLogAktivitas(userId, modul, aksi, detail = '') {
  if (!userId) return;
  const sql = `INSERT INTO activity_log (user_id, modul, aksi, detail) VALUES (?, ?, ?, ?)`;
  db.query(sql, [userId, modul, aksi, detail], (err) => {
    if (err) {
      console.error('[LOGGING] Gagal mencatat aktivitas:', err.message);
    }
  });
}

// Konfigurasi per jenis. Nama tabel/kolom hanya dari whitelist ini, tidak pernah dari input user.
const JENIS = {
  Pemasukan:   { tabel: 'pemasukan',   kolomId: 'pemasukan_id',   kolomTotal: 'total_pemasukan',   operasi: '+', kategoriDefault: 'Pemasukan' },
  Pengeluaran: { tabel: 'pengeluaran', kolomId: 'pengeluaran_id', kolomTotal: 'total_pengeluaran', operasi: '-', kategoriDefault: 'Lainnya' },
};
const normalisasiJenis = (j) => (j === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran');

// Hitung ulang total & saldo satu catatan dari data transaksi (sumber kebenaran).
async function sinkronkanSaldo(conn, catatanId) {
  await conn.query(`
    UPDATE catatan_keuangan c SET
      total_pemasukan   = COALESCE((SELECT SUM(jumlah) FROM pemasukan   WHERE catatan_id = c.catatan_id), 0),
      total_pengeluaran = COALESCE((SELECT SUM(jumlah) FROM pengeluaran WHERE catatan_id = c.catatan_id), 0),
      saldo = COALESCE((SELECT SUM(jumlah) FROM pemasukan   WHERE catatan_id = c.catatan_id), 0)
            - COALESCE((SELECT SUM(jumlah) FROM pengeluaran WHERE catatan_id = c.catatan_id), 0)
    WHERE c.catatan_id = ?`, [catatanId]);
}

async function ambilAtauBuatCatatanId(conn, userId) {
  const [rows] = await conn.query('SELECT catatan_id FROM catatan_keuangan WHERE user_id = ?', [userId]);
  if (rows.length) return rows[0].catatan_id;
  const [r] = await conn.query(
    'INSERT INTO catatan_keuangan (user_id, total_pemasukan, total_pengeluaran, saldo) VALUES (?, 0, 0, 0)', [userId]);
  return r.insertId;
}

// Satu-satunya tempat "tambah transaksi + update saldo", atomik (semua berhasil atau batal).
async function tambahTransaksi({ userId, jenis, namaCatatan, jumlah, kategori, tanggal, deskripsi }) {
  const namaJenis = normalisasiJenis(jenis);
  const cfg = JENIS[namaJenis];
  const kategoriFix = kategori || cfg.kategoriDefault;
  const conn = await dbp.getConnection();
  try {
    await conn.beginTransaction();
    const catatanId = await ambilAtauBuatCatatanId(conn, userId);
    const [ins] = await conn.query(
      `INSERT INTO ${cfg.tabel} (catatan_id, jumlah, kategori, date, deskripsi, nama_catatan) VALUES (?, ?, ?, ?, ?, ?)`,
      [catatanId, jumlah, kategoriFix, tanggal, deskripsi || '', namaCatatan]);
    await conn.query(
      `UPDATE catatan_keuangan SET ${cfg.kolomTotal} = ${cfg.kolomTotal} + ?, saldo = saldo ${cfg.operasi} ? WHERE catatan_id = ?`,
      [jumlah, jumlah, catatanId]);
    await conn.commit();
    return { id: ins.insertId, jenis: namaJenis, kategori: kategoriFix };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// ======================================================
// 1. ENDPOINT AUTENTIKASI (USE CASE 1: REGISTER & LOGIN)
// ======================================================

// Mendaftarkan akun pengguna baru dengan password ter-hash bcrypt.
app.post('/api/register', async (req, res) => {
  const { nama_lengkap, username, password, email } = req.body;

  if (!username || !password) {
    return res.status(400).json({ success: false, message: 'Username dan password wajib diisi!' });
  }

  try {
    const newUserId = generateUserId();
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const defaultEmail = email && email.trim() !== ''
      ? email.trim()
      : `${username.toLowerCase().replace(/\s+/g, '')}@mail.com`;

    const sql = 'INSERT INTO user (user_id, nama_lengkap, username, email, password) VALUES (?, ?, ?, ?, ?)';
    db.query(sql, [newUserId, nama_lengkap || username, username, defaultEmail, hashedPassword], (err) => {
      if (err) {
        console.error('[REGISTER] Error:', err.message);
        return res.status(400).json({ success: false, message: 'Username sudah terdaftar atau gagal disimpan!' });
      }

      catatLogAktivitas(
        newUserId,
        'Autentikasi',
        'Registrasi Akun Baru',
        `Username: ${username} (${defaultEmail})`
      );

      res.json({ success: true, message: 'Registrasi berhasil!', user_id: newUserId });
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Gagal memproses enkripsi password.' });
  }
});

// Memverifikasi kredensial login pengguna dan mengembalikan data profil.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.' }
});

// Memverifikasi kredensial login pengguna dan mengembalikan data profil.
app.post('/api/login', loginLimiter, (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ success: false, message: 'Username dan password wajib diisi!' });
  }

  db.query('SELECT * FROM user WHERE username = ? LIMIT 1', [username], async (err, results) => {
    if (err) {
      console.error('[LOGIN]', err.message);
      return res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server.' });
    }
    if (results.length === 0) {
      return res.status(401).json({ success: false, message: 'Username atau Password salah!' });
    }
    try {
      const user = results[0];
      if (!(await bcrypt.compare(password, user.password))) {
        return res.status(401).json({ success: false, message: 'Username atau Password salah!' });
      }
      delete user.password;
      catatLogAktivitas(user.user_id, 'Autentikasi', 'Login ke Aplikasi',
        `Pengguna "${user.username}" masuk ke sistem FinFlow`);
      res.json({ success: true, message: 'Login berhasil!', user });
    } catch (e) {
      console.error('[LOGIN]', e);
      res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server.' });
    }
  });
});

// =================================================================
// 2. ENDPOINT CATATAN KEUANGAN (USE CASE 2: TAMPIL & TAMBAH TRANSAKSI)
// =================================================================

// Mengambil gabungan riwayat pemasukan dan pengeluaran milik pengguna.
app.get('/api/transaksi/:userId', (req, res) => {
  const { userId } = req.params;

  const sql = `
    SELECT p.pemasukan_id AS id, p.nama_catatan, 'Pemasukan' AS jenis, 
           p.kategori, p.jumlah, DATE_FORMAT(p.date, '%Y-%m-%d') AS tanggal, 
           p.deskripsi, p.created_at 
    FROM pemasukan p
    JOIN catatan_keuangan c ON p.catatan_id = c.catatan_id
    WHERE c.user_id = ?
    UNION ALL
    SELECT g.pengeluaran_id AS id, g.nama_catatan, 'Pengeluaran' AS jenis, 
           g.kategori, g.jumlah, DATE_FORMAT(g.date, '%Y-%m-%d') AS tanggal, 
           g.deskripsi, g.created_at 
    FROM pengeluaran g
    JOIN catatan_keuangan c ON g.catatan_id = c.catatan_id
    WHERE c.user_id = ?
    ORDER BY tanggal DESC, created_at DESC, id DESC
  `;

  db.query(sql, [userId, userId], (err, results) => {
    if (err) {
      console.error('[TRANSAKSI] Error ambil data:', err.message);
      return res.status(500).json({ success: false, message: err.message });
    }
    res.json({ success: true, data: results });
  });
});


// Menyimpan transaksi pemasukan atau pengeluaran baru dan memperbarui saldo.
app.post('/api/transaksi', async (req, res) => {
  const { user_id, jenis, nama_catatan, kategori, tanggal, deskripsi } = req.body ?? {};
  const jumlah = Number(req.body?.jumlah);
  if (!user_id || !nama_catatan?.trim() || !tanggal || !Number.isFinite(jumlah) || jumlah <= 0) {
    return res.status(400).json({ success: false, message: 'Data transaksi tidak valid!' });
  }

  const hasil = await tambahTransaksi({
    userId: user_id, jenis, namaCatatan: nama_catatan, jumlah, kategori, tanggal, deskripsi
  });

  catatLogAktivitas(user_id, 'Catatan Keuangan', `Tambah Transaksi ${hasil.jenis}`,
    `${nama_catatan} - Rp ${jumlah.toLocaleString('id-ID')} (${hasil.kategori})`);

  res.json({ success: true, message: `${hasil.jenis} berhasil disimpan!`, id: hasil.id });
});

// ================================================
// 3. ENDPOINT EDIT & HAPUS TRANSAKSI (USE CASE 2 PART 3)
// ================================================

// Memperbarui data transaksi dan mencatat perbandingan nilai lama serta baru ke log.
// Memperbarui transaksi (termasuk ganti jenis), menyinkronkan saldo, dan mencatat log.
app.put('/api/transaksi/:id', async (req, res) => {
  const { id } = req.params;
  const { user_id, nama_catatan, kategori, deskripsi } = req.body ?? {};
  const jenisLama = normalisasiJenis(req.body?.jenis_lama || req.body?.jenis || req.query.jenis);
  const jenisBaru = normalisasiJenis(req.body?.jenis_baru || req.body?.jenis || jenisLama);
  const tanggal = req.body?.date || req.body?.tanggal;
  const jumlah = Number(req.body?.jumlah);

  if (!user_id || !nama_catatan?.trim() || !tanggal || !Number.isFinite(jumlah) || jumlah <= 0) {
    return res.status(400).json({ success: false, message: 'Data transaksi tidak valid!' });
  }

  const lama = JENIS[jenisLama];
  const baru = JENIS[jenisBaru];
  const kategoriFix = kategori || baru.kategoriDefault;
  const deskripsiFix = deskripsi ?? '';

  const conn = await dbp.getConnection();
  try {
    await conn.beginTransaction();

    // Ambil data lama sekaligus pastikan transaksi ini milik user yang meminta.
    const [rows] = await conn.query(
      `SELECT t.catatan_id, t.nama_catatan, t.jumlah
         FROM ${lama.tabel} t
         JOIN catatan_keuangan c ON c.catatan_id = t.catatan_id
        WHERE t.${lama.kolomId} = ? AND c.user_id = ? FOR UPDATE`, [id, user_id]);
    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan!' });
    }
    const dataLama = rows[0];

    if (jenisLama === jenisBaru) {
      await conn.query(
        `UPDATE ${lama.tabel} SET nama_catatan = ?, kategori = ?, jumlah = ?, date = ?, deskripsi = ? WHERE ${lama.kolomId} = ?`,
        [nama_catatan, kategoriFix, jumlah, tanggal, deskripsiFix, id]);
    } else {
      await conn.query(`DELETE FROM ${lama.tabel} WHERE ${lama.kolomId} = ?`, [id]);
      await conn.query(
        `INSERT INTO ${baru.tabel} (catatan_id, jumlah, kategori, date, deskripsi, nama_catatan) VALUES (?, ?, ?, ?, ?, ?)`,
        [dataLama.catatan_id, jumlah, kategoriFix, tanggal, deskripsiFix, nama_catatan]);
    }

    await sinkronkanSaldo(conn, dataLama.catatan_id);
    await conn.commit();

    catatLogAktivitas(user_id, 'Catatan Keuangan', `Edit Transaksi (${jenisBaru})`,
      `"${dataLama.nama_catatan}" (Rp ${Number(dataLama.jumlah).toLocaleString('id-ID')}) -> "${nama_catatan}" (Rp ${jumlah.toLocaleString('id-ID')})`);

    res.json({ success: true, message: 'Transaksi berhasil diperbarui!' });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
});

// Menghapus transaksi, menyesuaikan saldo catatan keuangan, dan mencatat log penghapusan.
app.delete('/api/transaksi/:id', (req, res) => {
  const { id } = req.params;
  const { jenis, userId } = req.query;
  const tabel = jenis === 'Pemasukan' ? 'pemasukan' : 'pengeluaran';
  const kolomId = jenis === 'Pemasukan' ? 'pemasukan_id' : 'pengeluaran_id';

  db.query(
    `SELECT catatan_id, nama_catatan, jumlah FROM ${tabel} WHERE ${kolomId} = ?`,
    [id],
    (errOld, oldRows) => {
      if (errOld) {
        return res.status(500).json({ success: false, message: errOld.message });
      }

      const dataLama = oldRows && oldRows.length > 0 ? oldRows[0] : null;

      db.query(`DELETE FROM ${tabel} WHERE ${kolomId} = ?`, [id], (err) => {
        if (err) {
          return res.status(500).json({ success: false, message: err.message });
        }

        if (dataLama) {
          const nominalHapus = Number(dataLama.jumlah) || 0;
          const sqlSaldo = jenis === 'Pemasukan'
            ? 'UPDATE catatan_keuangan SET total_pemasukan = GREATEST(0, total_pemasukan - ?), saldo = saldo - ? WHERE catatan_id = ?'
            : 'UPDATE catatan_keuangan SET total_pengeluaran = GREATEST(0, total_pengeluaran - ?), saldo = saldo + ? WHERE catatan_id = ?';

          db.query(sqlSaldo, [nominalHapus, nominalHapus, dataLama.catatan_id]);
        }

        const infoHapus = dataLama
          ? `Menghapus "${dataLama.nama_catatan}" senilai Rp ${Number(dataLama.jumlah).toLocaleString('id-ID')}`
          : `Menghapus transaksi ID: ${id}`;

        catatLogAktivitas(
          userId,
          'Catatan Keuangan',
          `Hapus Transaksi (${jenis || 'Transaksi'})`,
          infoHapus
        );

        res.json({ success: true, message: 'Transaksi berhasil dihapus!' });
      });
    }
  );
});

// ================================================
// 4. ENDPOINT PRESET / INPUT CEPAT (USE CASE 2 PART 2)
// ================================================

// Mengambil seluruh daftar preset milik pengguna.
app.get('/api/preset/:userId', (req, res) => {
  const { userId } = req.params;
  const sql = 'SELECT * FROM preset WHERE user_id = ? ORDER BY preset_id DESC';
  db.query(sql, [userId], (err, results) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true, data: results });
  });
});

// Menyimpan preset transaksi baru untuk input cepat.
app.post('/api/preset', (req, res) => {
  const { user_id, jenis, nama_catatan, jumlah, kategori, deskripsi } = req.body;
  const jumlahNum = parseFloat(jumlah) || 0;
  const sql = 'INSERT INTO preset (user_id, jenis, jumlah, kategori, deskripsi, nama_catatan) VALUES (?, ?, ?, ?, ?, ?)';

  db.query(sql, [user_id, jenis || 'Pengeluaran', jumlahNum, kategori || 'Lainnya', deskripsi || '', nama_catatan], (err, result) => {
    if (err) return res.status(500).json({ success: false, message: err.message });

    catatLogAktivitas(
      user_id,
      'Preset Cepat',
      'Tambah Preset Baru',
      `${nama_catatan} (${jenis || 'Pengeluaran'}) • Rp ${jumlahNum.toLocaleString('id-ID')}`
    );

    res.json({ success: true, message: 'Preset berhasil disimpan!', id: result.insertId });
  });
});

// Menyimpan preset transaksi baru untuk input cepat.
app.post('/api/preset/quick-input', async (req, res) => {
  const { preset_id } = req.body ?? {};
  const [rows] = await dbp.query('SELECT * FROM preset WHERE preset_id = ?', [preset_id]);
  if (rows.length === 0) {
    return res.status(404).json({ success: false, message: 'Preset tidak ditemukan!' });
  }

  const p = rows[0];
  const jumlah = parseFloat(p.jumlah) || 0;
  const tanggal = new Date().toLocaleDateString('en-CA');

  const hasil = await tambahTransaksi({
    userId: p.user_id, jenis: p.jenis, namaCatatan: p.nama_catatan,
    jumlah, kategori: p.kategori, tanggal, deskripsi: p.deskripsi
  });

  catatLogAktivitas(p.user_id, 'Preset Cepat', `Eksekusi Input Cepat (${hasil.jenis})`,
    `${p.nama_catatan} • Rp ${jumlah.toLocaleString('id-ID')}`);

  res.json({
    success: true,
    message: `Input cepat "${p.nama_catatan}" berhasil dicatat!`,
    data: {
      id: hasil.id, nama_catatan: p.nama_catatan, jenis: hasil.jenis,
      kategori: hasil.kategori, jumlah, tanggal, deskripsi: p.deskripsi || ''
    }
  });
});

// Memperbarui data preset yang sudah ada.
app.put('/api/preset/:presetId', (req, res) => {
  const { presetId } = req.params;
  const { jenis, nama_catatan, jumlah, deskripsi } = req.body;
  const jumlahNum = parseFloat(jumlah) || 0;

  db.query('SELECT user_id FROM preset WHERE preset_id = ?', [presetId], (errSel, rows) => {
    const ownerId = rows && rows.length > 0 ? rows[0].user_id : null;
    const sql = 'UPDATE preset SET jenis = ?, nama_catatan = ?, jumlah = ?, deskripsi = ? WHERE preset_id = ?';

    db.query(sql, [jenis, nama_catatan, jumlahNum, deskripsi, presetId], (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      catatLogAktivitas(
        ownerId,
        'Preset Cepat',
        'Edit Preset Cepat',
        `${nama_catatan} (${jenis}) • Rp ${jumlahNum.toLocaleString('id-ID')}`
      );

      res.json({ success: true, message: 'Preset berhasil diperbarui!' });
    });
  });
});

// Menghapus preset berdasarkan ID dan mencatat aktivitasnya.
app.delete('/api/preset/:presetId', (req, res) => {
  const { presetId } = req.params;

  db.query('SELECT user_id, nama_catatan FROM preset WHERE preset_id = ?', [presetId], (errSel, rows) => {
    const ownerId = rows && rows.length > 0 ? rows[0].user_id : null;
    const namaPreset = rows && rows.length > 0 ? rows[0].nama_catatan : `Preset #${presetId}`;

    db.query('DELETE FROM preset WHERE preset_id = ?', [presetId], (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      catatLogAktivitas(
        ownerId,
        'Preset Cepat',
        'Hapus Preset Cepat',
        `Preset "${namaPreset}" dihapus`
      );

      res.json({ success: true, message: 'Preset berhasil dihapus!' });
    });
  });
});

// ====================================================
// 5. ENDPOINT INFORMASI KEUANGAN & GRAFIK (USE CASE 3)
// ====================================================

// Menghitung ringkasan keuangan, rekap kategori pengeluaran, dan daftar transaksi per rentang tanggal.
app.get('/api/laporan/:userId', (req, res) => {
  const { userId } = req.params;
  const { startDate, endDate } = req.query;

  let filterDateSql = '';
  if (startDate && endDate) {
    filterDateSql = ' AND DATE(date) BETWEEN ? AND ?';
  }

  const sql = `
    SELECT p.pemasukan_id AS id, p.nama_catatan, 'Pemasukan' AS jenis,
           p.kategori, p.jumlah, DATE_FORMAT(p.date, '%Y-%m-%d') AS tanggal,
           p.deskripsi
    FROM pemasukan p
    JOIN catatan_keuangan c ON p.catatan_id = c.catatan_id
    WHERE c.user_id = ? ${filterDateSql}
    UNION ALL
    SELECT g.pengeluaran_id AS id, g.nama_catatan, 'Pengeluaran' AS jenis,
           g.kategori, g.jumlah, DATE_FORMAT(g.date, '%Y-%m-%d') AS tanggal,
           g.deskripsi
    FROM pengeluaran g
    JOIN catatan_keuangan c ON g.catatan_id = c.catatan_id
    WHERE c.user_id = ? ${filterDateSql}
    ORDER BY tanggal DESC, id DESC
  `;

  const queryParams = startDate && endDate
    ? [userId, startDate, endDate, userId, startDate, endDate]
    : [userId, userId];

  db.query(sql, queryParams, (err, rows) => {
    if (err) {
      console.error('[LAPORAN] Error ambil laporan:', err.message);
      return res.status(500).json({ success: false, message: err.message });
    }

    let totalPemasukan = 0;
    let totalPengeluaran = 0;
    const kategoriMap = {};

    rows.forEach((item) => {
      const nom = parseFloat(item.jumlah) || 0;
      if (item.jenis === 'Pemasukan') {
        totalPemasukan += nom;
      } else {
        totalPengeluaran += nom;
        const kat = item.kategori || 'Lainnya';
        kategoriMap[kat] = (kategoriMap[kat] || 0) + nom;
      }
    });

    res.json({
      success: true,
      ringkasan: {
        total_pemasukan: totalPemasukan,
        total_pengeluaran: totalPengeluaran,
        saldo: totalPemasukan - totalPengeluaran,
      },
      kategori_pengeluaran: kategoriMap,
      transaksi: rows,
    });
  });
});

// =========================================================
// 6. ENDPOINT TARGET KEUANGAN & LIMIT HARIAN (USE CASE 4)
// =========================================================

// Mengambil daftar target, pengaturan limit harian, dan total pengeluaran hari ini.
app.get('/api/target/:userId', (req, res) => {
  const { userId } = req.params;

  const sqlTarget = `
    SELECT target_id, user_id, jenis, nama_target, nominal_target, nominal_terkumpul,
           DATE_FORMAT(tenggat, '%Y-%m-%d') AS tenggat, keterangan, batasi_harian
    FROM target_keuangan
    WHERE user_id = ?
    ORDER BY tenggat ASC, target_id DESC
  `;
  const sqlLimit = `SELECT * FROM limit_pengeluaran_harian WHERE user_id = ? LIMIT 1`;
  const sqlPengeluaranHariIni = `
    SELECT COALESCE(SUM(g.jumlah), 0) AS total_hari_ini
    FROM pengeluaran g
    JOIN catatan_keuangan c ON g.catatan_id = c.catatan_id
    WHERE c.user_id = ? AND DATE(g.date) = CURDATE()
  `;

  db.query(sqlTarget, [userId], (errTarget, targets) => {
    if (errTarget) return res.status(500).json({ success: false, message: errTarget.message });

    db.query(sqlLimit, [userId], (errLimit, limits) => {
      if (errLimit) return res.status(500).json({ success: false, message: errLimit.message });

      db.query(sqlPengeluaranHariIni, [userId], (errHari, hariRows) => {
        if (errHari) return res.status(500).json({ success: false, message: errHari.message });

        const limitData = limits.length > 0
          ? limits[0]
          : { is_aktif: 0, jumlah_limit: 100000, ambang_persen: 80, notif_push: 1 };

        res.json({
          success: true,
          targets,
          limit_harian: limitData,
          pengeluaran_hari_ini: parseFloat(hariRows[0]?.total_hari_ini || 0),
        });
      });
    });
  });
});

// Menambahkan target keuangan baru dan mengaktifkan limit harian bila diminta.
app.post('/api/target', (req, res) => {
  const { user_id, jenis, nama_target, nominal_target, nominal_terkumpul, tenggat, keterangan, batasi_harian } = req.body;
  const nomTarget = parseFloat(nominal_target) || 0;
  const nomTerkumpul = parseFloat(nominal_terkumpul) || 0;

  if (!user_id || !jenis || !nama_target || nomTarget <= 0 || !tenggat) {
    return res.status(400).json({ success: false, message: 'Data target belum lengkap!' });
  }

  const sql = `
    INSERT INTO target_keuangan
    (user_id, jenis, nama_target, nominal_target, nominal_terkumpul, tenggat, keterangan, batasi_harian)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `;

  db.query(
    sql,
    [user_id, jenis, nama_target, nomTarget, nomTerkumpul, tenggat, keterangan || '', batasi_harian ? 1 : 0],
    (err, result) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      if (batasi_harian) {
        const sqlActivateLimit = `
          INSERT INTO limit_pengeluaran_harian (user_id, is_aktif, jumlah_limit, ambang_persen, notif_push)
          VALUES (?, 1, 100000, 80, 1)
          ON DUPLICATE KEY UPDATE is_aktif = 1
        `;
        db.query(sqlActivateLimit, [user_id]);
      }

      catatLogAktivitas(
        user_id,
        'Target Keuangan',
        `Buat Target ${jenis}`,
        `${nama_target} • Target Rp ${nomTarget.toLocaleString('id-ID')} (Tenggat: ${tenggat})`
      );

      res.json({
        success: true,
        message: 'Target keuangan berhasil disimpan!',
        target_id: result.insertId,
      });
    }
  );
});

// Menambahkan nominal progres terkumpul pada target keuangan tertentu.
app.post('/api/target/:targetId/progres', (req, res) => {
  const { targetId } = req.params;
  const { tambahan_nominal } = req.body;

  const nominalVal = parseFloat(tambahan_nominal);
  if (!nominalVal || nominalVal <= 0) {
    return res.status(400).json({
      success: false,
      message: 'Nominal tambahan harus lebih dari Rp 0!',
    });
  }

  db.query('SELECT user_id, nama_target, jenis FROM target_keuangan WHERE target_id = ?', [targetId], (errSel, rows) => {
    const ownerId = rows && rows.length > 0 ? rows[0].user_id : null;
    const namaTarget = rows && rows.length > 0 ? rows[0].nama_target : `Target #${targetId}`;

    const sql = `UPDATE target_keuangan SET nominal_terkumpul = nominal_terkumpul + ? WHERE target_id = ?`;
    db.query(sql, [nominalVal, targetId], (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      catatLogAktivitas(
        ownerId,
        'Target Keuangan',
        'Tambah Progres Target',
        `${namaTarget} • +Rp ${nominalVal.toLocaleString('id-ID')}`
      );

      res.json({
        success: true,
        message: `Berhasil menambahkan progres sebesar Rp ${nominalVal.toLocaleString('id-ID')}!`,
      });
    });
  });
});

// Memperbarui detail target keuangan yang sudah ada.
app.put('/api/target/:targetId', (req, res) => {
  const { targetId } = req.params;
  const { jenis, nama_target, nominal_target, nominal_terkumpul, tenggat, keterangan } = req.body;
  const nomTarget = parseFloat(nominal_target) || 0;

  db.query('SELECT user_id FROM target_keuangan WHERE target_id = ?', [targetId], (errSel, rows) => {
    const ownerId = rows && rows.length > 0 ? rows[0].user_id : null;

    const sql = `
      UPDATE target_keuangan
      SET jenis = ?, nama_target = ?, nominal_target = ?, nominal_terkumpul = ?, tenggat = ?, keterangan = ?
      WHERE target_id = ?
    `;

    db.query(
      sql,
      [jenis, nama_target, nomTarget, nominal_terkumpul || 0, tenggat, keterangan || '', targetId],
      (err) => {
        if (err) return res.status(500).json({ success: false, message: err.message });

        catatLogAktivitas(
          ownerId,
          'Target Keuangan',
          'Edit Target Keuangan',
          `${nama_target} (${jenis}) • Rp ${nomTarget.toLocaleString('id-ID')}`
        );

        res.json({ success: true, message: 'Target keuangan berhasil diperbarui!' });
      }
    );
  });
});

// Menghapus target keuangan berdasarkan ID.
app.delete('/api/target/:targetId', (req, res) => {
  const { targetId } = req.params;

  db.query('SELECT user_id, nama_target FROM target_keuangan WHERE target_id = ?', [targetId], (errSel, rows) => {
    const ownerId = rows && rows.length > 0 ? rows[0].user_id : null;
    const namaTarget = rows && rows.length > 0 ? rows[0].nama_target : `Target #${targetId}`;

    db.query('DELETE FROM target_keuangan WHERE target_id = ?', [targetId], (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      catatLogAktivitas(
        ownerId,
        'Target Keuangan',
        'Hapus Target Keuangan',
        `Target "${namaTarget}" dihapus`
      );

      res.json({ success: true, message: 'Target keuangan berhasil dihapus!' });
    });
  });
});

// Menyimpan atau memperbarui pengaturan limit pengeluaran harian pengguna.
app.post('/api/limit-harian', (req, res) => {
  const { user_id, is_aktif, jumlah_limit, ambang_persen, notif_push } = req.body;
  const limitNum = parseFloat(jumlah_limit) || 100000; // Batas maksimum pengeluaran dalam rupiah per hari (default Rp 100.000).
  const ambangNum = parseInt(ambang_persen, 10) || 80; // Persentase pemicu peringatan dari total limit harian, bukan nominal rupiah (default 80%).

  const sql = `
    INSERT INTO limit_pengeluaran_harian (user_id, is_aktif, jumlah_limit, ambang_persen, notif_push)
    VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      is_aktif = VALUES(is_aktif),
      jumlah_limit = VALUES(jumlah_limit),
      ambang_persen = VALUES(ambang_persen),
      notif_push = VALUES(notif_push)
  `;

  db.query(
    sql,
    [user_id, is_aktif ? 1 : 0, limitNum, ambangNum, notif_push ? 1 : 0],
    (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      catatLogAktivitas(
        user_id,
        'Target Keuangan',
        'Pengaturan Limit Harian',
        is_aktif
          ? `Aktif • Batas Rp ${limitNum.toLocaleString('id-ID')} (Ambang ${ambangNum}%)`
          : 'Limit pengeluaran harian dinonaktifkan'
      );

      res.json({ success: true, message: 'Pengaturan limit pengeluaran harian disimpan!' });
    }
  );
});

// ==========================================
// 7. ENDPOINT MENGELOLA PROFIL (USE CASE 5)
// ==========================================

// Mengambil data profil pengguna beserta fallback email bawaan.
app.get('/api/profil/:userId', (req, res) => {
  const { userId } = req.params;

  db.query('SELECT * FROM user WHERE user_id = ? LIMIT 1', [userId], (err, rows) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    }

    const u = rows[0];
    const username = u.username || 'user';
    const defaultEmail = `${username.toLowerCase().replace(/\s+/g, '')}@mail.com`;

    res.json({
      success: true,
      profil: {
        user_id: u.user_id,
        username: username,
        nama_lengkap: u.nama_lengkap && u.nama_lengkap.trim() !== '' ? u.nama_lengkap : username,
        email: u.email && u.email.trim() !== '' ? u.email : defaultEmail,
        no_telp: u.no_telp || '',
        foto_profil: u.foto_profil || 'avatar_1',
        notif_aktif: u.notif_aktif !== undefined ? u.notif_aktif : 1,
      },
    });
  });
});

// Memperbarui informasi profil pengguna setelah validasi wajib dan format email.
app.put('/api/profil/:userId', (req, res) => {
  const { userId } = req.params;
  const { nama_lengkap, email, no_telp, foto_profil } = req.body;

  if (!nama_lengkap || nama_lengkap.trim() === '' || !email || email.trim() === '') {
    return res.status(400).json({ success: false, message: 'Data profil tidak boleh kosong' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email.trim())) {
    return res.status(400).json({ success: false, message: 'Format email tidak valid' });
  }

  const sql = `
    UPDATE user
    SET nama_lengkap = ?, email = ?, no_telp = ?, foto_profil = ?
    WHERE user_id = ?
  `;

  db.query(
    sql,
    [nama_lengkap.trim(), email.trim(), (no_telp || '').trim(), foto_profil || 'avatar_1', userId],
    (err) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      catatLogAktivitas(
        userId,
        'Profil',
        'Memperbarui Data Profil',
        `Nama: ${nama_lengkap.trim()} • Email: ${email.trim()}`
      );

      res.json({ success: true, message: 'Profil berhasil diperbarui!' });
    }
  );
});

// Memverifikasi password lama dan menyimpan hash password baru pengguna.
app.put('/api/profil/:userId/password', (req, res) => {
  const { userId } = req.params;
  const { password_lama, password_baru, konfirmasi_password } = req.body;

  if (!password_lama || !password_baru || !konfirmasi_password) {
    return res.status(400).json({ success: false, message: 'Data password tidak boleh kosong'});
  }

  if (password_baru !== konfirmasi_password || password_baru.length < 4) {
    return res.status(400).json({ success: false, message: 'Password baru minimal 4 karakter dan harus sama dengan konfirmasi'});
  }

  db.query('SELECT password FROM user WHERE user_id = ? LIMIT 1', [userId], async (err, rows) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });

    const currentPasswordHash = rows[0].password;
    const isMatch = await bcrypt.compare(password_lama, currentPasswordHash);

    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Password lama salah' });
    }

    const salt = await bcrypt.genSalt(10);
    const newHashedPassword = await bcrypt.hash(password_baru, salt);

    db.query('UPDATE user SET password = ? WHERE user_id = ?', [newHashedPassword, userId], (errUpd) => {
      if (errUpd) return res.status(500).json({ success: false, message: errUpd.message });

      catatLogAktivitas(
        userId,
        'Profil',
        'Mengubah Password Akun',
        'Kata sandi akun berhasil diperbarui'
      );

      res.json({ success: true, message: 'Password berhasil diubah!' });
    });
  });
});

// Menyimpan status aktif atau nonaktif notifikasi akun pengguna.
app.put('/api/profil/:userId/notifikasi', (req, res) => {
  const { userId } = req.params;
  const { notif_aktif } = req.body;
  const val = notif_aktif ? 1 : 0;

  db.query('UPDATE user SET notif_aktif = ? WHERE user_id = ?', [val, userId], (err) => {
    if (err) return res.status(500).json({ success: false, message: err.message });

    catatLogAktivitas(
      userId,
      'Profil',
      'Mengubah Preferensi Notifikasi',
      val === 1 ? 'Notifikasi aplikasi diaktifkan' : 'Notifikasi aplikasi dinonaktifkan'
    );

    res.json({ success: true, message: 'Pengaturan notifikasi disimpan!' });
  });
});

// =======================================================
// 8. ENDPOINT LOGGING AKTIVITAS PENGGUNA (REAL-TIME PER DETIK)
// =======================================================

// Menerima catatan log aktivitas dari sisi klien seperti ekspor atau logout.
app.post('/api/logs', (req, res) => {
  const { user_id, modul, aksi, detail } = req.body;
  catatLogAktivitas(user_id, modul || 'Sistem', aksi || 'Aktivitas', detail || '');
  res.json({ success: true });
});

// Mengambil riwayat log aktivitas pengguna terbaru hingga 150 baris.
app.get('/api/logs/:userId', (req, res) => {
  const { userId } = req.params;
  const sql = `
    SELECT log_id, user_id, modul, aksi, detail,
           DATE_FORMAT(waktu_kejadian, '%d %b %Y - %H:%i:%s') AS waktu_format
    FROM activity_log
    WHERE user_id = ?
    ORDER BY waktu_kejadian DESC, log_id DESC
    LIMIT 150
  `;

  db.query(sql, [userId], (err, rows) => {
    if (err) return res.status(500).json({ success: false, message: err.message });
    res.json({ success: true, logs: rows });
  });
});

// Penangkap error global (Express 5 meneruskan error dari handler async ke sini).
app.use((err, req, res, next) => {
  console.error('[ERROR]', err);
  res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server.' });
});

// ==========================
// MENJALANKAN SERVER EXPRESS
// ==========================
app.listen(PORT, () => {
  console.log(`[SERVER] FinFlow API Server berjalan di http://localhost:${PORT}`);
});