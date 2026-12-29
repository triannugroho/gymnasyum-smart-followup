# Final MVP Release Readiness

**Tanggal:** 12 Desember 2026
**Verdict:** **BLOCKED — provisioning role/ACL kini dapat direproduksi dan lulus pada PostgreSQL 18.6 disposable; beberapa kapabilitas produk produksi masih belum tersedia.**

> **Catatan versi:** Bagian utama adalah snapshot kesiapan bertanggal 12
> Desember 2026. Implementasi draft, ML research/shadow, dan QA reminder
> diperbarui pada catatan 13 Desember di bagian akhir dokumen ini. Untuk
> perilaku terkini, gunakan juga [features and limitations](./features-and-limitations.md)
> dan [installation and operations](./installation-and-operations.md).

## Lingkup dan batasan pengujian

- Audit migrasi 8259–8284, role ACL terkait, database ownership, dan provisioning deployment.
- PostgreSQL **18.6 disposable** pada `127.0.0.1:55441`; provisioning resmi membuat database kosong `gymnasium_portal_it_verified_20261013`.
- Provisioning resmi membuat role/database dan menjalankan 42 migrasi dari database kosong; seluruh migrasi 8259–8284 diverifikasi tercatat sekali.
- Integrasi GenAI memakai mock HTTP lokal; scheduler integration memblokir semua request keluar. Tidak ada provider eksternal, pengiriman pesan sungguhan, seed aplikasi/demo, atau akses ke resource terlindungi.
- Tidak membuka `.env` atau secret; tidak mengubah migrasi lama; tidak staging atau commit.
- Bootstrap Customer Portal memakai fixture disposable deterministik, bukan seed. Production ACL dan fixture ACL diverifikasi terpisah; fixture hanya memberi kolom SELECT ke role inspeksi test dan tidak mengubah ACL `gymnasium_app`.

## Production readiness re-audit — 12 Desember 2026

| Area | Status | Temuan |
|---|---|---|
| Target API frontend | **CONDITIONAL** | Build production memakai origin browser saat ini dengan path `/api`; backend kini fail-closed bila `FRONTEND_URL` production tidak tersedia atau bukan allowlist HTTPS. Deployment harus meneruskan path `/api` atau mengatur `VITE_API_URL` ke API publik HTTPS sebelum build; proxy/origin nyata tetap perlu diuji. |
| Keamanan transport PostgreSQL | **CONDITIONAL** | Runtime API/scheduler/user-admin kini fail-closed di production kecuali `PGSSLMODE=verify-full` dan `PGSSLROOTCERT` tersedia. Konfigurasi CA, sertifikat, DNS hostname, provisioner, dan environment produksi tetap belum diverifikasi. |
| Perlindungan brute-force login | **IMPLEMENTED; deployment check required** | Migration 8284 menyediakan limit database-backed lima kegagalan per 15 menit per socket address + email ternormalisasi untuk Employee dan Customer. Konfigurasi edge/WAF dan perilaku di balik proxy belum diverifikasi. |
| Health dan monitoring | **PARTIAL** | `/api/health` adalah liveness; `/api/health/ready` melakukan probe `SELECT 1` dengan timeout 2 detik dan mengembalikan 503 saat database gagal. Error log runtime hanya memuat event, correlation ID, nama/kelas error, kode aman, dan status—tanpa pesan, stack, query, body, atau token. Log terpusat, metrik, alert, dan latihan pemulihan belum diverifikasi. |
| Backup, restore, dan recovery | **NOT IMPLEMENTED; deployment blocker** | Repository tidak mengonfigurasi backup terenkripsi, WAL/PITR, retention, alert freshness, atau recovery orchestration; restore rehearsal dan RPO/RTO harus dibuktikan oleh tim deployment sebelum go-live. |
| Penyimpanan token sesi | **HARDENED; deployment validation required** | Access token hanya berada di memori frontend; refresh token memakai cookie `HttpOnly` pada path `/api/auth`, tidak dikembalikan dalam JSON atau Web Storage. JWT dibatasi ke HS256 dan respons autentikasi `no-store`. Cookie production `Secure` dan `SameSite=None`; CSP membatasi script ke same-origin. Origin HTTPS/CORS, TLS, dan header host `frame-ancestors 'none'` serta `X-Content-Type-Options: nosniff` tetap perlu diverifikasi saat deployment. |
| Pengiriman reminder | **BLOCKED untuk pengiriman otomatis** | Provider pesan dan integrasi delivery receipt belum tersedia. Status `sent` saat ini hanya mencatat konfirmasi manual. |

## Status komponen

| Komponen | Status | Bukti / batasan |
|---|---|---|
| Migrasi bersih sampai 8284 | **PASS** | PostgreSQL 18.6 kosong menjalankan seluruh 42 migrasi; migrasi 8259–8284 tercatat masing-masing sekali. |
| Ownership dan pemisahan runtime role | **PASS pada disposable** | Provisioning membuat database milik `gymnasium_owner`; migrator `NOINHERIT` hanya dapat `SET ROLE` owner; API, scheduler, dan user-admin login terpisah dan bukan anggota role lain. Tidak ada role runtime dengan atribut elevated. Eksekusi pada akun deployment produksi tidak dilakukan. |
| Scheduler provisioning 8269 | **PASS** | Scheduler memakai login `gymnasium_scheduler`; ACL dan provenance mapping contract v2 datang dari migration 8269, tanpa grant manual scheduler. API tidak dapat mengakses ledger ingestion secara langsung. |
| API ACL akhir `customers` dan `attendances` | **PASS pada disposable** | Provisioning memberi SELECT kolom minimum dan tidak table-level SELECT untuk `gymnasium_app`; fixture test tidak menambah grant kepada aplikasi. Migration 8272 menggantikan grant staged pre-8259. |
| API ACL follow-up dan reminder | **PASS pada disposable** | Migration 8280–8283 memberi INSERT/UPDATE/SELECT hanya pada kolom yang dipakai oleh event, approval/review, dan history. Table-level SELECT/INSERT/UPDATE/DELETE tetap ditolak. |
| User administration | **PASS pada disposable** | Bootstrap menciptakan `gymnasium_user_admin` sebagai `LOGIN NOINHERIT`; koneksi langsung berhasil dan ACL user terbatas. Tidak dapat membaca password hash, `DELETE`, atau memakai owner role. Script bootstrap Admin diarahkan ke pool ini. |
| Trusted Attendance | **PASS** | PostgreSQL 18.6 disposable; 20/20 lulus, termasuk event append-only, idempotency, concurrency, rollback, authorization, dan scope lokasi. |
| Schedule Master | **PASS** | PostgreSQL 18.6 disposable; 4/4 lulus, termasuk isolasi lokasi. |
| Schedule dan Location Mapping | **PASS** | PostgreSQL 18.6 disposable; 7/7 lulus, termasuk create/update/archive, FK, scope lokasi, serta penolakan akses Customer. |
| Customer Portal | **PASS** | PostgreSQL 18.6 disposable; 30/30 lulus pada rerun setelah login limiter, termasuk migrasi 8284, batas/rate reset, lintas endpoint, isolasi akun, login/session, linking, soft-delete, Admin/SPV, Staff denial, dan data self-service. |
| AI Priority — fallback | **PASS** | Tanpa model terlatih, response `deferred`, `priority: null`, blocker eksplisit; tidak diturunkan menjadi Low. |
| AI Priority — prediksi produksi | **BLOCKED** | Model dan ground truth yang disetujui belum tersedia. |
| GenAI draft dengan provider mock | **PASS** | PostgreSQL integration 4/4; mock lokal menghasilkan draft pending approval, consent diperiksa sebelum provider dipanggil, dan review/approval tetap location-scoped. |
| GenAI unavailable | **PASS** | Provider unavailable tidak menyimpan draft palsu atau mengklaim generation berhasil. |
| Anthropic produksi | **BLOCKED** | Provider produksi belum dikonfigurasi dan tidak divalidasi. GenAI tetap unavailable secara default. |
| Reminder Scheduler dan delivery eligibility | **PASS** | PostgreSQL integration 5/5 mencakup eligibility, consent, lokasi, idempotency, concurrency, cancel, retry, shutdown, serta API approval/history. Semua outbound message/provider request diblokir. |
| Reporting | **PASS** | PostgreSQL integration 1/1; akses lintas lokasi ditolak dan tanggal daily/trend disajikan konsisten dalam kalender Asia/Jakarta. |
| Delivery aktual / bukti receipt | **BLOCKED** | Tidak ada provider/webhook. Status `sent` dan respons sukses hanya mencatat konfirmasi manual; `deliveryEvidence` menyatakan provider `not_integrated` dan receipt `unavailable`. `no_response` berarti balasan pelanggan belum tercatat setelah konfirmasi manual. |
| Frontend | **PASS** | 32/32 unit/regression test, ESLint, dan production build lulus pada pemeriksaan terbaru. |

## Audit migration dan provisioning role

- **8259:** Customer Portal linking; fungsi `SECURITY DEFINER` dengan search path terkunci, owner `gymnasium_owner`, ACL tabel linking ditutup untuk runtime, dan customer write columns dibatasi. Provisioner memberi grant customer SELECT sementara sebelum migration ini.
- **8260–8262:** perbaikan rate limit dan pemrosesan kandidat HMAC; ownership dan hak eksekusi fungsi diverifikasi.
- **8263–8264:** attendance operation/event heads dan status events; runtime memakai fungsi tepercaya dengan otorisasi lokasi, bukan write langsung ke ledger.
- **8265:** mencabut write runtime API pada master jadwal global.
- **8266:** rate limit registrasi Customer melalui fungsi owner-controlled.
- **8267:** ekstraksi fitur priority yang bounded/as-of; tidak memasang model atau menetapkan label ground truth.
- **8268:** metadata audit draft; tidak mengaktifkan provider dan tidak mengirim pesan.
- **8269:** provisioning least-privilege untuk `gymnasium_scheduler` dan mapping `scheduler` contract v2; tidak memberi ownership, `DELETE`, `TRUNCATE`, superuser, atau akses API ke ledger.
- **8270–8271:** memperluas grants runtime API/dashboard yang sudah terdaftar secara eksplisit; tidak menambah akses ke ledger privat.
- **8272:** menghapus table-level dan column-level SELECT API lama dari `customers` dan `attendances`, lalu memberi column-level SELECT persis pada `customers(id,name,email,phone,gender,address,status,user_id,created_at,updated_at)` dan `attendances(id,schedule_id,customer_id,recorded_by,checked_in_at,created_at,status,notes)`. Ownership tetap `gymnasium_owner`; role scheduler/user-admin tetap terpisah; RLS tidak diaktifkan.
- **8273–8278:** memberi akses minimum untuk schedule-master/location mapping, Customer phone identity, serta pembacaan `users.created_at`; role owner dan runtime tetap terpisah.
- **8279:** memberi akses draft recommendation yang column-scoped.
- **8280:** memberi `INSERT` kolom tertentu pada `followup_events`; tidak memberi table-level `INSERT`, `UPDATE`, atau `DELETE`.
- **8281:** menambah hanya `SELECT(approved_by, approved_at, sent_by)` untuk API pada `reminders`.
- **8282:** memberi hanya kolom `followups` yang dipakai create/approve dan kolom status/review yang dipakai update recommendation; tanpa table-level write.
- **8283:** memberi hanya kolom `reminder_events` yang dipakai endpoint history; tanpa table-level SELECT atau write tambahan.
- **8284:** menyimpan hanya fingerprint HMAC dan waktu kegagalan/reservasi, dengan tabel privat owner-owned. API mendapat `EXECUTE` saja pada fungsi rate limiter; scheduler dan user-admin tidak mendapat akses. Batas lima kegagalan per 15 menit dibagi antara Employee dan Customer Login.
- **8257:** hak user-admin dibatasi per kolom. Karena `gymnasium_app` tidak mendapat hak insert user, `seed:admin` kini memakai `getUserAdminPool()` alih-alih pool API. Script tidak dijalankan karena batasan seed; login dan ACL user-admin diverifikasi langsung di bootstrap disposable.
- Migration tidak membuat database login role. Role creation, secret, staged API ACL, dan final column-level verification tetap tanggung jawab proses provisioning resmi.

Provisioning production kini tersedia melalui `backend` `npm run database:provision`; hanya validasi disposable yang dilakukan, bukan akses atau perubahan pada resource produksi. Rincian role, ACL, dan urutan database kosong ada di [deployment.md](./deployment.md).

## Alur MVP yang diverifikasi

Scheduler → reminder eligible dan pending → AI Priority `deferred` (bukan Low) → GenAI mock draft → approval SPV → delivery eligibility. Kanal pesan tidak dipanggil. `sent` tidak dihitung sebagai bukti delivery.

## Bukti verifikasi terbaru

| Pemeriksaan | Hasil |
|---|---|
| Provisioning resmi dari database kosong PostgreSQL 18.6 | **PASS; 42/42 migrasi diterapkan, termasuk 8259–8284** |
| Trusted Attendance integration | **20 passed, 0 failed** |
| Priority Classification integration | **3 passed, 0 failed** |
| Schedule Master integration | **4 passed, 0 failed** |
| Schedule / Location Mapping integration | **7 passed, 0 failed** |
| GenAI local-mock integration | **4 passed, 0 failed** |
| GenAI provider / manual delivery-status focused tests | **9 passed, 0 failed; provider mocked, no external messages sent** |
| Reminder Scheduler/API integration | **5 passed, 0 failed; outbound requests blocked** |
| Reporting integration | **1 passed, 0 failed** |
| Customer Portal integration | **30 passed, 0 failed pada rerun; mencakup migration 8284, login limiter, dan health/readiness; database disposable dan container dibersihkan** |
| Total integration PostgreSQL | **74 passed, 0 failed (kumulatif: 71 baseline sebelumnya + 3 pemeriksaan Customer Portal baru; suite lain tidak dijalankan ulang pada tahap ini)** |
| Backend `npm test` | **101 passed, 0 failed; includes the 5 priority evaluator checks.** |
| Health/error-log focused tests | **6 passed, 0 failed; readiness 200/503 dan redaksi log diverifikasi** |
| Frontend `npm test` | **32 passed, 0 failed** |
| ESLint backend dan frontend | **PASS** |
| Frontend production build | **PASS**; built to a temporary output directory with `VITE_API_URL=/api`, CSP verified, output removed. |
| Priority evaluator | **5 passed, 0 failed**; synthetic CLI demonstration only (baseline accuracy 0.333, demo model 0.667, n=3); no approved real test set/model exists. |
| Documentation relative links | **PASS**; 13 Markdown documents checked. |
| `git diff --check` | **PASS** |
| Ownership/ACL efektif | **PASS**; database dimiliki `gymnasium_owner`; owner `NOLOGIN`; `gymnasium_app` bukan superuser, tidak BYPASSRLS, bukan anggota owner; table-level SELECT/INSERT/UPDATE/DELETE/TRUNCATE pada follow-up/reminder tables tetap false. |

Reporting regression sebelumnya mengungkap pergeseran tanggal saat PostgreSQL `DATE` diparse menjadi objek JavaScript lalu diserialisasi sebagai UTC. Repository kini mengembalikan tanggal sebagai teks kalender, dan regression memverifikasi bucket Asia/Jakarta. Test Customer fixture memakai waktu dasar tunggal agar expiry tidak melampaui batas 15 menit karena selisih microseconds. Trusted Attendance dan Reminder Scheduler fixtures menggunakan nomor telepon numerik yang memenuhi constraint Customer.

## Dokumen rilis

- [Installation and operations](./installation-and-operations.md)
- [Deployment roles and migration audit](./deployment.md)
- [Features and limitations](./features-and-limitations.md)
- [Safe capstone demo checklist](./capstone-demo-checklist.md)
- [Ground-truth annotation format](./ground-truth-annotation-format.md)
- [Priority model evaluation](./priority-model-evaluation.md)
- [Prompt engineering](./prompt-engineering.md)
- [System architecture](./architecture.md)
- [Database schema overview](./database-schema.md)
- [API reference](./api-reference.md)
- [Admin operations](./admin-operations.md)
- [GenAI draft generation](./genai-draft-generation.md)

## Syarat menghapus BLOCKED

1. Sediakan model AI Priority beserta ground truth berlabel yang ditinjau dan metrik evaluasi yang disetujui, atau pertahankan fitur sebagai deferred.
2. Jika rilis menjanjikan GenAI, konfigurasi dan validasi provider Anthropic produksi; jika belum, tetap tampilkan unavailable.
3. Implementasikan provider delivery dan bukti receipt yang terpisah dari konfirmasi `sent`, atau dokumentasikan delivery manual sebagai batasan produk.
4. Pertahankan Staff sebagai role historis yang tidak didukung pada rilis; jangan hapus akun, attendance history, assignment history, atau audit actor yang sudah ada.
Verdict keseluruhan tetap **BLOCKED** untuk klaim fitur produksi yang memerlukan model Priority tervalidasi, provider GenAI produksi, atau delivery receipt nyata. Regression disposable saat ini lulus; hasil tersebut bukan bukti deployment production maupun integrasi provider eksternal.

## Implementation and disposable reminder QA update — 13 December 2026

- Without provider configuration, reminder and follow-up drafting now creates
  a local contextual template (`local_template`) from permitted server-side
  customer, membership, schedule, location, and operational-priority context.
  The draft remains editable and requires SPV review. A configured Anthropic
  provider receives only a generic intent prompt; the backend appends safe
  context locally.
- Priority inference remains live `deferred` with `priority: null`. A generated
  synthetic research artifact may provide a separate `shadowInference`, which
  is explicitly marked research-only and does not change live priorities or
  drafts. Synthetic proxy-label evaluation is a pipeline smoke test, not model
  performance evidence, and does not record approved ML lineage.
- Reminder UI QA used a disposable PostgreSQL 18.6 database on port 55441 with
  10 synthetic Bintaro customers (5 consent enabled, 5 disabled). Two
  consented flows passed local draft generation, SPV approval, and simulated
  `sent`; one ended in `responded` and the other in `no_response`. The
  no-consent case blocked draft generation and approval. Final database states
  were one `responded`/approved reminder and one `no_response`/approved
  reminder; the other eight remained scheduled/pending. The “Sent” step was
  simulated only on these disposable synthetic records; no external message
  was sent.
- The disposable catalog recorded 46 migrations, including 8259–8288. The
  database owner remained `gymnasium_owner`; runtime roles were non-elevated
  and separate. The observed API connection used `gymnasium_app`; table-level
  SELECT remained denied where access is granted through the documented
  column-scoped ACLs. This reminder-flow run did not invoke the official
  database provisioner and is not new evidence for production provisioning.
- Cleanup removed the named disposable container and its temporary Vite
  environment directory; API/UI and port 55441 listeners were stopped. The
  existing protected QA container on port 55432 remained present. Main and
  protected databases were not used for this flow.

These focused UI/database checks do not replace the integration suites or
deployment verification listed in the historical snapshot above. They confirm
the current local-draft and manual-status behavior on the isolated fixture
only.
