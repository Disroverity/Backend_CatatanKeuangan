# FinFlow Backend API (`Backend_CatatanKeuangan`)

REST API backend untuk aplikasi pencatatan keuangan pribadi **FinFlow** yang dibangun dengan Node.js, Express, dan MySQL (`catatan_keuangan_db`).

## Prasyarat
- **Node.js** $\ge$ 18
- **MySQL** $\ge$ 8

## Setup
```bash
git clone <url> && cd Backend_CatatanKeuangan
npm install
mysql -u root -p -e "CREATE DATABASE catatan_keuangan_db"
mysql -u root -p catatan_keuangan_db < db/schema.sql
cp .env.example .env     # lalu isi password
npm start