# Panduan Kerja Copilot

Gunakan panduan ini sebagai peta awal proyek. Baca hanya file yang relevan dengan tugas; jangan memindai seluruh repository tanpa alasan.

## Stack dan arsitektur

- Frontend: React + Vite di `frontend/`.
- Backend: Node.js + Express di `backend/`.
- Database pengembangan lokal: PostgreSQL 18.6, `localhost:5432/gymnasyum_db`.
- Aplikasi memiliki tiga portal dengan akses berbasis role: Admin, SPV, dan Customer.
- Navigasi role dan path ada di `frontend/src/App.jsx` dan `frontend/src/utils/roleAccess.js`.

## Peta file utama

### Frontend

- Tema, token warna, tipografi, tombol, dan dropdown global: `frontend/src/assets/styles/shared/DesignSystem.css` dan `frontend/src/index.css`. Catatan: DesignSystem berada di `assets/styles/shared/`, bukan `frontend/src/styles/`.
- Shell portal, header, dan navigasi: `frontend/src/assets/layouts/AdminLayout.jsx`, `SPVLayout.jsx`, `CustomerLayout.jsx`; sidebar bersama: `frontend/src/components/WorkspaceSidebar.jsx`.
- Modal: `frontend/src/components/Modal.jsx` dan `frontend/src/assets/styles/shared/Modal.css`.
- Dashboard Admin global: `frontend/src/pages/admin/AdminDashboard.jsx`.
- Pengaturan dan cabang Admin: `frontend/src/pages/admin/AdminSettings.jsx`, `GymLocationManagement.jsx`.
- Dashboard dan halaman SPV: `frontend/src/pages/spv/SPVDashboard.jsx`, `SPVFollowUps.jsx`, `SPVAttendance.jsx`, `SPVSchedule.jsx`, dan `SPVReports.jsx`. Komponen dashboard follow-up bersama: `frontend/src/components/FollowupDashboard.jsx`.
- Dashboard Customer: `frontend/src/pages/customer/CustomerDashboard.jsx`.
- Profil lintas portal: `frontend/src/pages/Profile.jsx`.
- Jam real-time lintas portal: `frontend/src/components/LiveClock.jsx`.
- Terjemahan: `frontend/src/i18n/translations.js`.
- API client: `frontend/src/services/api.js`.

### Backend

- Routes, controller, repository, dan validator berada di `backend/src/services/<domain>/`.
- Migrasi PostgreSQL berada di `backend/migrations/`.
- Seed berada di `backend/src/seeds/`; skrip pengembangan lokal yang terkait juga dapat berada di `backend/scripts/`.
- Konfigurasi provisioning database ada di `backend/scripts/` dan `backend/src/config/`.

## Database dan keamanan

- Ownership objek database harus tetap pada `gymnasium_owner`. Role runtime `gymnasium_app` hanya mendapat hak minimum yang diperlukan (least privilege).
- Seluruh inspeksi database lokal wajib menggunakan server MCP PostgreSQL dari `.vscode/mcp.json`; jangan gunakan Neon atau koneksi/CLI database langsung untuk inspeksi.
- Saat mengubah migrasi, pertahankan pola ownership dan ACL yang sudah ada; jangan memberi hak luas hanya untuk melewati error.
- Seed lokal harus idempoten, menjaga integritas relasi, dan menargetkan database lokal yang dikonfirmasi. Jangan menjalankan seed lokal pada production.
- Jangan menghapus atau mengubah data operasional/audit maupun membuat perubahan skema destruktif tanpa permintaan eksplisit.
- Jangan menampilkan atau menyalin nilai rahasia dari `.env`.

## Standar UI

- Gunakan palet Warm Charcoal Slate untuk dark mode dan abu-abu hangat untuk light mode; aksen Emerald/Sage Green, Soft Teal, Warm Amber, dan Muted Coral.
- Gunakan token dan komponen yang sudah ada. Pertahankan kontras serta dukungan dark/light mode.
- Utamakan layout ringkas dan responsif (`min-width: 0`, wrapping yang tepat, serta ukuran sesuai konten).
- Tinggi input/select standar 38px, atau 34px pada baris tabel/kartu yang padat.
- Tombol tidak melebar penuh tanpa alasan desain atau kebutuhan layar kecil.
- Modal harus tetap memiliki tombol tutup yang jelas dan tidak menghilangkan aksi batal/simpan yang sudah ada.
- Ikuti pola terjemahan `useI18n` dan `translations.js`; jangan menambahkan teks UI yang tidak dilokalkan bila pola terjemahan tersedia.

## Alur kerja dan validasi

- Mulai dari status Git dan file yang terkait langsung dengan permintaan. Pertahankan perubahan pengguna yang sudah ada.
- Gunakan perubahan kecil dan terarah; hindari perubahan API/database bila tidak diperlukan.
- Perubahan UI/CSS saja: jalankan frontend lint dan build; jangan jalankan browser QA otomatis atau backend tests kecuali diminta atau perubahan berdampak pada backend.
- Perubahan backend: jalankan backend lint dan test. Jalankan provisioning hanya jika migrasi berubah.
- Perintah validasi:
  - `npm --prefix frontend run lint`
  - `npm --prefix frontend run build`
  - `npm --prefix backend run lint`
  - `npm --prefix backend test`
  - `npm --prefix backend run database:provision` (hanya bila migrasi berubah)
  - `npm --prefix backend run seed:integration:local` (hanya untuk seed lokal yang diminta; targetnya harus terkonfirmasi)
- Akhiri setiap tugas implementasi dengan men-stage perubahan, membuat commit Conventional Commit yang deskriptif, dan push ke `origin main`.
