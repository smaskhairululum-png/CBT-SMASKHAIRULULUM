import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RAILWAY_VOLUME = (process.env.RAILWAY_VOLUME_MOUNT_PATH || '').trim();
const DATA_DIR = (process.env.DATA_DIR || '').trim() || RAILWAY_VOLUME || path.join(ROOT_DIR, 'data');
const DB_PATH = (process.env.DB_PATH || '').trim() || path.join(DATA_DIR, 'portal_ujian.db');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export function getStorageInfo() {
  const isRailway = Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_PROJECT_ID ||
      process.env.RAILWAY_SERVICE_ID ||
      process.env.RAILWAY_STATIC_URL
  );
  const volumeMounted = Boolean(RAILWAY_VOLUME || process.env.DATA_DIR || process.env.DB_PATH);
  return {
    is_railway: isRailway,
    volume_mounted: volumeMounted,
    volume_mount_path: RAILWAY_VOLUME || '',
    data_dir: DATA_DIR,
    db_path: DB_PATH,
    uploads_dir: UPLOADS_DIR,
    persistent: !isRailway || volumeMounted,
  };
}

export const db = new DatabaseSync(DB_PATH);

// Performance and integrity pragmas
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      grade_level TEXT NOT NULL,
      homeroom_teacher TEXT DEFAULT '',
      academic_year TEXT NOT NULL DEFAULT '2026/2027',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nip TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nisn TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      class_id INTEGER NOT NULL,
      photo_url TEXT DEFAULT '',
      gender TEXT DEFAULT 'L',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_locked_violation INTEGER NOT NULL DEFAULT 0,
      lock_reason TEXT DEFAULT '',
      is_blocked_exam INTEGER NOT NULL DEFAULT 0,
      block_reason TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      subject_id INTEGER NOT NULL,
      teacher_id INTEGER NOT NULL,
      exam_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 90,
      google_form_url TEXT NOT NULL,
      embed_url TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      auto_start_schedule INTEGER NOT NULL DEFAULT 1,
      max_violations INTEGER NOT NULL DEFAULT 3,
      auto_finish_on_timeout INTEGER NOT NULL DEFAULT 1,
      require_fullscreen INTEGER NOT NULL DEFAULT 1,
      security_config TEXT DEFAULT '',
      instructions TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT,
      FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS exam_classes (
      exam_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      PRIMARY KEY (exam_id, class_id),
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exam_sessions (
      id TEXT PRIMARY KEY,
      student_id INTEGER NOT NULL,
      exam_id INTEGER NOT NULL,
      session_token TEXT NOT NULL UNIQUE,
      device_fingerprint TEXT NOT NULL,
      device_info TEXT DEFAULT '{}',
      ip_address TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'belum_dimulai',
      submission_status TEXT NOT NULL DEFAULT 'belum_mengirim',
      rules_accepted_at TEXT,
      logged_in_at TEXT NOT NULL DEFAULT (datetime('now')),
      started_at TEXT,
      ends_at TEXT,
      last_heartbeat_at TEXT NOT NULL DEFAULT (datetime('now')),
      submitted_claimed_at TEXT,
      verified_at TEXT,
      ended_at TEXT,
      violation_count INTEGER NOT NULL DEFAULT 0,
      is_flagged_risk INTEGER NOT NULL DEFAULT 0,
      is_fullscreen INTEGER NOT NULL DEFAULT 0,
      admin_notes TEXT DEFAULT '',
      UNIQUE (student_id, exam_id),
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS violations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      student_id INTEGER NOT NULL,
      exam_id INTEGER NOT NULL,
      violation_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
      returned_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      details TEXT DEFAULT '',
      acknowledged INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (session_id) REFERENCES exam_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS submission_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER,
      student_id INTEGER,
      session_id TEXT,
      nisn_received TEXT DEFAULT '',
      exam_code_received TEXT DEFAULT '',
      respondent_email TEXT DEFAULT '',
      form_response_id TEXT DEFAULT '',
      submitted_at TEXT,
      received_at TEXT NOT NULL DEFAULT (datetime('now')),
      raw_payload TEXT DEFAULT '{}',
      match_status TEXT NOT NULL DEFAULT 'unmatched',
      notes TEXT DEFAULT '',
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE SET NULL,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
      FOREIGN KEY (session_id) REFERENCES exam_sessions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_type TEXT NOT NULL,
      actor_id TEXT DEFAULT '',
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      ip_address TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_students_nisn ON students(nisn);
    CREATE INDEX IF NOT EXISTS idx_students_class ON students(class_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_student ON exam_sessions(student_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_exam ON exam_sessions(exam_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_token ON exam_sessions(session_token);
    CREATE INDEX IF NOT EXISTS idx_violations_session ON violations(session_id);
    CREATE INDEX IF NOT EXISTS idx_violations_exam ON violations(exam_id);
    CREATE INDEX IF NOT EXISTS idx_verifications_nisn ON submission_verifications(nisn_received);
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at DESC);
  `);

  // Safe migrations for existing databases
  const studentCols = db.prepare(`PRAGMA table_info(students)`).all().map((c) => c.name);
  if (!studentCols.includes('is_locked_violation')) {
    db.exec(`ALTER TABLE students ADD COLUMN is_locked_violation INTEGER NOT NULL DEFAULT 0`);
  }
  if (!studentCols.includes('lock_reason')) {
    db.exec(`ALTER TABLE students ADD COLUMN lock_reason TEXT DEFAULT ''`);
  }
  if (!studentCols.includes('is_blocked_exam')) {
    db.exec(`ALTER TABLE students ADD COLUMN is_blocked_exam INTEGER NOT NULL DEFAULT 0`);
  }
  if (!studentCols.includes('block_reason')) {
    db.exec(`ALTER TABLE students ADD COLUMN block_reason TEXT DEFAULT ''`);
  }
  const examCols = db.prepare(`PRAGMA table_info(exams)`).all().map((c) => c.name);
  if (!examCols.includes('auto_start_schedule')) {
    db.exec(`ALTER TABLE exams ADD COLUMN auto_start_schedule INTEGER NOT NULL DEFAULT 0`);
  }
  if (!examCols.includes('security_config')) {
    db.exec(`ALTER TABLE exams ADD COLUMN security_config TEXT DEFAULT ''`);
  }

  // Ensure default settings exist (all built-in app security active out-of-the-box without requiring Apps Script)
  const defaultSettings = {
    app_name: 'PORTAL UJIAN ONLINE',
    app_logo: '/logo-sma-ku.svg',
    school_name: 'SMA KHAIRUL ULUM',
    school_address: 'Jl. Pendidikan No. 45, Indonesia',
    default_max_violations: '3',
    webhook_secret: process.env.WEBHOOK_SECRET || `sku_${crypto.randomBytes(20).toString('hex')}`,
    timeout_policy: 'lock_and_wait_verification',
    verification_mode: 'direct_app',
    enable_fullscreen_lock: '1',
    enable_anti_split_screen: '1',
    enable_anti_notification_bubble: '1',
    enable_anti_screenshot: '1',
    enable_anti_copy_paste: '1',
    enable_anti_devtools: '1',
    enable_anti_multi_tab: '1',
    enable_watermark: '1',
    enable_sound_alerts: '1',
    violation_limit_action: 'lock_and_logout',
    exam_rules: JSON.stringify([
      'Peserta wajib memastikan data identitas (Nama Lengkap, NISN, dan Kelas) sudah benar sebelum memulai ujian.',
      'Seluruh keamanan ujian aktif langsung di dalam aplikasi: Wajib Fullscreen, Anti Split-Screen/Floating Window, Anti Pindah Tab/Aplikasi, Anti Multi-Tab, dan Anti Salin-Tempel.',
      'PERHATIAN: Jika peserta mencapai batas pelanggaran maksimal, akun peserta akan TERKUNCI OTOMATIS, sesi & soal direset, dan peserta langsung diarahkan ke halaman Login. Akun tidak dapat mengerjakan ujian sebelum direset oleh Admin/Pengawas.',
      'Layar ujian dilindungi Watermark Identitas dinamis dan alarm notifikasi otomatis. Setiap pelanggaran tercatat di server beserta durasinya dan dilaporkan langsung ke pengawas.',
      'Dilarang menggunakan akun yang sama pada perangkat lain secara bersamaan. Timer berjalan berdasarkan waktu server.',
      'Pastikan Anda menekan tombol KIRIM / SUBMIT di dalam Google Forms sebelum menekan tombol Selesai & Kumpulkan Ujian pada aplikasi.'
    ])
  };

  const insertSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }
}

export function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(key, String(value));
}

export function getAllSettings() {
  const rows = db.prepare('SELECT key, value, updated_at FROM settings').all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

export function getGlobalSecurityConfig() {
  const s = getAllSettings();
  return {
    verification_mode: s.verification_mode || 'direct_app',
    enable_fullscreen_lock: s.enable_fullscreen_lock !== '0',
    enable_anti_split_screen: s.enable_anti_split_screen !== '0',
    enable_anti_notification_bubble: s.enable_anti_notification_bubble !== '0',
    enable_anti_screenshot: s.enable_anti_screenshot !== '0',
    enable_anti_copy_paste: s.enable_anti_copy_paste !== '0',
    enable_anti_devtools: s.enable_anti_devtools !== '0',
    enable_anti_multi_tab: s.enable_anti_multi_tab !== '0',
    enable_watermark: s.enable_watermark !== '0',
    enable_sound_alerts: s.enable_sound_alerts !== '0',
    violation_limit_action: s.violation_limit_action || 'lock_and_logout',
  };
}

export function getEffectiveExamSecurityConfig(examRow) {
  const base = getGlobalSecurityConfig();
  if (!examRow || !examRow.security_config) return base;
  try {
    const parsed =
      typeof examRow.security_config === 'string'
        ? JSON.parse(examRow.security_config)
        : examRow.security_config;
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      verification_mode: parsed.verification_mode || base.verification_mode,
      enable_fullscreen_lock:
        parsed.enable_fullscreen_lock !== undefined ? Boolean(parsed.enable_fullscreen_lock) : base.enable_fullscreen_lock,
      enable_anti_split_screen:
        parsed.enable_anti_split_screen !== undefined
          ? Boolean(parsed.enable_anti_split_screen)
          : base.enable_anti_split_screen,
      enable_anti_notification_bubble:
        parsed.enable_anti_notification_bubble !== undefined
          ? Boolean(parsed.enable_anti_notification_bubble)
          : base.enable_anti_notification_bubble,
      enable_anti_screenshot:
        parsed.enable_anti_screenshot !== undefined ? Boolean(parsed.enable_anti_screenshot) : base.enable_anti_screenshot,
      enable_anti_copy_paste:
        parsed.enable_anti_copy_paste !== undefined ? Boolean(parsed.enable_anti_copy_paste) : base.enable_anti_copy_paste,
      enable_anti_devtools:
        parsed.enable_anti_devtools !== undefined ? Boolean(parsed.enable_anti_devtools) : base.enable_anti_devtools,
      enable_anti_multi_tab:
        parsed.enable_anti_multi_tab !== undefined ? Boolean(parsed.enable_anti_multi_tab) : base.enable_anti_multi_tab,
      enable_watermark:
        parsed.enable_watermark !== undefined ? Boolean(parsed.enable_watermark) : base.enable_watermark,
      enable_sound_alerts:
        parsed.enable_sound_alerts !== undefined ? Boolean(parsed.enable_sound_alerts) : base.enable_sound_alerts,
      violation_limit_action: parsed.violation_limit_action || base.violation_limit_action,
    };
  } catch {
    return base;
  }
}

export function logActivity(actorType, actorId, action, details = '', ipAddress = '') {
  try {
    db.prepare(`
      INSERT INTO activity_logs (actor_type, actor_id, action, details, ip_address)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      actorType,
      String(actorId ?? ''),
      action,
      typeof details === 'string' ? details : JSON.stringify(details),
      ipAddress || ''
    );
  } catch (err) {
    console.error('Failed to write activity log:', err.message);
  }
}

export { DB_PATH, DATA_DIR, UPLOADS_DIR, ROOT_DIR };
