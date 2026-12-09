// Autentikasi berbasis JWT: token dibuat saat login, diverifikasi di setiap request terproteksi.
const jwt = require('jsonwebtoken');

function ambilSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET belum diatur di file .env');
  return secret;
}

// Membuat token untuk user. user_id disimpan sebagai "subject" token.
function buatToken(userId) {
  return jwt.sign({}, ambilSecret(), {
    subject: String(userId),
    algorithm: 'HS256',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
}

// Middleware: wajib membawa header "Authorization: Bearer <token>".
// Hasilnya: req.userId berisi ID user yang sah. Nilai userId dari URL/body TIDAK dipercaya lagi.
function authRequired(req, res, next) {
  const [skema, token] = (req.headers.authorization || '').split(' ');
  if (skema !== 'Bearer' || !token) {
    return res.status(401).json({ success: false, message: 'Sesi tidak valid. Silakan login kembali.' });
  }
  try {
    const payload = jwt.verify(token, ambilSecret(), { algorithms: ['HS256'] });
    req.userId = payload.sub;
    next();
  } catch (err) {
    const kadaluarsa = err.name === 'TokenExpiredError';
    return res.status(401).json({
      success: false,
      message: kadaluarsa ? 'Sesi telah berakhir. Silakan login kembali.' : 'Sesi tidak valid. Silakan login kembali.',
    });
  }
}

module.exports = { buatToken, authRequired };
