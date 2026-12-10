// Tes integrasi terhadap MySQL SUNGGUHAN (database khusus tes). Dilewati kecuali RUN_DB_TESTS=1.
// Jalankan:  npm run test:db
const fs = require('fs');
const path = require('path');
const request = require('supertest');

const aktif = process.env.RUN_DB_TESTS === '1';
const d = aktif ? describe : describe.skip;

// Pengaman: tes ini MENGHAPUS data, jadi hanya boleh berjalan pada database khusus tes.
// Diperiksa di awal agar muncul SATU pesan yang jelas (bukan error berulang di tiap tes).
if (aktif) {
  if (!fs.existsSync(path.join(process.cwd(), '.env.test'))) {
    throw new Error(
      'File .env.test belum ada.\n' +
      '  1) Salin .env.test.example menjadi .env.test\n' +
      '  2) Isi DB_USER / DB_PASSWORD, dan pastikan DB_NAME=catatan_keuangan_test (nama harus berakhiran _test)\n' +
      '  3) Buat database tes dari db/schema.sql (lihat README / panduan)'
    );
  }
  if (!/_test$/.test(process.env.DB_NAME || '')) {
    throw new Error(
      `DB_NAME di .env.test adalah "${process.env.DB_NAME || '(kosong)'}", harus berakhiran "_test".\n` +
      '  Tes ini menghapus data, jadi TIDAK boleh diarahkan ke database asli. Contoh: DB_NAME=catatan_keuangan_test'
    );
  }
}

d('Integrasi API FinFlow (database nyata)', () => {
  let app; let dbp;
  const sufiks = Date.now().toString(36);
  const A = { username: `tesA_${sufiks}`, password: 'rahasia1' };
  const B = { username: `tesB_${sufiks}`, password: 'rahasia2' };
  let tokenA; let tokenB; let idA; let idB;

  const auth = (t) => ({ Authorization: `Bearer ${t}` });
  const hari = new Date().toLocaleDateString('en-CA');
  const saldoDb = async (userId) => {
    const [r] = await dbp.query('SELECT total_pemasukan, total_pengeluaran, saldo FROM catatan_keuangan WHERE user_id = ?', [userId]);
    return r[0] && { pemasukan: Number(r[0].total_pemasukan), pengeluaran: Number(r[0].total_pengeluaran), saldo: Number(r[0].saldo) };
  };

  beforeAll(async () => {
    app = require('../src/app');
    ({ dbp } = require('../src/config/db'));
  });

  afterAll(async () => {
    if (!dbp) return; // beforeAll gagal sebelum koneksi dibuat
    // Hanya membersihkan data milik user tes ini.
    for (const uid of [idA, idB].filter(Boolean)) {
      const [cat] = await dbp.query('SELECT catatan_id FROM catatan_keuangan WHERE user_id = ?', [uid]);
      for (const c of cat) {
        await dbp.query('DELETE FROM pemasukan WHERE catatan_id = ?', [c.catatan_id]);
        await dbp.query('DELETE FROM pengeluaran WHERE catatan_id = ?', [c.catatan_id]);
      }
      for (const t of ['catatan_keuangan', 'preset', 'target_keuangan', 'limit_pengeluaran_harian', 'activity_log', 'user']) {
        await dbp.query(`DELETE FROM ${t} WHERE user_id = ?`, [uid]);
      }
    }
    await dbp.end();
  });

  test('registrasi, duplikat ditolak, login dan token', async () => {
    const ra = await request(app).post('/api/register').send(A);
    expect(ra.status).toBe(200); idA = ra.body.user_id;
    const rb = await request(app).post('/api/register').send(B);
    idB = rb.body.user_id;

    const dup = await request(app).post('/api/register').send(A);
    expect(dup.status).toBe(400);

    expect((await request(app).post('/api/login').send({ username: A.username })).status).toBe(400); // tanpa password
    expect((await request(app).post('/api/login').send({ username: A.username, password: 'salah' })).status).toBe(401);

    const la = await request(app).post('/api/login').send(A);
    expect(la.status).toBe(200);
    expect(la.body.token).toBeTruthy();
    expect(la.body.user.password).toBeUndefined();
    tokenA = la.body.token;
    tokenB = (await request(app).post('/api/login').send(B)).body.token;
  });

  test('endpoint terproteksi menolak tanpa/dengan token palsu', async () => {
    expect((await request(app).get('/api/transaksi')).status).toBe(401);
    expect((await request(app).get('/api/transaksi').set(auth('token.palsu.xxx'))).status).toBe(401);
  });

  let idPengeluaran; let idPemasukan;
  test('tambah transaksi: saldo di DB benar, input tidak valid ditolak', async () => {
    const masuk = await request(app).post('/api/transaksi').set(auth(tokenA))
      .send({ jenis: 'Pemasukan', nama_catatan: 'Gaji', jumlah: 100000, tanggal: hari });
    expect(masuk.status).toBe(200); idPemasukan = masuk.body.id;
    const keluar = await request(app).post('/api/transaksi').set(auth(tokenA))
      .send({ jenis: 'Pengeluaran', nama_catatan: 'Makan', jumlah: 30000, kategori: 'Makanan & Minuman', tanggal: hari });
    expect(keluar.status).toBe(200); idPengeluaran = keluar.body.id;
    expect(await saldoDb(idA)).toEqual({ pemasukan: 100000, pengeluaran: 30000, saldo: 70000 });

    for (const jumlah of [-5, 0, 'abc', null]) {
      const r = await request(app).post('/api/transaksi').set(auth(tokenA))
        .send({ jenis: 'Pengeluaran', nama_catatan: 'X', jumlah, tanggal: hari });
      expect(r.status).toBe(400);
    }
    expect((await request(app).post('/api/transaksi').set(auth(tokenA))
      .send({ jenis: 'Pengeluaran', nama_catatan: 'X', jumlah: 5, tanggal: 'bukan-tanggal' })).status).toBe(400);
    expect(await saldoDb(idA)).toEqual({ pemasukan: 100000, pengeluaran: 30000, saldo: 70000 }); // tak berubah
  });

  test('GET transaksi hanya milik sendiri', async () => {
    const a = await request(app).get('/api/transaksi').set(auth(tokenA));
    expect(a.body.data).toHaveLength(2);
    const b = await request(app).get('/api/transaksi').set(auth(tokenB));
    expect(b.body.data).toHaveLength(0);
  });

  test('edit nominal menyinkronkan saldo', async () => {
    const r = await request(app).put(`/api/transaksi/${idPengeluaran}`).set(auth(tokenA)).send({
      jenis_lama: 'Pengeluaran', jenis_baru: 'Pengeluaran', nama_catatan: 'Makan siang',
      jumlah: 50000, kategori: 'Makanan & Minuman', tanggal: hari,
    });
    expect(r.status).toBe(200);
    expect(await saldoDb(idA)).toEqual({ pemasukan: 100000, pengeluaran: 50000, saldo: 50000 });
  });

  test('EDIT GANTI JENIS memindahkan baris ke tabel yang benar + saldo sinkron (regresi bug B5)', async () => {
    const [sebelum] = await dbp.query('SELECT COUNT(*) AS n FROM pemasukan');
    const r = await request(app).put(`/api/transaksi/${idPengeluaran}`).set(auth(tokenA)).send({
      jenis_lama: 'Pengeluaran', jenis_baru: 'Pemasukan', nama_catatan: 'Bonus',
      jumlah: 20000, tanggal: hari,
    });
    expect(r.status).toBe(200);
    const [sesudah] = await dbp.query('SELECT COUNT(*) AS n FROM pemasukan');
    expect(sesudah[0].n).toBe(sebelum[0].n + 1);                                   // pindah ke pemasukan
    const [lama] = await dbp.query('SELECT * FROM pengeluaran WHERE pengeluaran_id = ?', [idPengeluaran]);
    expect(lama).toHaveLength(0);                                                    // hilang dari pengeluaran
    const [gaji] = await dbp.query('SELECT jumlah FROM pemasukan WHERE pemasukan_id = ?', [idPemasukan]);
    expect(Number(gaji[0].jumlah)).toBe(100000);                                     // baris lain TIDAK tersentuh
    expect(await saldoDb(idA)).toEqual({ pemasukan: 120000, pengeluaran: 0, saldo: 120000 });
  });

  test('user lain TIDAK bisa mengubah/menghapus transaksi milik A (IDOR)', async () => {
    const put = await request(app).put(`/api/transaksi/${idPemasukan}`).set(auth(tokenB)).send({
      jenis_lama: 'Pemasukan', jenis_baru: 'Pemasukan', nama_catatan: 'Retas', jumlah: 1, tanggal: hari });
    expect(put.status).toBe(404);
    const del = await request(app).delete(`/api/transaksi/${idPemasukan}?jenis=Pemasukan`).set(auth(tokenB));
    expect(del.status).toBe(404);
    const [gaji] = await dbp.query('SELECT nama_catatan, jumlah FROM pemasukan WHERE pemasukan_id = ?', [idPemasukan]);
    expect(gaji[0].nama_catatan).toBe('Gaji');
    expect(Number(gaji[0].jumlah)).toBe(100000);
  });

  test('hapus transaksi: saldo kembali sinkron', async () => {
    const r = await request(app).delete(`/api/transaksi/${idPemasukan}?jenis=Pemasukan`).set(auth(tokenA));
    expect(r.status).toBe(200);
    expect(await saldoDb(idA)).toEqual({ pemasukan: 20000, pengeluaran: 0, saldo: 20000 });
  });

  test('preset: CRUD, quick-input, dan isolasi antar user', async () => {
    const buat = await request(app).post('/api/preset').set(auth(tokenA))
      .send({ jenis: 'Pengeluaran', nama_catatan: 'Kopi', jumlah: 15000, kategori: 'Makanan & Minuman' });
    expect(buat.status).toBe(200);
    const pid = buat.body.id;
    expect((await request(app).get('/api/preset').set(auth(tokenA))).body.data).toHaveLength(1);
    expect((await request(app).get('/api/preset').set(auth(tokenB))).body.data).toHaveLength(0);

    expect((await request(app).post('/api/preset/quick-input').set(auth(tokenB)).send({ preset_id: pid })).status).toBe(404);
    const qi = await request(app).post('/api/preset/quick-input').set(auth(tokenA)).send({ preset_id: pid });
    expect(qi.status).toBe(200);
    expect(qi.body.data.jumlah).toBe(15000);
    expect(await saldoDb(idA)).toEqual({ pemasukan: 20000, pengeluaran: 15000, saldo: 5000 });

    expect((await request(app).put(`/api/preset/${pid}`).set(auth(tokenB))
      .send({ jenis: 'Pengeluaran', nama_catatan: 'x', jumlah: 1 })).status).toBe(404);
    expect((await request(app).delete(`/api/preset/${pid}`).set(auth(tokenB))).status).toBe(404);
    expect((await request(app).delete(`/api/preset/${pid}`).set(auth(tokenA))).status).toBe(200);
  });

  test('laporan: ringkasan, filter tanggal, validasi tanggal', async () => {
    const semua = await request(app).get('/api/laporan').set(auth(tokenA));
    expect(semua.body.ringkasan).toEqual({ total_pemasukan: 20000, total_pengeluaran: 15000, saldo: 5000 });
    expect(semua.body.kategori_pengeluaran['Makanan & Minuman']).toBe(15000);

    const hariIni = await request(app).get(`/api/laporan?startDate=${hari}&endDate=${hari}`).set(auth(tokenA));
    expect(hariIni.body.transaksi).toHaveLength(2);
    const lampau = await request(app).get('/api/laporan?startDate=2000-01-01&endDate=2000-01-31').set(auth(tokenA));
    expect(lampau.body.transaksi).toHaveLength(0);
    expect(lampau.body.ringkasan.saldo).toBe(0);                                   // data kosong aman
    expect((await request(app).get('/api/laporan?startDate=abc&endDate=def').set(auth(tokenA))).status).toBe(400);
  });

  test('target + progres + limit harian + isolasi', async () => {
    const t = await request(app).post('/api/target').set(auth(tokenA)).send({
      jenis: 'Tabungan', nama_target: 'Laptop', nominal_target: 1000000, tenggat: '2027-12-31', batasi_harian: true });
    expect(t.status).toBe(200); const tid = t.body.target_id;

    expect((await request(app).post('/api/target').set(auth(tokenA)).send({ jenis: 'Tabungan', nama_target: 'X', nominal_target: 0, tenggat: '2027-12-31' })).status).toBe(400);
    expect((await request(app).post(`/api/target/${tid}/progres`).set(auth(tokenA)).send({ tambahan_nominal: -1 })).status).toBe(400);
    expect((await request(app).post(`/api/target/${tid}/progres`).set(auth(tokenB)).send({ tambahan_nominal: 5 })).status).toBe(404);
    expect((await request(app).post(`/api/target/${tid}/progres`).set(auth(tokenA)).send({ tambahan_nominal: 250000 })).status).toBe(200);

    await request(app).post('/api/limit-harian').set(auth(tokenA))
      .send({ is_aktif: true, jumlah_limit: 20000, ambang_persen: 50, notif_push: true });
    const g = await request(app).get('/api/target').set(auth(tokenA));
    expect(Number(g.body.targets[0].nominal_terkumpul)).toBe(250000);
    expect(Number(g.body.limit_harian.jumlah_limit)).toBe(20000);
    expect(g.body.limit_harian.ambang_persen).toBe(50);
    expect(g.body.pengeluaran_hari_ini).toBe(15000);
    expect((await request(app).get('/api/target').set(auth(tokenB))).body.targets).toHaveLength(0);

    expect((await request(app).put(`/api/target/${tid}`).set(auth(tokenB)).send({ jenis: 'Tabungan', nama_target: 'x', nominal_target: 5, tenggat: '2027-01-01' })).status).toBe(404);
    expect((await request(app).delete(`/api/target/${tid}`).set(auth(tokenB))).status).toBe(404);
    expect((await request(app).delete(`/api/target/${tid}`).set(auth(tokenA))).status).toBe(200);
  });

  test('profil: baca, ubah, ganti password, login ulang', async () => {
    expect((await request(app).get('/api/profil').set(auth(tokenA))).body.profil.username).toBe(A.username);
    expect((await request(app).put('/api/profil').set(auth(tokenA)).send({ nama_lengkap: 'Tes A', email: 'bukan-email' })).status).toBe(400);
    expect((await request(app).put('/api/profil').set(auth(tokenA)).send({ nama_lengkap: 'Tes A', email: 'a@b.co', no_telp: '0812' })).status).toBe(200);
    expect((await request(app).put('/api/profil/password').set(auth(tokenA)).send({ password_lama: 'salah', password_baru: 'baru123', konfirmasi_password: 'baru123' })).status).toBe(400); // bukan 401: agar klien tidak logout
    expect((await request(app).put('/api/profil/password').set(auth(tokenA)).send({ password_lama: A.password, password_baru: 'baru123', konfirmasi_password: 'baru123' })).status).toBe(200);
    expect((await request(app).post('/api/login').send({ username: A.username, password: A.password })).status).toBe(401);
    expect((await request(app).post('/api/login').send({ username: A.username, password: 'baru123' })).status).toBe(200);
  });

  test('log aktivitas: hanya milik sendiri, tidak bisa dipalsukan atas nama user lain', async () => {
    await request(app).post('/api/logs').set(auth(tokenB)).send({ user_id: idA, modul: 'Sistem', aksi: 'PALSU', detail: 'x' });
    const a = await request(app).get('/api/logs').set(auth(tokenA));
    expect(a.body.logs.some((l) => l.aksi === 'PALSU')).toBe(false);
    const b = await request(app).get('/api/logs').set(auth(tokenB));
    expect(b.body.logs.some((l) => l.aksi === 'PALSU')).toBe(true);
    expect(a.body.logs.length).toBeGreaterThan(5);
  });
});
