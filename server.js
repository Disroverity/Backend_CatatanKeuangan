// Titik masuk server: validasi konfigurasi, cek database, lalu mulai mendengarkan port.
require('dotenv').config({ quiet: true });
const app = require('./src/app');
const { dbp } = require('./src/config/db');

const PORT = process.env.PORT || 3000;

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('[CONFIG] JWT_SECRET wajib diisi di .env (minimal 32 karakter). Lihat README.');
  process.exit(1);
}

dbp.query('SELECT 1')
  .then(() => console.log(`[DATABASE] Terhubung ke MySQL (${process.env.DB_NAME})`))
  .catch((err) => console.error('[DATABASE] Gagal terhubung ke MySQL:', err.message));

app.listen(PORT, () => {
  console.log(`[SERVER] FinFlow API berjalan di http://localhost:${PORT}`);
});
