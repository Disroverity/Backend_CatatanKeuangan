// Tes cepat TANPA database: database di-mock. Cocok untuk dijalankan setiap saat / CI.
jest.mock('../src/config/db', () => ({
  dbp: { query: jest.fn(), getConnection: jest.fn() },
  pool: {},
}));

const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { dbp } = require('../src/config/db');
const { buatToken, authRequired } = require('../src/middleware/auth');
const app = require('../src/app');

beforeEach(() => {
  dbp.query.mockReset();
  dbp.query.mockResolvedValue([[], []]);
});

describe('middleware authRequired', () => {
  const jalankan = (headers) => {
    const req = { headers };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    authRequired(req, res, next);
    return { req, res, next };
  };

  test('token valid -> req.userId terisi dan lanjut', () => {
    const { req, next } = jalankan({ authorization: `Bearer ${buatToken('USR-ABC123')}` });
    expect(next).toHaveBeenCalled();
    expect(req.userId).toBe('USR-ABC123');
  });

  test.each([
    ['tanpa header', {}],
    ['skema salah', { authorization: 'Basic abc' }],
    ['token sampah', { authorization: 'Bearer sampah' }],
  ])('ditolak 401: %s', (_nama, headers) => {
    const { res, next } = jalankan(headers);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('token kadaluarsa ditolak dengan pesan khusus', () => {
    const lama = jwt.sign({}, process.env.JWT_SECRET, { subject: 'USR-1', expiresIn: -10 });
    const { res } = jalankan({ authorization: `Bearer ${lama}` });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json.mock.calls[0][0].message).toMatch(/berakhir/i);
  });

  test('token yang ditandatangani secret lain ditolak', () => {
    const palsu = jwt.sign({}, 'secret-lain-yang-panjang-sekali-123456', { subject: 'USR-1' });
    const { res } = jalankan({ authorization: `Bearer ${palsu}` });
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe('semua endpoint terproteksi menolak request tanpa token', () => {
  test.each([
    ['get', '/api/transaksi'], ['post', '/api/transaksi'], ['put', '/api/transaksi/1'],
    ['delete', '/api/transaksi/1'], ['get', '/api/preset'], ['post', '/api/preset/quick-input'],
    ['get', '/api/laporan'], ['get', '/api/target'], ['post', '/api/limit-harian'],
    ['get', '/api/profil'], ['put', '/api/profil/password'], ['get', '/api/logs'], ['post', '/api/logs'],
  ])('%s %s -> 401', async (metode, url) => {
    const res = await request(app)[metode](url).send({});
    expect(res.status).toBe(401);
    expect(dbp.query).not.toHaveBeenCalled(); // tidak sampai menyentuh database
  });
});

describe('POST /api/login', () => {
  test('tanpa password -> 400 (bug lama: server crash)', async () => {
    const res = await request(app).post('/api/login').send({ username: 'budi' });
    expect(res.status).toBe(400);
    expect(dbp.query).not.toHaveBeenCalled();
  });

  test('body kosong / bukan string -> 400', async () => {
    expect((await request(app).post('/api/login').send({})).status).toBe(400);
    expect((await request(app).post('/api/login').send({ username: 1, password: { a: 1 } })).status).toBe(400);
  });

  test('user tidak ada -> 401 dengan pesan generik', async () => {
    dbp.query.mockResolvedValueOnce([[], []]);
    const res = await request(app).post('/api/login').send({ username: 'x', password: 'y' });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Username atau Password salah!');
  });

  test('password salah -> 401', async () => {
    const hash = await bcrypt.hash('benar', 4);
    dbp.query.mockResolvedValueOnce([[{ user_id: 'USR-1', username: 'budi', password: hash }], []]);
    const res = await request(app).post('/api/login').send({ username: 'budi', password: 'salah' });
    expect(res.status).toBe(401);
  });

  test('sukses -> token valid, password tidak ikut dikirim', async () => {
    const hash = await bcrypt.hash('benar', 4);
    dbp.query.mockResolvedValueOnce([[{ user_id: 'USR-1', username: 'budi', password: hash }], []]);
    const res = await request(app).post('/api/login').send({ username: 'budi', password: 'benar' });
    expect(res.status).toBe(200);
    expect(res.body.user.password).toBeUndefined();
    expect(jwt.verify(res.body.token, process.env.JWT_SECRET).sub).toBe('USR-1');
  });
});

describe('validasi input transaksi (dengan token valid)', () => {
  const h = () => ({ Authorization: `Bearer ${buatToken('USR-1')}` });
  const dasar = { jenis: 'Pengeluaran', nama_catatan: 'Makan', jumlah: 1000, tanggal: '2026-12-01' };

  test.each([
    ['jumlah negatif', { jumlah: -1 }],
    ['jumlah nol', { jumlah: 0 }],
    ['jumlah bukan angka', { jumlah: 'abc' }],
    ['nama kosong', { nama_catatan: '  ' }],
    ['tanggal rusak', { tanggal: '01/12/2026' }],
  ])('POST ditolak 400: %s', async (_n, ubah) => {
    const res = await request(app).post('/api/transaksi').set(h()).send({ ...dasar, ...ubah });
    expect(res.status).toBe(400);
    expect(dbp.getConnection).not.toHaveBeenCalled();
  });

  test('laporan: format tanggal salah -> 400', async () => {
    const res = await request(app).get('/api/laporan?startDate=abc&endDate=def').set(h());
    expect(res.status).toBe(400);
  });
});

describe('penanganan error umum', () => {
  test('endpoint tidak dikenal -> 404 JSON', async () => {
    const res = await request(app).get('/api/tidak-ada');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  test('JSON rusak -> 400, bukan 500', async () => {
    const res = await request(app).post('/api/login').set('Content-Type', 'application/json').send('{rusak');
    expect(res.status).toBe(400);
  });

  test('error database -> 500 generik, pesan DB tidak bocor', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    dbp.query.mockRejectedValueOnce(new Error("Table 'x' doesn't exist"));
    const res = await request(app).get('/api/preset').set({ Authorization: `Bearer ${buatToken('USR-1')}` });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/doesn't exist/);
    console.error.mockRestore();
  });
});
