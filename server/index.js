import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { initSchema, db, UPLOADS_DIR, getStorageInfo } from './db.js';
import { seedDatabase } from './seed.js';
import { syncAutoScheduledExams } from './schedule.js';
import studentRoutes from './routes/student.js';
import adminRoutes from './routes/admin.js';
import webhookRoutes from './routes/webhook.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Initialize SQLite schema & seed sample data on first run
initSchema();
seedDatabase();
syncAutoScheduledExams();

// Background scheduler: auto-starts & auto-ends scheduled exams every 10 seconds
setInterval(() => {
  try {
    syncAutoScheduledExams();
  } catch (err) {
    console.error('Scheduler sync error:', err.message);
  }
}, 10000).unref();

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Trust Railway / reverse proxy headers (HTTPS & real client IP for rate limiter)
app.set('trust proxy', 1);

// Security headers (configured for seamless Google Forms iframe embedding & OAuth popups)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
        frameSrc: [
          "'self'",
          'https://docs.google.com',
          'https://*.google.com',
          'https://forms.gle',
          'https://*.googleusercontent.com',
          'https://*.gstatic.com',
          'https:',
        ],
        connectSrc: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);

app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '15mb' }));

// Rate limiters on auth & webhook endpoints
const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan login. Silakan tunggu beberapa menit.' },
});

const webhookLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Batas permintaan webhook terlampaui.' },
});

app.use('/api/student/login', authLimiter);
app.use('/api/admin/login', authLimiter);
app.use('/api/webhook', webhookLimiter);

// API Routes
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'PORTAL UJIAN ONLINE — SMA KHAIRUL ULUM',
    server_now: new Date().toISOString(),
  });
});

app.use('/api/student', studentRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/webhook', webhookRoutes);

// Serve uploaded custom logos and media assets
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '1h' }));

// Built-in responsive Demo Google Form simulator (so seeded exams render an interactive
// embedded exam form out-of-the-box and trigger the real verification webhook pipeline)
app.get('/demo-form', (req, res) => {
  const examCode = String(req.query.exam || 'PAS-MTK-2026').replace(/[^A-Z0-9-_]/gi, '');
  const exam = db.prepare(`
    SELECT e.*, sub.name as subject_name, t.full_name as teacher_name
    FROM exams e
    JOIN subjects sub ON sub.id = e.subject_id
    JOIN teachers t ON t.id = e.teacher_id
    WHERE e.exam_code = ?
  `).get(examCode);

  const title = exam ? exam.title : 'Formulir Ujian Simulasi — SMA KHAIRUL ULUM';
  const subject = exam ? exam.subject_name : 'Mata Pelajaran';
  const teacher = exam ? exam.teacher_name : 'Guru Pengampu';

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    * { box-sizing: border-box; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    body { margin: 0; padding: 20px 14px 48px; background: #f0f4f9; color: #1e293b; }
    .container { max-width: 680px; margin: 0 auto; }
    .card { background: #fff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 22px 24px; margin-bottom: 14px; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
    .header-card { border-top: 10px solid #1d4ed8; }
    .badge { display: inline-block; background: #dbeafe; color: #1e40af; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; letter-spacing: .04em; margin-bottom: 10px; }
    h1 { margin: 0 0 6px; font-size: 22px; color: #0f172a; }
    .meta { font-size: 13px; color: #475569; line-height: 1.5; margin: 0; }
    .req { color: #dc2626; }
    label.q-title { display: block; font-weight: 600; font-size: 15px; margin-bottom: 12px; color: #0f172a; }
    input[type="text"] { width: 100%; padding: 11px 14px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; outline: none; transition: border .15s; }
    input[type="text"]:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,.15); }
    .opt { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; margin-bottom: 8px; cursor: pointer; font-size: 14px; transition: all .15s; }
    .opt:hover { background: #f8fafc; border-color: #93c5fd; }
    .opt input { width: 16px; height: 16px; accent-color: #2563eb; }
    .actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    button.submit-btn { background: #1d4ed8; color: #fff; border: none; border-radius: 8px; padding: 12px 28px; font-size: 15px; font-weight: 600; cursor: pointer; transition: background .15s; }
    button.submit-btn:hover { background: #1e40af; }
    button.submit-btn:disabled { opacity: .6; cursor: not-allowed; }
    .note { font-size: 12px; color: #64748b; }
    .success-box { display: none; background: #ecfdf5; border: 1px solid #6ee7b7; border-radius: 12px; padding: 28px 24px; text-align: center; }
    .success-box h2 { margin: 0 0 8px; color: #065f46; font-size: 20px; }
    .success-box p { margin: 0; color: #047857; font-size: 14px; line-height: 1.6; }
    .err { color: #dc2626; font-size: 13px; margin-top: 8px; display: none; }
  </style>
</head>
<body>
  <div class="container">
    <div class="card header-card">
      <div class="badge">SIMULASI GOOGLE FORMS EMBED — SMA KHAIRUL ULUM</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="meta">Mata Pelajaran: <strong>${escapeHtml(subject)}</strong> &bull; Pengampu: <strong>${escapeHtml(teacher)}</strong><br/>
      Formulir ini mensimulasikan tampilan <code>Google Forms (?embedded=true)</code> dan terhubung ke pipeline verifikasi <strong>Google Sheets &rarr; Apps Script Webhook</strong>.</p>
    </div>

    <form id="examForm">
      <div class="card">
        <label class="q-title" for="nisn">1. Masukkan NISN Peserta <span class="req">*</span></label>
        <input type="text" id="nisn" name="nisn" required placeholder="Contoh: 0081234501" autocomplete="off" />
      </div>

      <div class="card">
        <label class="q-title" for="exam_code">2. Kode Ujian <span class="req">*</span></label>
        <input type="text" id="exam_code" name="exam_code" required value="${escapeHtml(examCode)}" />
      </div>

      <div class="card">
        <label class="q-title">3. Jika f(x) = 3x&sup2; - 4x + 5, maka nilai turunan pertama f'(2) adalah... <span class="req">*</span></label>
        <label class="opt"><input type="radio" name="q1" value="A" required /> A. 6</label>
        <label class="opt"><input type="radio" name="q1" value="B" /> B. 8</label>
        <label class="opt"><input type="radio" name="q1" value="C" /> C. 10</label>
        <label class="opt"><input type="radio" name="q1" value="D" /> D. 12</label>
      </div>

      <div class="card">
        <label class="q-title">4. Prinsip keamanan utama dalam sistem CBT berbasis web yang terintegrasi Google Forms adalah... <span class="req">*</span></label>
        <label class="opt"><input type="radio" name="q2" value="A" required /> A. Mengandalkan tombol selesai lokal tanpa verifikasi server</label>
        <label class="opt"><input type="radio" name="q2" value="B" /> B. Verifikasi pengiriman melalui Google Sheets &amp; Apps Script Webhook serta sinkronisasi timer server</label>
        <label class="opt"><input type="radio" name="q2" value="C" /> C. Menyimpan seluruh timer hanya di browser siswa</label>
        <label class="opt"><input type="radio" name="q2" value="D" /> D. Mengizinkan login ganda dari berbagai perangkat sekaligus</label>
      </div>

      <div class="card">
        <label class="q-title" for="q3">5. Tuliskan pernyataan singkat mengenai kesiapan belajar Anda semester ini:</label>
        <input type="text" id="q3" name="q3" placeholder="Jawaban singkat Anda..." />
      </div>

      <div class="actions">
        <button type="submit" class="submit-btn" id="submitBtn">Kirim Jawaban (Submit Form)</button>
        <span class="note">Respons akan otomatis dikirim ke webhook verifikasi portal.</span>
      </div>
      <div class="err" id="errBox"></div>
    </form>

    <div class="success-box" id="successBox">
      <h2>&#10004; Jawaban Formulir Berhasil Dikirim!</h2>
      <p id="successMsg">Respons Anda telah diterima oleh simulasi Google Sheets dan diverifikasi otomatis oleh Portal Ujian Online SMA KHAIRUL ULUM.</p>
    </div>
  </div>

  <script>
    const form = document.getElementById('examForm');
    const submitBtn = document.getElementById('submitBtn');
    const errBox = document.getElementById('errBox');
    const successBox = document.getElementById('successBox');
    const successMsg = document.getElementById('successMsg');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.style.display = 'none';
      submitBtn.disabled = true;
      submitBtn.textContent = 'Mengirim & Memverifikasi...';

      const fd = new FormData(form);
      const payload = {
        nisn: fd.get('nisn'),
        exam_code: fd.get('exam_code'),
        answers: { q1: fd.get('q1'), q2: fd.get('q2'), q3: fd.get('q3') }
      };

      try {
        const res = await fetch('/api/webhook/demo-form-submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal mengirim formulir.');
        form.style.display = 'none';
        successBox.style.display = 'block';
        successMsg.textContent = data.notes || 'Respons berhasil dikirim dan diverifikasi!';
      } catch (err) {
        errBox.textContent = err.message;
        errBox.style.display = 'block';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Kirim Jawaban (Submit Form)';
      }
    });
  </script>
</body>
</html>`);
});

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Serve built React frontend in production (never cache index.html so updates appear immediately on reload)
if (fs.existsSync(DIST_DIR)) {
  app.use(
    express.static(DIST_DIR, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    })
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile('index.html', { root: DIST_DIR });
  });
}

// Global error handler
app.use((err, req, res, _next) => {
  console.error('Unhandled API error:', err);
  res.status(500).json({ error: 'Terjadi kesalahan internal server.' });
});

app.listen(PORT, '0.0.0.0', () => {
  const storage = getStorageInfo();
  console.log(`PORTAL UJIAN ONLINE — SMA KHAIRUL ULUM aktif di http://localhost:${PORT}`);
  console.log(`Penyimpanan Database: ${storage.db_path} (${storage.persistent ? 'PERMANEN' : 'SEMENTARA - PASANG VOLUME RAILWAY'})`);
  try {
    const nets = os.networkInterfaces();
    const lanIps = [];
    for (const iface of Object.values(nets)) {
      for (const addr of iface || []) {
        if (addr.family === 'IPv4' && !addr.internal) lanIps.push(addr.address);
      }
    }
    if (lanIps.length) {
      console.log(`Akses Android / iPhone (Wi-Fi lokal): ${lanIps.map((ip) => `http://${ip}:${PORT}`).join(' | ')}`);
    }
  } catch {}
});
