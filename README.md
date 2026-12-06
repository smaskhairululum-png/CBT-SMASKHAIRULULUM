# PORTAL UJIAN ONLINE — SMA KHAIRUL ULUM

Aplikasi **Computer Based Test (CBT) Portal Ujian Online Berbasis Web** terintegrasi **Google Forms (Embed/iframe)** dan **verifikasi otomatis melalui Google Sheets + Google Apps Script Webhook**.

Dirancang responsif untuk **Android, iPhone (iOS), Tablet, Laptop, dan Komputer Desktop** dengan antarmuka modern berbahasa Indonesia.

## Arsitektur & Teknologi
- **Backend**: Node.js + Express 5 + SQLite (`node:sqlite` dengan WAL mode & foreign keys)
- **Real-time**: Server-Sent Events (SSE) untuk notifikasi pelanggaran & verifikasi pengiriman secara langsung
- **Frontend**: React 19 + Vite + Tailwind CSS v4 + Lucide Icons
- **Keamanan**: Hashing password `scrypt`, cookie HTTP-only & token sesi, pembatasan 1 sesi aktif per siswa (`device_fingerprint`), rate limiting, Helmet CSP, validasi `X-Webhook-Secret` timing-safe
- **Excel**: Import & Export data siswa `.xlsx` + unduh template Excel via SheetJS (`xlsx`)

## Fitur Utama
1. **Login Siswa (Nama Lengkap + NISN)**: Validasi ketat terhadap database siswa, anti login ganda lintas perangkat, konfirmasi identitas + tata tertib ujian.
2. **Strict Exam Mode**: Fullscreen API wajib saat memulai ujian, pemantauan keluar layar penuh, Page Visibility API, Window Blur/Focus (dengan pengecualian fokus ke dalam `<iframe>` Google Forms), peringatan bertingkat (1, 2, 3/Serius + notifikasi admin + flag berisiko), timer tersinkronisasi server, dan pemulihan sesi otomatis saat refresh/putus koneksi.
3. **Integrasi Google Forms & Verifikasi Google Sheets**: Embed responsif (`?embedded=true`), konversi URL otomatis, dan endpoint aman `POST /api/webhook/google-forms` yang dipanggil oleh trigger `onFormSubmit` Google Apps Script. Generator kode `Code.gs` siap salin tersedia langsung di Dashboard Admin.
4. **Dashboard Admin Lengkap**: Statistik real-time, Manajemen Siswa (CRUD + Import/Export Excel + pencarian & filter kelas), Manajemen Kelas (termasuk daftar siswa per kelas), Manajemen Guru, Manajemen Mata Pelajaran, Manajemen Ujian, Monitoring Sesi & Pelanggaran real-time, serta Panduan **Android Lock Task Mode & ChromeOS Kiosk Mode**.

## Cara Menjalankan
```bash
npm install
npm run build
npm start
```
Aplikasi berjalan di `http://localhost:3000` (Siswa: `/`, Admin: `/admin`).

## Akun Bawaan (Data Contoh SMA KHAIRUL ULUM)
- **Admin**: Username `admin`, Password `admin123` (atau `proktor` / `proktor123`)
- **Contoh Siswa**:
  - Nama: `Ahmad Zaki Pratama` | NISN: `0081234501` | Kelas: `XII MIPA 1`
  - Nama: `Aisyah Putri Ramadhani` | NISN: `0081234502` | Kelas: `XII MIPA 1`
  - Nama: `Fajar Nugroho` | NISN: `0081234505` | Kelas: `XII IPS 1`

## Menjalankan Pengujian Otomatis
```bash
npm run test:api
```
