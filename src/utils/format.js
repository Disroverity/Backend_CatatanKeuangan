// Format angka ala Indonesia untuk teks log, mis. "Rp 150.000".
const rp = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;

// Mengubah input apa pun menjadi angka valid atau NaN.
const angka = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));

const FORMAT_TANGGAL = /^\d{4}-\d{2}-\d{2}$/;
const tanggalValid = (v) => typeof v === 'string' && FORMAT_TANGGAL.test(v) && !Number.isNaN(Date.parse(v));

module.exports = { rp, angka, tanggalValid };
