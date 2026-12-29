# Gymnasyum Smart Follow-up

Aplikasi web manajemen operasional gym multi-cabang untuk memantau keaktifan
member, jadwal kelas, absensi, dan tindak lanjut pelanggan melalui WhatsApp.
Aplikasi mencatat draf dan konfirmasi operator; aplikasi tidak mengirim pesan
WhatsApp secara langsung.

## Fitur utama

- **Manajemen multi-cabang:** data operasional Bintaro, Kemang, dan Galaxy
  dapat dipantau secara terpisah.
- **Portal berbasis peran:**
  - **Admin:** mengelola data master cabang, paket membership, kelas, trainer,
    dan pemetaan data operasional.
  - **Supervisor (SPV):** memantau prioritas pelanggan, menyiapkan pesan
    follow-up, memverifikasi balasan member, serta mengelola jadwal dan
    absensi cabang.
  - **Customer:** melihat profil, membership, jadwal, attendance, dan reminder
    miliknya, mengatur izin kontak WhatsApp pada membership aktif, serta
    mengajukan paket aktif dari cabang yang dipilih. Pengajuan masuk ke antrean
    SPV dan tidak mengaktifkan membership atau mencatat pembayaran.
- **Follow-up dan reminder:** mencatat proses tindak lanjut mulai dari belum
  dikirim, menunggu verifikasi balasan, hingga selesai.

## Teknologi

- **Frontend:** React, Vite, CSS
- **Backend:** Node.js, Express
- **Database:** PostgreSQL

## Struktur repository

- `frontend/src/`: aplikasi React, halaman portal, komponen, layanan API, dan
  terjemahan.
- `backend/src/routes/`: mount route API; implementasi domain ada di
  `backend/src/services/<domain>/` (route, controller, repository, validator).
- `backend/src/seeds/`: fixture dan seed data.
- `backend/migrations/`: migrasi PostgreSQL.
- `backend/scripts/`: provisioning, utilitas operasional, dan pipeline riset.
- `docs/`: panduan instalasi, operasi, arsitektur, dan referensi API.

## Endpoint utama per peran

Semua endpoint menggunakan prefix `/api`. Endpoint terproteksi memerlukan
access token Bearer; route SPV dibatasi ke cabang yang ditugaskan.

- **Admin:** `/users`, `/users/customer-accounts`, `/gym-locations`,
  `/gym-locations/:id/master-data`, `/schedule-masters`, dan
  `/reports/admin-dashboard`.
- **SPV:** `/customers`, `/followups`, `/schedules`, `/attendances`,
  `/reminders`, dan `/reports`.
- **Customer:** `/auth/customer/login`, `/auth/register`,
  `/customers/me/dashboard`, `/customers/me/memberships`,
  `/customers/me/membership-options`, `/customers/me/membership-requests`,
  `/customers/me/schedules`, dan `/users/me`.
- **Semua peran:** `/auth/me`, `/auth/refresh`, `/auth/logout`,
  `/users/me/password`, serta pengelolaan foto profil sendiri.

Daftar method, akses, dan semantik endpoint tersedia di
[referensi API](docs/api-reference.md).

## Menjalankan secara lokal

### Prasyarat

- Node.js LTS
- PostgreSQL 18.x

### 1. Siapkan backend

```bash
cd backend
cp .env.example .env
npm ci
```

Isi konfigurasi lokal yang diperlukan di `backend/.env`. Untuk konfigurasi
database, role, secret, dan langkah provisioning, ikuti
[panduan instalasi dan operasi](docs/installation-and-operations.md). Jangan
gunakan credential lokal atau data demo di lingkungan produksi.

Setelah PostgreSQL dan konfigurasi role siap, provision database dan migration
melalui mekanisme proyek:

```bash
npm run database:provision
```

### 2. Siapkan frontend

Buka terminal baru dari root repository:

```bash
cd frontend
npm ci
npm run dev
```

Frontend tersedia di `http://localhost:5173`. Untuk menjalankan API, buka
terminal backend dan jalankan:

```bash
cd backend
npm run dev
```

API secara default tersedia di `http://localhost:3000`.

### 3. Data demo lokal (opsional)

Untuk mengisi data portal dan operasional sintetis pada database lokal yang
telah diprovision, jalankan dari `backend`:

```bash
npm run seed:demo:local
```

Seed ini memerlukan konfirmasi eksplisit dan hanya menerima
`localhost:5432/gymnasyum_db`. Data status terkirim/balas yang dibuat seed
merupakan simulasi database, bukan bukti pengiriman pesan. Seed tidak
menjalankan scheduler dan tidak mengirim pesan. Rincian dan pembatasan lainnya
ada di [panduan instalasi dan operasi](docs/installation-and-operations.md).

Untuk membuat atau memperbarui akun login demo lokal, termasuk mengosongkan
foto dan detail profil Customer demo, jalankan `npm run demo:local:provision`
dari direktori `backend`. Perintah ini hanya menerima database lokal yang
dikonfigurasi sebagai `localhost:5432/gymnasyum_db`.

Untuk memperbarui hanya jadwal kelas mendatang bagi fixture Customer Portal
yang sudah tersedia, gunakan `npm run seed:customer-portal-schedules:local`.
Di PowerShell, konfirmasikan target lokal terlebih dahulu:

```powershell
$env:GYMNASIUM_PRIMARY_DATABASE_CONFIRM='gymnasyum_db'
npm run seed:customer-portal-schedules:local
```

Perintah ini hanya menerima `localhost:5432/gymnasyum_db` dan tidak
menjalankan keseluruhan seed demo.

## Validasi

Perintah umum dari direktori `backend`:

```bash
npm run lint
npm test
```

Perintah umum dari direktori `frontend`:

```bash
npm run lint
npm test
npm run build
```
