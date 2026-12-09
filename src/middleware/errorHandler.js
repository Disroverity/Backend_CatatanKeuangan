// Penangkap error global. Express 5 meneruskan error dari handler async ke sini.
function notFound(req, res) {
  res.status(404).json({ success: false, message: 'Endpoint tidak ditemukan.' });
}

function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  // Body JSON rusak dari klien -> 400, bukan 500.
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ success: false, message: 'Format JSON tidak valid.' });
  }
  console.error('[ERROR]', err);
  res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server.' });
}

module.exports = { notFound, errorHandler };
