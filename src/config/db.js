// Koneksi MySQL berbasis pool. Semua konfigurasi dibaca dari file .env.
require('dotenv').config({ quiet: true });
const mysql = require('mysql2');

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  dateStrings: true,
  waitForConnections: true,
  connectionLimit: 10,
});

// Versi promise (async/await) dipakai oleh seluruh route dan service.
const dbp = pool.promise();

module.exports = { pool, dbp };
