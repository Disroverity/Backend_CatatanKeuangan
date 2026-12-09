// Dijalankan Jest sebelum setiap file tes: menyiapkan environment khusus tes.
require('dotenv').config({ path: '.env.test', quiet: true });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'rahasia-khusus-untuk-pengujian-minimal-32-karakter';
process.env.RATE_LIMIT_MAX = '1000'; // jangan terblokir rate limit saat tes
