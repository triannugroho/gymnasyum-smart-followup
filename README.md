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
