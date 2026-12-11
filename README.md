# FinFlow API

REST API untuk **FinFlow**, aplikasi pencatat keuangan pribadi. Dibangun dengan Node.js, Express 5, dan MySQL, serta diamankan dengan autentikasi JWT.

[![Backend CI](https://github.com/Disroverity/Backend_CatatanKeuangan/actions/workflows/ci.yml/badge.svg)](https://github.com/Disroverity/Backend_CatatanKeuangan/actions/workflows/ci.yml)

> Klien resminya adalah aplikasi Flutter: [Flutter_KodeCatatanKeuangan](https://github.com/Disroverity/Flutter_KodeCatatanKeuangan).

## Daftar isi

- [Fitur](#fitur)
- [Arsitektur](#arsitektur)
- [Prasyarat](#prasyarat)
- [Instalasi dan menjalankan](#instalasi-dan-menjalankan)
- [Konfigurasi](#konfigurasi)
- [Referensi API](#referensi-api)
- [Pengujian](#pengujian)
- [Keamanan](#keamanan)
- [Known Limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## Fitur

- Registrasi dan login; password disimpan sebagai hash bcrypt, sesi memakai token JWT.
- Pencatatan pemasukan dan pengeluaran (tambah, ubah termasuk ganti jenis, hapus) dengan saldo yang selalu sinkron.
- Preset transaksi dan **input cepat** (satu ketukan mencatat transaksi dari preset).
- Laporan per rentang tanggal: ringkasan, rekap kategori pengeluaran, dan daftar transaksi.
- Target keuangan (tabungan/penghasilan) dengan pencatatan progres, serta limit pengeluaran harian.
- Profil pengguna, ganti password, dan preferensi notifikasi.
- Log aktivitas per pengguna.

## Arsitektur

```mermaid
flowchart LR
    App["Aplikasi Flutter"] -->|"HTTP + JSON<br/>Authorization: Bearer token"| MW

    subgraph API["Express 5"]
        direction TB
        MW["Middleware<br/>CORS, JSON parser,<br/>rate limit (login/register),<br/>authRequired (JWT)"]
        R["Routes<br/>auth, transaksi, preset, laporan,<br/>target, limit, profil, logs"]
        S["Services<br/>transaksi.service, log.service"]
        MW --> R --> S
    end

    S -->|"mysql2 (connection pool)"| DB[("MySQL")]
```

### Struktur folder

```
Backend_CatatanKeuangan/
├── server.js                  # titik masuk: cek konfigurasi, cek DB, listen
├── src/
│   ├── app.js                 # merakit Express (diekspor tanpa listen agar mudah diuji)
│   ├── config/db.js           # connection pool MySQL (dibaca dari .env)
│   ├── middleware/
│   │   ├── auth.js            # buat & verifikasi JWT -> req.userId
│   │   └── errorHandler.js    # 404 dan penangkap error global
│   ├── routes/                # satu berkas per domain (tipis, hanya validasi + respons)
│   ├── services/              # logika bisnis & transaksi database (atomik)
│   └── utils/format.js        # validasi angka/tanggal, format rupiah untuk log
├── tests/
│   ├── auth.test.js           # tes cepat tanpa database (database di-mock)
│   ├── integration.test.js    # tes terhadap MySQL nyata (opsional)
│   └── setup.js
├── db/schema.sql              # struktur tabel
├── .env.example
└── .github/workflows/ci.yml
```

### Alur autentikasi

```mermaid
sequenceDiagram
    participant K as Klien
    participant A as API
    participant D as MySQL

    K->>A: POST /api/login {username, password}
    A->>D: SELECT user
    A->>A: bcrypt.compare
    A-->>K: 200 {user, token}

    K->>A: GET /api/transaksi (Authorization: Bearer token)
    A->>A: verifikasi token -> req.userId
    A->>D: SELECT ... WHERE user_id = req.userId
    A-->>K: 200 {data}

    K->>A: GET /api/transaksi (token kedaluwarsa)
    A-->>K: 401 (klien kembali ke halaman login)
```

### Keputusan desain

- **Identitas selalu dari token.** Server tidak pernah memercayai `userId` dari URL atau body. Semua query dibatasi `req.userId`, dan operasi ubah/hapus memeriksa kepemilikan (data milik pengguna lain dijawab `404`).
- **Operasi saldo bersifat atomik.** Tambah, ubah, dan hapus transaksi berjalan dalam satu transaksi database. Saat transaksi diubah atau dihapus, total dan saldo dihitung ulang dari data transaksi sebagai sumber kebenaran.
- **`401` hanya untuk token tidak valid.** Kesalahan lain (mis. password lama salah) memakai `400`, supaya klien tidak mengira sesi habis.
- **Express 5.** Error dari handler `async` otomatis diteruskan ke penangkap error global.

### Model data (ringkas)

```mermaid
erDiagram
    user ||--o| catatan_keuangan : memiliki
    catatan_keuangan ||--o{ pemasukan : berisi
    catatan_keuangan ||--o{ pengeluaran : berisi
    user ||--o{ preset : membuat
    user ||--o{ target_keuangan : menetapkan
    user ||--o| limit_pengeluaran_harian : mengatur
    user ||--o{ activity_log : tercatat
```

Sumber kebenaran struktur tabel adalah `db/schema.sql`. Tabel `limit_pengeluaran_harian` wajib memiliki `UNIQUE`/`PRIMARY KEY` pada `user_id`.

## Prasyarat

- Node.js 20 atau lebih baru (diuji pada Node 22)
- MySQL 8 atau MariaDB 10.x

## Instalasi dan menjalankan

```bash
git clone https://github.com/Disroverity/Backend_CatatanKeuangan.git
cd Backend_CatatanKeuangan
npm install
```

**1. Siapkan database** (nama dan user boleh disesuaikan):

```sql
CREATE DATABASE catatan_keuangan_db CHARACTER SET utf8mb4;
CREATE USER 'finflow_app'@'localhost' IDENTIFIED BY 'ganti_dengan_password_anda';
GRANT SELECT, INSERT, UPDATE, DELETE ON catatan_keuangan_db.* TO 'finflow_app'@'localhost';
```

```bash
mysql -u root -p catatan_keuangan_db < db/schema.sql
```

**2. Buat berkas konfigurasi:**

```bash
cp .env.example .env
```

Isi `DB_PASSWORD` dan `JWT_SECRET`. Buat secret yang kuat dengan:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

**3. Jalankan:**

```bash
npm start
```

Keluaran yang benar:

```
[SERVER] FinFlow API berjalan di http://localhost:3000
[DATABASE] Terhubung ke MySQL (catatan_keuangan_db)
```

Server menolak start jika `JWT_SECRET` kosong atau kurang dari 32 karakter.

## Konfigurasi

Semua konfigurasi dibaca dari `.env` (tidak pernah di-commit).

| Variabel | Wajib | Bawaan | Keterangan |
|---|---|---|---|
| `DB_HOST` | tidak | `localhost` | Host MySQL |
| `DB_USER` | ya | | User MySQL |
| `DB_PASSWORD` | ya | | Password MySQL |
| `DB_NAME` | ya | | Nama database |
| `PORT` | tidak | `3000` | Port server |
| `JWT_SECRET` | ya | | Kunci penandatangan token, minimal 32 karakter |
| `JWT_EXPIRES_IN` | tidak | `7d` | Masa berlaku token |
| `CORS_ORIGIN` | tidak | `*` | Batasi asal CORS di produksi |
| `RATE_LIMIT_MAX` | tidak | `30` | Maks percobaan login/registrasi per IP per 15 menit |

## Referensi API

Semua path berawalan `/api`. Endpoint bertanda **JWT** wajib membawa header `Authorization: Bearer <token>`. Respons selalu JSON berbentuk `{ "success": true|false, "message": "...", ... }`.

| Metode | Path | Akses | Fungsi |
|---|---|---|---|
| POST | `/register` | publik | Daftar akun |
| POST | `/login` | publik | Login; mengembalikan `user` dan `token` |
| GET | `/transaksi` | JWT | Riwayat gabungan pemasukan + pengeluaran |
| POST | `/transaksi` | JWT | Tambah transaksi |
| PUT | `/transaksi/:id` | JWT | Ubah transaksi (boleh ganti jenis) |
| DELETE | `/transaksi/:id?jenis=` | JWT | Hapus transaksi |
| GET | `/preset` | JWT | Daftar preset |
| POST | `/preset` | JWT | Tambah preset |
| POST | `/preset/quick-input` | JWT | Catat transaksi hari ini dari preset |
| PUT | `/preset/:presetId` | JWT | Ubah preset |
| DELETE | `/preset/:presetId` | JWT | Hapus preset |
| GET | `/laporan?startDate=&endDate=` | JWT | Ringkasan, rekap kategori, dan daftar transaksi (`YYYY-MM-DD`) |
| GET | `/target` | JWT | Daftar target, pengaturan limit harian, dan pengeluaran hari ini |
| POST | `/target` | JWT | Buat target |
| POST | `/target/:targetId/progres` | JWT | Tambah nominal terkumpul |
| PUT | `/target/:targetId` | JWT | Ubah target |
| DELETE | `/target/:targetId` | JWT | Hapus target |
| POST | `/limit-harian` | JWT | Simpan pengaturan limit pengeluaran harian |
| GET | `/profil` | JWT | Profil pengguna |
| PUT | `/profil` | JWT | Ubah profil |
| PUT | `/profil/password` | JWT | Ganti password |
| PUT | `/profil/notifikasi` | JWT | Ubah preferensi notifikasi |
| POST | `/logs` | JWT | Catat aktivitas |
| GET | `/logs` | JWT | 150 aktivitas terbaru |

### Kode status

| Kode | Arti |
|---|---|
| `200` | Berhasil |
| `400` | Input tidak valid (mis. jumlah ≤ 0, format tanggal salah, JSON rusak) |
| `401` | Token tidak ada, tidak valid, atau kedaluwarsa; atau username/password login salah |
| `404` | Data tidak ada **atau bukan milik pengguna** |
| `429` | Terlalu banyak percobaan login/registrasi |
| `500` | Kesalahan server (pesan generik, detail hanya di log server) |

### Contoh

```bash
# Login
curl -s -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"username":"budi","password":"rahasia1"}'

# Tambah pengeluaran (ganti TOKEN dengan token dari login)
curl -s -X POST http://localhost:3000/api/transaksi \
  -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" \
  -d '{"jenis":"Pengeluaran","nama_catatan":"Makan siang","jumlah":25000,"kategori":"Makanan & Minuman","tanggal":"2026-12-09"}'
```

## Pengujian

```bash
npm test          # 33 tes cepat, tanpa database (database di-mock)
```

**Tes integrasi** berjalan terhadap MySQL nyata dan **menghapus data**, sehingga hanya mau berjalan pada database yang namanya berakhiran `_test`:

```bash
mysql -u root -p -e "CREATE DATABASE catatan_keuangan_test CHARACTER SET utf8mb4"
mysql -u root -p catatan_keuangan_test < db/schema.sql
cp .env.test.example .env.test       # isi kredensial; DB_NAME=catatan_keuangan_test
npm run test:db                      # 13 tes
```

Cakupan tes integrasi antara lain: saldo sinkron setelah tambah/ubah/hapus, ganti jenis transaksi, isolasi antar-pengguna (pengguna lain tidak bisa mengubah atau menghapus data), dan validasi input. CI GitHub menjalankan `npm test` pada setiap push dan pull request.

## Keamanan

- Password di-hash dengan bcrypt; token JWT (HS256) dengan masa berlaku.
- Semua query memakai parameter (tanpa penggabungan string dari input pengguna); nama tabel hanya berasal dari daftar putih.
- Isolasi data per pengguna dan pemeriksaan kepemilikan pada setiap ubah/hapus.
- Pembatasan percobaan login/registrasi per IP.
- Pesan error ke klien bersifat generik; pesan "user tidak ada" dan "password salah" disamakan.
- Server menolak start tanpa `JWT_SECRET` yang memadai. Kredensial hanya di `.env`.

## Known Limitations

Hal-hal berikut diketahui dan belum ditangani pada versi ini:

- **Tidak ada HTTPS.** Server melayani HTTP biasa, sehingga token dan data dapat disadap pada jaringan yang tidak tepercaya. Aman untuk pengembangan dan demo lokal. Untuk produksi, jalankan di belakang reverse proxy dengan TLS (mis. Nginx atau Caddy) dan batasi `CORS_ORIGIN`.
- **JWT bersifat stateless.** Tidak ada refresh token dan tidak ada pencabutan token di sisi server; token tetap sah sampai kedaluwarsa (bawaan 7 hari). Mengganti `JWT_SECRET` akan mengeluarkan semua pengguna.
- **Log aktivitas dapat ditulis oleh klien** (`POST /api/logs`) dan hanya dibatasi pada pengguna miliknya sendiri. Log ini informatif, **bukan bukti audit yang kebal manipulasi**.
- **Pembatas laju hanya di memori** dan hanya untuk `/login` dan `/register`. Hitungan hilang saat server restart dan tidak dibagi antar-instance.
- **Belum ada paginasi.** Daftar transaksi, laporan, preset, dan target dikembalikan utuh (log dibatasi 150 baris). Dapat melambat pada data yang sangat besar.
- **Kebijakan password minimal.** Hanya panjang minimal 4 karakter; belum ada verifikasi email maupun fitur lupa password.
- **Identitas transaksi adalah pasangan `(id, jenis)`.** Tabel `pemasukan` dan `pengeluaran` memakai urutan ID terpisah, sehingga ID yang sama dapat muncul di keduanya.
- **Zona waktu.** "Pengeluaran hari ini" memakai `CURDATE()` MySQL, sedangkan input cepat memakai tanggal Node.js. Keduanya dapat berbeda hari bila zona waktu server dan MySQL tidak sama.
- **Tanpa migrasi database.** Perubahan skema dilakukan manual lewat `db/schema.sql`.
- **Satu instance.** Belum diuji untuk skala horizontal.

## Troubleshooting

| Gejala | Penyebab dan solusi |
|---|---|
| `[CONFIG] JWT_SECRET wajib diisi...` | `JWT_SECRET` kosong atau < 32 karakter di `.env` |
| `[DATABASE] Gagal terhubung ke MySQL` | Periksa `DB_*` di `.env`, pastikan MySQL berjalan dan user memiliki hak akses |
| `ER_NO_SUCH_TABLE` | Struktur tabel belum diimpor dari `db/schema.sql` |
| Tes integrasi: `DB_NAME ... harus berakhiran "_test"` | Buat `.env.test` dengan `DB_NAME=catatan_keuangan_test` (pengaman agar data asli tidak terhapus) |
| Semua endpoint membalas `401` | Token hilang atau kedaluwarsa; login ulang |

## Lisensi

Proyek pembelajaran. Lihat berkas `LICENSE`.
