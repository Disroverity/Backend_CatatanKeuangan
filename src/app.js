// Merakit aplikasi Express. Diekspor TANPA listen() agar mudah diuji dengan supertest.
const express = require('express');
const cors = require('cors');
const { authRequired } = require('./middleware/auth');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();

app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json());

// Publik
app.use('/api', require('./routes/auth.routes'));

// Terproteksi JWT: user diambil dari token (req.userId), bukan dari URL/body.
app.use('/api/transaksi', authRequired, require('./routes/transaksi.routes'));
app.use('/api/preset', authRequired, require('./routes/preset.routes'));
app.use('/api/laporan', authRequired, require('./routes/laporan.routes'));
app.use('/api/target', authRequired, require('./routes/target.routes'));
app.use('/api/limit-harian', authRequired, require('./routes/limit.routes'));
app.use('/api/profil', authRequired, require('./routes/profil.routes'));
app.use('/api/logs', authRequired, require('./routes/logs.routes'));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
