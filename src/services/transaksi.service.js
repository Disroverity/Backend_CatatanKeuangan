// Logika transaksi keuangan. Semua operasi tulis berjalan dalam satu transaksi DB (atomik).
const { dbp } = require('../config/db');

// Nama tabel/kolom hanya berasal dari whitelist ini, tidak pernah dari input pengguna.
const JENIS = {
  Pemasukan: {
    tabel: 'pemasukan', kolomId: 'pemasukan_id', kolomTotal: 'total_pemasukan',
    operasi: '+', kategoriDefault: 'Pemasukan',
  },
  Pengeluaran: {
    tabel: 'pengeluaran', kolomId: 'pengeluaran_id', kolomTotal: 'total_pengeluaran',
    operasi: '-', kategoriDefault: 'Lainnya',
  },
};

const normalisasiJenis = (j) => (j === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran');

// Menghitung ulang total & saldo satu catatan dari data transaksi (sumber kebenaran).
async function sinkronkanSaldo(conn, catatanId) {
  await conn.query(
    `UPDATE catatan_keuangan c SET
       total_pemasukan   = COALESCE((SELECT SUM(jumlah) FROM pemasukan   WHERE catatan_id = c.catatan_id), 0),
       total_pengeluaran = COALESCE((SELECT SUM(jumlah) FROM pengeluaran WHERE catatan_id = c.catatan_id), 0),
       saldo = COALESCE((SELECT SUM(jumlah) FROM pemasukan   WHERE catatan_id = c.catatan_id), 0)
             - COALESCE((SELECT SUM(jumlah) FROM pengeluaran WHERE catatan_id = c.catatan_id), 0)
     WHERE c.catatan_id = ?`,
    [catatanId]
  );
}

async function ambilAtauBuatCatatanId(conn, userId) {
  const [rows] = await conn.query('SELECT catatan_id FROM catatan_keuangan WHERE user_id = ?', [userId]);
  if (rows.length) return rows[0].catatan_id;
  const [r] = await conn.query(
    'INSERT INTO catatan_keuangan (user_id, total_pemasukan, total_pengeluaran, saldo) VALUES (?, 0, 0, 0)',
    [userId]
  );
  return r.insertId;
}

// Satu-satunya tempat "tambah transaksi + update saldo".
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
      [catatanId, jumlah, kategoriFix, tanggal, deskripsi || '', namaCatatan]
    );
    await conn.query(
      `UPDATE catatan_keuangan SET ${cfg.kolomTotal} = ${cfg.kolomTotal} + ?, saldo = saldo ${cfg.operasi} ? WHERE catatan_id = ?`,
      [jumlah, jumlah, catatanId]
    );
    await conn.commit();
    return { id: ins.insertId, jenis: namaJenis, kategori: kategoriFix };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Mengubah transaksi (termasuk ganti jenis). Mengembalikan data lama, atau null bila bukan milik user / tidak ada.
async function ubahTransaksi({ userId, id, jenisLama, jenisBaru, namaCatatan, jumlah, kategori, tanggal, deskripsi }) {
  const lama = JENIS[normalisasiJenis(jenisLama)];
  const baru = JENIS[normalisasiJenis(jenisBaru)];
  const kategoriFix = kategori || baru.kategoriDefault;
  const conn = await dbp.getConnection();
  try {
    await conn.beginTransaction();
    // JOIN ke catatan_keuangan memastikan transaksi ini benar-benar milik user yang meminta.
    const [rows] = await conn.query(
      `SELECT t.catatan_id, t.nama_catatan, t.jumlah
         FROM ${lama.tabel} t
         JOIN catatan_keuangan c ON c.catatan_id = t.catatan_id
        WHERE t.${lama.kolomId} = ? AND c.user_id = ? FOR UPDATE`,
      [id, userId]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return null;
    }
    const dataLama = rows[0];

    if (lama === baru) {
      await conn.query(
        `UPDATE ${lama.tabel} SET nama_catatan = ?, kategori = ?, jumlah = ?, date = ?, deskripsi = ? WHERE ${lama.kolomId} = ?`,
        [namaCatatan, kategoriFix, jumlah, tanggal, deskripsi ?? '', id]
      );
    } else {
      await conn.query(`DELETE FROM ${lama.tabel} WHERE ${lama.kolomId} = ?`, [id]);
      await conn.query(
        `INSERT INTO ${baru.tabel} (catatan_id, jumlah, kategori, date, deskripsi, nama_catatan) VALUES (?, ?, ?, ?, ?, ?)`,
        [dataLama.catatan_id, jumlah, kategoriFix, tanggal, deskripsi ?? '', namaCatatan]
      );
    }
    await sinkronkanSaldo(conn, dataLama.catatan_id);
    await conn.commit();
    return dataLama;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Menghapus transaksi milik user. Mengembalikan data yang dihapus, atau null bila tidak ditemukan.
async function hapusTransaksi({ userId, id, jenis }) {
  const cfg = JENIS[normalisasiJenis(jenis)];
  const conn = await dbp.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT t.catatan_id, t.nama_catatan, t.jumlah
         FROM ${cfg.tabel} t
         JOIN catatan_keuangan c ON c.catatan_id = t.catatan_id
        WHERE t.${cfg.kolomId} = ? AND c.user_id = ? FOR UPDATE`,
      [id, userId]
    );
    if (rows.length === 0) {
      await conn.rollback();
      return null;
    }
    await conn.query(`DELETE FROM ${cfg.tabel} WHERE ${cfg.kolomId} = ?`, [id]);
    await sinkronkanSaldo(conn, rows[0].catatan_id);
    await conn.commit();
    return rows[0];
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { JENIS, normalisasiJenis, tambahTransaksi, ubahTransaksi, hapusTransaksi };
