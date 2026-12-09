// Endpoint publik: registrasi dan login. Login mengembalikan token JWT.
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { dbp } = require('../config/db');
const { buatToken } = require('../middleware/auth');
const { catatLog } = require('../services/log.service');

const router = express.Router();

// Pembatas percobaan login/registrasi per IP (anti brute-force).
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_MAX) || 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' },
});

const generateUserId = () => `USR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

router.post('/register', limiter, async (req, res) => {
  const { nama_lengkap, username, password, email } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).json({ success: false, message: 'Username dan password wajib diisi!' });
  }
  if (password.length < 4) {
    return res.status(400).json({ success: false, message: 'Password minimal 4 karakter!' });
  }

  const uname = username.trim();
  const userId = generateUserId();
  const hashed = await bcrypt.hash(password, 10);
  const emailFix = typeof email === 'string' && email.trim() !== ''
    ? email.trim()
    : `${uname.toLowerCase().replace(/\s+/g, '')}@mail.com`;

  try {
    await dbp.query(
      'INSERT INTO user (user_id, nama_lengkap, username, email, password) VALUES (?, ?, ?, ?, ?)',
      [userId, nama_lengkap || uname, uname, emailFix, hashed]
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: 'Username sudah terdaftar!' });
    }
    throw err;
  }

  catatLog(userId, 'Autentikasi', 'Registrasi Akun Baru', `Username: ${uname} (${emailFix})`);
  res.json({ success: true, message: 'Registrasi berhasil!', user_id: userId });
});

router.post('/login', limiter, async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ success: false, message: 'Username dan password wajib diisi!' });
  }

  const [rows] = await dbp.query('SELECT * FROM user WHERE username = ? LIMIT 1', [username]);
  const user = rows[0];
  // Pesan sama untuk "user tidak ada" dan "password salah" agar tidak membocorkan daftar akun.
  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({ success: false, message: 'Username atau Password salah!' });
  }

  delete user.password;
  catatLog(user.user_id, 'Autentikasi', 'Login ke Aplikasi', `Pengguna "${user.username}" masuk ke sistem FinFlow`);
  res.json({ success: true, message: 'Login berhasil!', user, token: buatToken(user.user_id) });
});

module.exports = router;
