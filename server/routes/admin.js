import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import XLSX from 'xlsx';
import {
  db,
  getAllSettings,
  getEffectiveExamSecurityConfig,
  getSetting,
  getStorageInfo,
  logActivity,
  ROOT_DIR,
  setSetting,
  UPLOADS_DIR,
} from '../db.js';
import {
  generateToken,
  getClientIp,
  hashPassword,
  normalizeGoogleFormEmbedUrl,
  normalizeNisn,
  verifyPassword,
} from '../security.js';
import { broadcastAdmin, broadcastAllStudents, notifySession, registerAdminSSE } from '../sse.js';
import { evaluateExamSchedule, syncAutoScheduledExams } from '../schedule.js';
import { processGoogleFormVerification } from './webhook.js';

const router = Router();
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

function requireAdminManager(req, res, next) {
  if (!['superadmin', 'admin'].includes(req.admin?.role)) {
    return res.status(403).json({
      error: 'Hanya Super Admin atau Admin yang diizinkan mengelola akun administrator.',
    });
  }
  next();
}

function getAdminToken(req) {
  if (req.headers.authorization?.startsWith('Bearer ')) {
    return req.headers.authorization.slice(7);
  }
  if (req.headers['x-admin-token']) return String(req.headers['x-admin-token']);
  if (req.query.token) return String(req.query.token);
  if (req.cookies?.admin_token) return String(req.cookies.admin_token);
  return '';
}

function requireAdmin(req, res, next) {
  const token = getAdminToken(req);
  if (!token) return res.status(401).json({ error: 'Autentikasi admin diperlukan.' });

  const session = db.prepare(`
    SELECT s.token, s.expires_at, a.id, a.username, a.full_name, a.role
    FROM admin_sessions s
    JOIN admins a ON a.id = s.admin_id
    WHERE s.token = ? AND s.expires_at > datetime('now')
  `).get(token);

  if (!session) {
    return res.status(401).json({ error: 'Sesi admin telah berakhir. Silakan login kembali.' });
  }
  req.admin = session;
  next();
}

// ==================== AUTH ====================

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi.' });
  }

  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(String(username).trim());
  if (!admin || !verifyPassword(String(password), admin.password_hash)) {
    logActivity('admin', String(username), 'admin_login_failed', {}, getClientIp(req));
    return res.status(401).json({ error: 'Username atau password admin salah.' });
  }

  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(`
    INSERT INTO admin_sessions (token, admin_id, ip_address, user_agent, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(token, admin.id, getClientIp(req), req.headers['user-agent'] || '', expiresAt);

  res.cookie('admin_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000,
  });

  logActivity('admin', admin.id, 'admin_login', { username: admin.username }, getClientIp(req));
  res.json({
    token,
    admin: {
      id: admin.id,
      username: admin.username,
      full_name: admin.full_name,
      role: admin.role,
    },
  });
});

router.post('/logout', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(req.admin.token);
  res.clearCookie('admin_token');
  res.json({ ok: true });
});

router.get('/me', requireAdmin, (req, res) => {
  res.json({
    admin: {
      id: req.admin.id,
      username: req.admin.username,
      full_name: req.admin.full_name,
      role: req.admin.role,
    },
  });
});

// ==================== REALTIME SSE ====================

router.get('/events', requireAdmin, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ admin: req.admin.username })}\n\n`);
  registerAdminSSE(res);
});

// ==================== DASHBOARD STATS ====================

router.get('/dashboard', requireAdmin, (req, res) => {
  // Auto-expire overdue running sessions before computing stats
  db.prepare(`
    UPDATE exam_sessions
    SET status = 'waktu_habis',
        submission_status = CASE WHEN submission_status = 'sudah_mengirim' THEN 'sudah_mengirim' ELSE 'terlambat' END,
        ended_at = COALESCE(ended_at, datetime('now'))
    WHERE status = 'sedang_berlangsung' AND ends_at IS NOT NULL AND datetime(ends_at) <= datetime('now')
  `).run();

  const totalStudents = db.prepare('SELECT COUNT(*) as c FROM students WHERE is_active = 1').get().c;
  const totalTeachers = db.prepare('SELECT COUNT(*) as c FROM teachers').get().c;
  const totalClasses = db.prepare('SELECT COUNT(*) as c FROM classes').get().c;
  const totalExams = db.prepare('SELECT COUNT(*) as c FROM exams').get().c;
  const activeExams = db.prepare('SELECT COUNT(*) as c FROM exams WHERE is_active = 1').get().c;

  // Total eligible participants across active exams (unique student-exam assignments)
  const totalParticipants = db.prepare(`
    SELECT COUNT(*) as c
    FROM exams e
    JOIN exam_classes ec ON ec.exam_id = e.id
    JOIN students s ON s.class_id = ec.class_id AND s.is_active = 1
    WHERE e.is_active = 1
  `).get().c;

  const ongoingCount = db.prepare(`
    SELECT COUNT(*) as c FROM exam_sessions WHERE status = 'sedang_berlangsung'
  `).get().c;

  const waitingVerificationCount = db.prepare(`
    SELECT COUNT(*) as c FROM exam_sessions WHERE status IN ('menunggu_konfirmasi', 'menunggu_verifikasi')
  `).get().c;

  const finishedCount = db.prepare(`
    SELECT COUNT(*) as c FROM exam_sessions WHERE status = 'selesai'
  `).get().c;

  const timeoutCount = db.prepare(`
    SELECT COUNT(*) as c FROM exam_sessions WHERE status = 'waktu_habis'
  `).get().c;

  const startedTotal = db.prepare(`
    SELECT COUNT(*) as c FROM exam_sessions es
    JOIN exams e ON e.id = es.exam_id AND e.is_active = 1
  `).get().c;

  const notStartedCount = Math.max(0, totalParticipants - startedTotal);
  const totalViolations = db.prepare('SELECT COUNT(*) as c FROM violations').get().c;
  const flaggedRiskCount = db.prepare('SELECT COUNT(*) as c FROM exam_sessions WHERE is_flagged_risk = 1').get().c;

  const recentViolations = db.prepare(`
    SELECT v.*, s.full_name as student_name, s.nisn, c.name as class_name, e.title as exam_title, e.exam_code
    FROM violations v
    JOIN students s ON s.id = v.student_id
    JOIN classes c ON c.id = s.class_id
    JOIN exams e ON e.id = v.exam_id
    ORDER BY v.id DESC
    LIMIT 15
  `).all();

  const liveSessions = db.prepare(`
    SELECT es.*, s.full_name as student_name, s.nisn, c.name as class_name,
           e.title as exam_title, e.exam_code, e.max_violations, sub.name as subject_name
    FROM exam_sessions es
    JOIN students s ON s.id = es.student_id
    JOIN classes c ON c.id = s.class_id
    JOIN exams e ON e.id = es.exam_id
    JOIN subjects sub ON sub.id = e.subject_id
    ORDER BY es.is_flagged_risk DESC, es.last_heartbeat_at DESC
    LIMIT 25
  `).all();

  const recentVerifications = db.prepare(`
    SELECT sv.*, s.full_name as student_name, e.title as exam_title
    FROM submission_verifications sv
    LEFT JOIN students s ON s.id = sv.student_id
    LEFT JOIN exams e ON e.id = sv.exam_id
    ORDER BY sv.id DESC
    LIMIT 10
  `).all();

  res.json({
    stats: {
      total_students: totalStudents,
      total_teachers: totalTeachers,
      total_classes: totalClasses,
      total_exams: totalExams,
      active_exams: activeExams,
      total_participants: totalParticipants,
      ongoing_students: ongoingCount,
      waiting_verification: waitingVerificationCount,
      finished_students: finishedCount,
      timeout_students: timeoutCount,
      not_started_students: notStartedCount,
      total_violations: totalViolations,
      flagged_risk_count: flaggedRiskCount,
    },
    recent_violations: recentViolations,
    live_sessions: liveSessions,
    recent_verifications: recentVerifications,
    server_now: new Date().toISOString(),
  });
});

// ==================== CLASSES CRUD ====================

router.get('/classes', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT c.*, COUNT(s.id) as student_count
    FROM classes c
    LEFT JOIN students s ON s.class_id = c.id
    GROUP BY c.id
    ORDER BY c.grade_level ASC, c.name ASC
  `).all();
  res.json({ classes: rows });
});

router.get('/classes/:id/students', requireAdmin, (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
  if (!cls) return res.status(404).json({ error: 'Kelas tidak ditemukan.' });
  const students = db.prepare(`
    SELECT s.*, c.name as class_name
    FROM students s
    JOIN classes c ON c.id = s.class_id
    WHERE s.class_id = ?
    ORDER BY s.full_name ASC
  `).all(cls.id);
  res.json({ class: cls, students });
});

router.post('/classes', requireAdmin, (req, res) => {
  const { name, grade_level, homeroom_teacher, academic_year } = req.body || {};
  if (!name || !grade_level) {
    return res.status(400).json({ error: 'Nama kelas dan tingkat wajib diisi.' });
  }
  try {
    const info = db.prepare(`
      INSERT INTO classes (name, grade_level, homeroom_teacher, academic_year)
      VALUES (?, ?, ?, ?)
    `).run(
      String(name).trim(),
      String(grade_level).trim(),
      String(homeroom_teacher || '').trim(),
      String(academic_year || '2026/2027').trim()
    );
    const created = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(info.lastInsertRowid));
    logActivity('admin', req.admin.id, 'class_created', { name: created.name }, getClientIp(req));
    res.status(201).json({ class: created });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Nama kelas sudah ada.' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.put('/classes/:id', requireAdmin, (req, res) => {
  const { name, grade_level, homeroom_teacher, academic_year } = req.body || {};
  if (!name || !grade_level) {
    return res.status(400).json({ error: 'Nama kelas dan tingkat wajib diisi.' });
  }
  try {
    const info = db.prepare(`
      UPDATE classes SET name = ?, grade_level = ?, homeroom_teacher = ?, academic_year = ?
      WHERE id = ?
    `).run(
      String(name).trim(),
      String(grade_level).trim(),
      String(homeroom_teacher || '').trim(),
      String(academic_year || '2026/2027').trim(),
      Number(req.params.id)
    );
    if (info.changes === 0) return res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    res.json({ class: db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id)) });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Nama kelas sudah digunakan.' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.delete('/classes/:id', requireAdmin, (req, res) => {
  const studentCount = db.prepare('SELECT COUNT(*) as c FROM students WHERE class_id = ?').get(Number(req.params.id)).c;
  if (studentCount > 0) {
    return res.status(400).json({
      error: `Kelas masih memiliki ${studentCount} siswa. Pindahkan atau hapus siswa terlebih dahulu.`,
    });
  }
  const info = db.prepare('DELETE FROM classes WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) return res.status(404).json({ error: 'Kelas tidak ditemukan.' });
  res.json({ ok: true });
});

// ==================== TEACHERS CRUD ====================

router.get('/teachers', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT t.*, COUNT(e.id) as exam_count
    FROM teachers t
    LEFT JOIN exams e ON e.teacher_id = t.id
    GROUP BY t.id
    ORDER BY t.full_name ASC
  `).all();
  res.json({ teachers: rows });
});

router.post('/teachers', requireAdmin, (req, res) => {
  const { nip, full_name, email, phone } = req.body || {};
  if (!nip || !full_name) {
    return res.status(400).json({ error: 'NIP dan Nama Lengkap guru wajib diisi.' });
  }
  try {
    const info = db.prepare(`
      INSERT INTO teachers (nip, full_name, email, phone)
      VALUES (?, ?, ?, ?)
    `).run(String(nip).trim(), String(full_name).trim(), String(email || '').trim(), String(phone || '').trim());
    res.status(201).json({ teacher: db.prepare('SELECT * FROM teachers WHERE id = ?').get(Number(info.lastInsertRowid)) });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'NIP guru sudah terdaftar.' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/teachers/:id', requireAdmin, (req, res) => {
  const { nip, full_name, email, phone } = req.body || {};
  if (!nip || !full_name) return res.status(400).json({ error: 'NIP dan Nama Lengkap guru wajib diisi.' });
  try {
    const info = db.prepare(`
      UPDATE teachers SET nip = ?, full_name = ?, email = ?, phone = ? WHERE id = ?
    `).run(
      String(nip).trim(),
      String(full_name).trim(),
      String(email || '').trim(),
      String(phone || '').trim(),
      Number(req.params.id)
    );
    if (info.changes === 0) return res.status(404).json({ error: 'Guru tidak ditemukan.' });
    res.json({ teacher: db.prepare('SELECT * FROM teachers WHERE id = ?').get(Number(req.params.id)) });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'NIP guru sudah digunakan.' });
    res.status(500).json({ error: err.message });
  }
});

router.delete('/teachers/:id', requireAdmin, (req, res) => {
  const examCount = db.prepare('SELECT COUNT(*) as c FROM exams WHERE teacher_id = ?').get(Number(req.params.id)).c;
  if (examCount > 0) {
    return res.status(400).json({ error: `Guru masih terhubung dengan ${examCount} ujian.` });
  }
  const info = db.prepare('DELETE FROM teachers WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) return res.status(404).json({ error: 'Guru tidak ditemukan.' });
  res.json({ ok: true });
});

router.post('/teachers/bulk-delete', requireAdmin, (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = [...new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) {
    return res.status(400).json({ error: 'Pilih minimal satu guru untuk dihapus.' });
  }

  let deleted = 0;
  const skippedNames = [];
  const checkStmt = db.prepare(`
    SELECT t.id, t.full_name, COUNT(e.id) as exam_count
    FROM teachers t
    LEFT JOIN exams e ON e.teacher_id = t.id
    WHERE t.id = ?
    GROUP BY t.id
  `);
  const delStmt = db.prepare('DELETE FROM teachers WHERE id = ?');

  for (const id of ids) {
    const row = checkStmt.get(id);
    if (!row) continue;
    if (row.exam_count > 0) {
      skippedNames.push(`${row.full_name} (${row.exam_count} ujian)`);
    } else {
      const info = delStmt.run(id);
      if (info.changes > 0) deleted++;
    }
  }

  logActivity('admin', req.admin.id, 'teachers_bulk_deleted', { deleted, skipped: skippedNames.length }, getClientIp(req));
  res.json({
    ok: true,
    deleted,
    skipped: skippedNames.length,
    skipped_names: skippedNames,
    message:
      skippedNames.length > 0
        ? `${deleted} guru berhasil dihapus. ${skippedNames.length} guru tidak dapat dihapus karena masih terhubung dengan jadwal ujian: ${skippedNames.join(', ')}.`
        : `${deleted} guru terpilih berhasil dihapus.`,
  });
});

// ==================== SUBJECTS CRUD ====================

router.get('/subjects', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT sub.*, COUNT(e.id) as exam_count
    FROM subjects sub
    LEFT JOIN exams e ON e.subject_id = sub.id
    GROUP BY sub.id
    ORDER BY sub.name ASC
  `).all();
  res.json({ subjects: rows });
});

router.post('/subjects', requireAdmin, (req, res) => {
  const { code, name, description } = req.body || {};
  if (!code || !name) return res.status(400).json({ error: 'Kode dan Nama Mata Pelajaran wajib diisi.' });
  try {
    const info = db.prepare(`
      INSERT INTO subjects (code, name, description) VALUES (?, ?, ?)
    `).run(String(code).trim().toUpperCase(), String(name).trim(), String(description || '').trim());
    res.status(201).json({ subject: db.prepare('SELECT * FROM subjects WHERE id = ?').get(Number(info.lastInsertRowid)) });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'Kode mata pelajaran sudah ada.' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/subjects/:id', requireAdmin, (req, res) => {
  const { code, name, description } = req.body || {};
  if (!code || !name) return res.status(400).json({ error: 'Kode dan Nama Mata Pelajaran wajib diisi.' });
  try {
    const info = db.prepare(`
      UPDATE subjects SET code = ?, name = ?, description = ? WHERE id = ?
    `).run(String(code).trim().toUpperCase(), String(name).trim(), String(description || '').trim(), Number(req.params.id));
    if (info.changes === 0) return res.status(404).json({ error: 'Mata pelajaran tidak ditemukan.' });
    res.json({ subject: db.prepare('SELECT * FROM subjects WHERE id = ?').get(Number(req.params.id)) });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'Kode mata pelajaran sudah digunakan.' });
    res.status(500).json({ error: err.message });
  }
});

router.delete('/subjects/:id', requireAdmin, (req, res) => {
  const examCount = db.prepare('SELECT COUNT(*) as c FROM exams WHERE subject_id = ?').get(Number(req.params.id)).c;
  if (examCount > 0) {
    return res.status(400).json({ error: `Mata pelajaran masih terhubung dengan ${examCount} ujian.` });
  }
  const info = db.prepare('DELETE FROM subjects WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) return res.status(404).json({ error: 'Mata pelajaran tidak ditemukan.' });
  res.json({ ok: true });
});

// ==================== STUDENTS CRUD + EXCEL IMPORT/EXPORT ====================

router.get('/students', requireAdmin, (req, res) => {
  const { q, class_id, status } = req.query;
  let sql = `
    SELECT s.*, c.name as class_name, c.grade_level
    FROM students s
    JOIN classes c ON c.id = s.class_id
    WHERE 1=1
  `;
  const params = [];

  if (q && String(q).trim()) {
    const like = `%${String(q).trim()}%`;
    sql += ` AND (s.full_name LIKE ? OR s.nisn LIKE ?)`;
    params.push(like, like);
  }
  if (class_id && Number(class_id) > 0) {
    sql += ` AND s.class_id = ?`;
    params.push(Number(class_id));
  }
  if (status === 'blocked') {
    sql += ` AND s.is_blocked_exam = 1`;
  } else if (status === 'locked_violation') {
    sql += ` AND s.is_locked_violation = 1`;
  } else if (status === 'inactive') {
    sql += ` AND s.is_active = 0`;
  } else if (status === 'active') {
    sql += ` AND s.is_active = 1 AND s.is_blocked_exam = 0 AND s.is_locked_violation = 0`;
  }
  sql += ` ORDER BY c.name ASC, s.full_name ASC`;

  const students = db.prepare(sql).all(...params).map((s) => ({
    ...s,
    is_active: Boolean(s.is_active),
    is_locked_violation: Boolean(s.is_locked_violation),
    is_blocked_exam: Boolean(s.is_blocked_exam),
    block_reason: s.block_reason || '',
  }));
  res.json({ students });
});

router.post('/students', requireAdmin, (req, res) => {
  const { nisn, full_name, class_id, gender, photo_url, is_active, is_blocked_exam, block_reason } = req.body || {};
  const cleanNisn = normalizeNisn(nisn);
  if (!cleanNisn || !full_name || !class_id) {
    return res.status(400).json({ error: 'NISN, Nama Lengkap, dan Kelas wajib diisi.' });
  }
  try {
    const blockedFlag = is_blocked_exam ? 1 : 0;
    const cleanBlockReason = blockedFlag ? String(block_reason || '').trim().slice(0, 240) : '';
    const info = db.prepare(`
      INSERT INTO students (nisn, full_name, class_id, gender, photo_url, is_active, is_blocked_exam, block_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cleanNisn,
      String(full_name).trim(),
      Number(class_id),
      gender === 'P' ? 'P' : 'L',
      String(photo_url || '').trim(),
      is_active === false ? 0 : 1,
      blockedFlag,
      cleanBlockReason
    );
    const created = db.prepare(`
      SELECT s.*, c.name as class_name FROM students s JOIN classes c ON c.id = s.class_id WHERE s.id = ?
    `).get(Number(info.lastInsertRowid));
    logActivity('admin', req.admin.id, 'student_created', { nisn: cleanNisn, is_blocked_exam: Boolean(blockedFlag) }, getClientIp(req));
    res.status(201).json({
      student: {
        ...created,
        is_active: Boolean(created.is_active),
        is_locked_violation: Boolean(created.is_locked_violation),
        is_blocked_exam: Boolean(created.is_blocked_exam),
        block_reason: created.block_reason || '',
      },
    });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'NISN sudah terdaftar.' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/students/:id', requireAdmin, (req, res) => {
  const { nisn, full_name, class_id, gender, photo_url, is_active, is_blocked_exam, block_reason } = req.body || {};
  const cleanNisn = normalizeNisn(nisn);
  if (!cleanNisn || !full_name || !class_id) {
    return res.status(400).json({ error: 'NISN, Nama Lengkap, dan Kelas wajib diisi.' });
  }
  try {
    const activeFlag = is_active === false ? 0 : 1;
    const hasBlockedField = typeof is_blocked_exam === 'boolean';
    const blockedFlag = is_blocked_exam ? 1 : 0;
    const cleanBlockReason = blockedFlag ? String(block_reason || '').trim().slice(0, 240) : '';
    const info = db.prepare(`
      UPDATE students
      SET nisn = ?, full_name = ?, class_id = ?, gender = ?, photo_url = ?, is_active = ?,
          is_locked_violation = CASE WHEN ? = 1 THEN 0 ELSE is_locked_violation END,
          lock_reason = CASE WHEN ? = 1 THEN '' ELSE lock_reason END,
          is_blocked_exam = CASE WHEN ? = 1 THEN ? ELSE is_blocked_exam END,
          block_reason = CASE WHEN ? = 1 THEN ? ELSE block_reason END,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      cleanNisn,
      String(full_name).trim(),
      Number(class_id),
      gender === 'P' ? 'P' : 'L',
      String(photo_url || '').trim(),
      activeFlag,
      activeFlag,
      activeFlag,
      hasBlockedField ? 1 : 0,
      blockedFlag,
      hasBlockedField ? 1 : 0,
      cleanBlockReason,
      Number(req.params.id)
    );
    if (info.changes === 0) return res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    if (activeFlag === 1) {
      db.prepare(`
        UPDATE exam_sessions
        SET status = 'belum_dimulai', submission_status = 'belum_mengirim',
            started_at = NULL, ends_at = NULL, rules_accepted_at = NULL,
            violation_count = 0, device_fingerprint = 'ADMIN_UNLOCKED',
            admin_notes = 'Akun diaktifkan kembali & soal direset oleh admin'
        WHERE student_id = ? AND status = 'terkunci_pelanggaran'
      `).run(Number(req.params.id));
    }
    if (hasBlockedField && blockedFlag === 1) {
      cancelActiveSessionsForBlockedStudents([Number(req.params.id)], cleanBlockReason);
    }
    const updated = db.prepare(`
      SELECT s.*, c.name as class_name FROM students s JOIN classes c ON c.id = s.class_id WHERE s.id = ?
    `).get(Number(req.params.id));
    res.json({
      student: {
        ...updated,
        is_active: Boolean(updated.is_active),
        is_locked_violation: Boolean(updated.is_locked_violation),
        is_blocked_exam: Boolean(updated.is_blocked_exam),
        block_reason: updated.block_reason || '',
      },
    });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'NISN sudah digunakan siswa lain.' });
    res.status(500).json({ error: err.message });
  }
});

function cancelActiveSessionsForBlockedStudents(studentIds, reasonText) {
  if (!studentIds.length) return 0;
  const nowIso = new Date().toISOString();
  const placeholders = studentIds.map(() => '?').join(',');
  const activeSessions = db
    .prepare(`
      SELECT id, student_id FROM exam_sessions
      WHERE student_id IN (${placeholders})
        AND status IN ('sedang_berlangsung', 'menunggu_konfirmasi', 'menunggu_verifikasi')
    `)
    .all(...studentIds);

  const note = `Diblokir dari ujian oleh Admin${reasonText ? `: ${reasonText}` : ''}`;
  for (const sess of activeSessions) {
    db.prepare(`
      UPDATE exam_sessions
      SET status = 'dibatalkan_admin',
          ended_at = COALESCE(ended_at, ?),
          admin_notes = ?
      WHERE id = ?
    `).run(nowIso, note, sess.id);

    notifySession(sess.id, 'session_cancelled', {
      session_id: sess.id,
      status: 'dibatalkan_admin',
      reason: `AKSES UJIAN DIBLOKIR: ${reasonText || 'Akun Anda dikunci oleh Admin/Panitia sehingga tidak diikutkan pada ujian ini.'}`,
    });
  }
  return activeSessions.length;
}

// Admin blocks or unblocks a single student from participating in exams
router.post('/students/:id/toggle-block', requireAdmin, (req, res) => {
  const studentId = Number(req.params.id);
  const student = db.prepare('SELECT id, full_name, nisn, is_blocked_exam FROM students WHERE id = ?').get(studentId);
  if (!student) return res.status(404).json({ error: 'Siswa tidak ditemukan.' });

  const nextBlocked =
    typeof req.body?.blocked === 'boolean' ? req.body.blocked : !Boolean(student.is_blocked_exam);
  const reason = nextBlocked
    ? String(req.body?.reason || 'Tidak diikutkan ujian oleh Admin/Panitia Ujian.').trim().slice(0, 240)
    : '';

  db.prepare(`
    UPDATE students
    SET is_blocked_exam = ?, block_reason = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(nextBlocked ? 1 : 0, reason, studentId);

  let cancelledSessions = 0;
  if (nextBlocked) {
    cancelledSessions = cancelActiveSessionsForBlockedStudents([studentId], reason);
  }

  broadcastAdmin('session_updated', { student_id: studentId, blocked: nextBlocked });
  logActivity(
    'admin',
    req.admin.id,
    nextBlocked ? 'student_exam_blocked' : 'student_exam_unblocked',
    { student_id: studentId, nisn: student.nisn, reason, cancelled_sessions: cancelledSessions },
    getClientIp(req)
  );

  res.json({
    ok: true,
    is_blocked_exam: nextBlocked,
    block_reason: reason,
    cancelled_sessions: cancelledSessions,
    message: nextBlocked
      ? `${student.full_name} berhasil diblokir / dikunci dari ujian.${
          cancelledSessions > 0 ? ` (${cancelledSessions} sesi aktif langsung dihentikan)` : ''
        }`
      : `Blokir ujian untuk ${student.full_name} berhasil dibuka. Siswa kini dapat mengikuti ujian kembali.`,
  });
});

// Admin bulk-blocks or bulk-unblocks multiple selected students from exams
router.post('/students/bulk-block', requireAdmin, (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = [...new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) {
    return res.status(400).json({ error: 'Pilih minimal satu siswa terlebih dahulu.' });
  }

  const nextBlocked = req.body?.blocked !== false;
  const reason = nextBlocked
    ? String(req.body?.reason || 'Tidak diikutkan ujian oleh Admin/Panitia Ujian.').trim().slice(0, 240)
    : '';

  const placeholders = ids.map(() => '?').join(',');
  const info = db
    .prepare(`
      UPDATE students
      SET is_blocked_exam = ?, block_reason = ?, updated_at = datetime('now')
      WHERE id IN (${placeholders})
    `)
    .run(nextBlocked ? 1 : 0, reason, ...ids);

  let cancelledSessions = 0;
  if (nextBlocked) {
    cancelledSessions = cancelActiveSessionsForBlockedStudents(ids, reason);
  }

  broadcastAdmin('session_updated', { bulk_block: true, blocked: nextBlocked, count: info.changes });
  logActivity(
    'admin',
    req.admin.id,
    nextBlocked ? 'students_bulk_blocked' : 'students_bulk_unblocked',
    { count: info.changes, reason, cancelled_sessions: cancelledSessions },
    getClientIp(req)
  );

  res.json({
    ok: true,
    updated: info.changes,
    is_blocked_exam: nextBlocked,
    cancelled_sessions: cancelledSessions,
    message: nextBlocked
      ? `${info.changes} siswa berhasil diblokir / dikunci agar tidak dapat mengikuti ujian.${
          cancelledSessions > 0 ? ` (${cancelledSessions} sesi aktif dihentikan)` : ''
        }`
      : `Blokir ujian berhasil dibuka untuk ${info.changes} siswa terpilih.`,
  });
});

// Admin resets a violation-locked student account & resets their locked exam sessions
router.post('/students/:id/reset-lock', requireAdmin, (req, res) => {
  const studentId = Number(req.params.id);
  const student = db.prepare('SELECT id, full_name, nisn FROM students WHERE id = ?').get(studentId);
  if (!student) return res.status(404).json({ error: 'Siswa tidak ditemukan.' });

  db.prepare(`
    UPDATE students
    SET is_active = 1, is_locked_violation = 0, lock_reason = '', updated_at = datetime('now')
    WHERE id = ?
  `).run(studentId);

  db.prepare(`
    UPDATE exam_sessions
    SET status = 'belum_dimulai',
        submission_status = 'belum_mengirim',
        started_at = NULL,
        ends_at = NULL,
        rules_accepted_at = NULL,
        ended_at = NULL,
        violation_count = 0,
        device_fingerprint = 'ADMIN_UNLOCKED',
        admin_notes = 'Akun dibuka & sesi ujian direset oleh admin'
    WHERE student_id = ? AND status = 'terkunci_pelanggaran'
  `).run(studentId);

  broadcastAdmin('session_updated', { student_id: studentId, status: 'unlocked_reset' });
  logActivity('admin', req.admin.id, 'student_lock_reset', { student_id: studentId, nisn: student.nisn }, getClientIp(req));
  res.json({
    ok: true,
    message: `Akun ${student.full_name} berhasil dibuka kuncinya & soal ujian direset. Siswa dapat login kembali.`,
  });
});

router.delete('/students/:id', requireAdmin, (req, res) => {
  const info = db.prepare('DELETE FROM students WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) return res.status(404).json({ error: 'Siswa tidak ditemukan.' });
  res.json({ ok: true });
});

router.post('/students/bulk-delete', requireAdmin, (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = [...new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) {
    return res.status(400).json({ error: 'Pilih minimal satu siswa untuk dihapus.' });
  }

  const delStmt = db.prepare('DELETE FROM students WHERE id = ?');
  let deleted = 0;
  for (const id of ids) {
    const info = delStmt.run(id);
    if (info.changes > 0) deleted++;
  }

  logActivity('admin', req.admin.id, 'students_bulk_deleted', { deleted }, getClientIp(req));
  res.json({
    ok: true,
    deleted,
    message: `${deleted} siswa terpilih berhasil dihapus.`,
  });
});

// Download Excel Template for Student Import
router.get('/students/template', requireAdmin, (req, res) => {
  const sampleData = [
    { NISN: '0089990001', 'Nama Lengkap': 'Contoh Siswa Pertama', Kelas: 'XII MIPA 1', 'Jenis Kelamin': 'L' },
    { NISN: '0089990002', 'Nama Lengkap': 'Contoh Siswa Kedua', Kelas: 'X IPA 1', 'Jenis Kelamin': 'P' },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleData);
  ws['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 16 }, { wch: 15 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Template Siswa');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', 'attachment; filename="template_import_siswa_sma_khairul_ulum.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});

// Export Students to Excel (.xlsx)
router.get('/students/export', requireAdmin, (req, res) => {
  const { class_id } = req.query;
  let sql = `
    SELECT s.nisn as NISN, s.full_name as "Nama Lengkap", c.name as Kelas,
           c.grade_level as Tingkat, s.gender as "Jenis Kelamin",
           CASE WHEN s.is_active = 1 THEN 'Aktif' ELSE 'Nonaktif' END as Status
    FROM students s
    JOIN classes c ON c.id = s.class_id
  `;
  const params = [];
  if (class_id && Number(class_id) > 0) {
    sql += ` WHERE s.class_id = ?`;
    params.push(Number(class_id));
  }
  sql += ` ORDER BY c.name ASC, s.full_name ASC`;

  const rows = db.prepare(sql).all(...params);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 15 }, { wch: 10 }, { wch: 14 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Data Siswa');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Disposition', 'attachment; filename="data_siswa_sma_khairul_ulum.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});

// Import Students from Excel (.xlsx / .xls / .csv)
router.post('/students/import', requireAdmin, upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'File Excel (.xlsx/.csv) wajib diunggah.' });
  }

  let rows;
  try {
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const firstSheet = wb.SheetNames[0];
    rows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
  } catch (err) {
    return res.status(400).json({ error: 'Gagal membaca file Excel: ' + err.message });
  }

  if (!rows.length) {
    return res.status(400).json({ error: 'File Excel kosong.' });
  }

  const classMap = new Map();
  for (const c of db.prepare('SELECT id, name FROM classes').all()) {
    classMap.set(c.name.trim().toLowerCase(), c.id);
  }

  let inserted = 0;
  let updated = 0;
  const errors = [];

  const upsertStmt = db.prepare(`
    INSERT INTO students (nisn, full_name, class_id, gender, is_active)
    VALUES (?, ?, ?, ?, 1)
    ON CONFLICT(nisn) DO UPDATE SET
      full_name = excluded.full_name,
      class_id = excluded.class_id,
      gender = excluded.gender,
      updated_at = datetime('now')
  `);

  rows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    // Support flexible column headers
    const normalized = {};
    for (const [k, v] of Object.entries(raw)) {
      normalized[k.trim().toLowerCase()] = String(v ?? '').trim();
    }

    const nisn = normalizeNisn(normalized['nisn'] || normalized['no induk'] || '');
    const fullName = normalized['nama lengkap'] || normalized['nama'] || normalized['full_name'] || '';
    const className = normalized['kelas'] || normalized['class'] || '';
    const genderRaw = (normalized['jenis kelamin'] || normalized['jk'] || normalized['gender'] || 'L').toUpperCase();
    const gender = genderRaw.startsWith('P') || genderRaw.startsWith('W') ? 'P' : 'L';

    if (!nisn || !fullName || !className) {
      errors.push(`Baris ${rowNum}: Kolom NISN, Nama Lengkap, dan Kelas wajib diisi.`);
      return;
    }

    let classId = classMap.get(className.toLowerCase());
    if (!classId) {
      // Auto-create class if it doesn't exist yet
      const gradeMatch = className.match(/^(XII|XI|X)\b/i);
      const gradeLevel = gradeMatch ? gradeMatch[1].toUpperCase() : 'X';
      const info = db.prepare(`
        INSERT INTO classes (name, grade_level) VALUES (?, ?)
      `).run(className, gradeLevel);
      classId = Number(info.lastInsertRowid);
      classMap.set(className.toLowerCase(), classId);
    }

    const exists = db.prepare('SELECT id FROM students WHERE nisn = ?').get(nisn);
    upsertStmt.run(nisn, fullName, classId, gender);
    if (exists) updated++;
    else inserted++;
  });

  logActivity('admin', req.admin.id, 'students_imported_excel', { inserted, updated, errors: errors.length }, getClientIp(req));
  res.json({
    ok: true,
    inserted,
    updated,
    total_processed: inserted + updated,
    errors,
  });
});

// ==================== EXAMS CRUD ====================

router.get('/exams', requireAdmin, (req, res) => {
  syncAutoScheduledExams();
  const nowMs = Date.now();
  const exams = db.prepare(`
    SELECT e.*, sub.name as subject_name, sub.code as subject_code, t.full_name as teacher_name
    FROM exams e
    JOIN subjects sub ON sub.id = e.subject_id
    JOIN teachers t ON t.id = e.teacher_id
    ORDER BY e.exam_date DESC, e.id DESC
  `).all();

  const classStmt = db.prepare(`
    SELECT c.id, c.name, c.grade_level
    FROM exam_classes ec
    JOIN classes c ON c.id = ec.class_id
    WHERE ec.exam_id = ?
    ORDER BY c.name ASC
  `);
  const sessionStatsStmt = db.prepare(`
    SELECT
      COUNT(*) as total_sessions,
      SUM(CASE WHEN status = 'sedang_berlangsung' THEN 1 ELSE 0 END) as ongoing,
      SUM(CASE WHEN status = 'selesai' THEN 1 ELSE 0 END) as finished,
      SUM(CASE WHEN is_flagged_risk = 1 THEN 1 ELSE 0 END) as flagged
    FROM exam_sessions WHERE exam_id = ?
  `);

  const enriched = exams.map((ex) => ({
    ...ex,
    is_active: Boolean(ex.is_active),
    auto_finish_on_timeout: Boolean(ex.auto_finish_on_timeout),
    require_fullscreen: Boolean(ex.require_fullscreen),
    security_config: getEffectiveExamSecurityConfig(ex),
    ...evaluateExamSchedule(ex, nowMs),
    classes: classStmt.all(ex.id),
    session_stats: sessionStatsStmt.get(ex.id),
  }));
  res.json({ exams: enriched, server_now: new Date(nowMs).toISOString() });
});

router.post('/exams', requireAdmin, (req, res) => {
  const {
    exam_code,
    title,
    subject_id,
    teacher_id,
    exam_date,
    start_time,
    end_time,
    duration_minutes,
    google_form_url,
    exam_mode,
    is_active,
    auto_start_schedule,
    max_violations,
    auto_finish_on_timeout,
    require_fullscreen,
    security_config,
    instructions,
    class_ids,
  } = req.body || {};

  if (!title || !subject_id || !teacher_id || !exam_date || !start_time || !end_time || !google_form_url) {
    return res.status(400).json({ error: 'Seluruh data ujian utama dan URL Google Forms wajib diisi.' });
  }

  const normalizedUrl = normalizeGoogleFormEmbedUrl(google_form_url);
  if (!normalizedUrl.valid) {
    return res.status(400).json({ error: normalizedUrl.error });
  }

  const code = String(exam_code || `UJN-${Date.now().toString(36).toUpperCase()}`)
    .trim()
    .toUpperCase();

  let autoSched = auto_start_schedule === false ? 0 : 1;
  let manualActive = is_active === false ? 0 : 1;
  if (exam_mode === 'scheduled') {
    autoSched = 1;
  } else if (exam_mode === 'active') {
    autoSched = 0;
    manualActive = 1;
  } else if (exam_mode === 'inactive') {
    autoSched = 0;
    manualActive = 0;
  }
  const initialSched = evaluateExamSchedule({
    exam_date: String(exam_date).trim(),
    start_time: String(start_time).trim(),
    end_time: String(end_time).trim(),
    auto_start_schedule: autoSched,
    is_active: manualActive,
  });
  const effectiveActive = autoSched ? (initialSched.schedule_status === 'live' ? 1 : 0) : manualActive;
  const securityJson =
    security_config && typeof security_config === 'object'
      ? JSON.stringify(getEffectiveExamSecurityConfig({ security_config }))
      : '';

  try {
    const info = db.prepare(`
      INSERT INTO exams (
        exam_code, title, subject_id, teacher_id, exam_date, start_time, end_time,
        duration_minutes, google_form_url, embed_url, is_active, auto_start_schedule, max_violations,
        auto_finish_on_timeout, require_fullscreen, security_config, instructions
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      code,
      String(title).trim(),
      Number(subject_id),
      Number(teacher_id),
      String(exam_date).trim(),
      String(start_time).trim(),
      String(end_time).trim(),
      Math.max(5, Number(duration_minutes || 90)),
      normalizedUrl.rawUrl,
      normalizedUrl.embedUrl,
      effectiveActive,
      autoSched,
      Math.max(1, Number(max_violations || getSetting('default_max_violations', '3'))),
      auto_finish_on_timeout === false ? 0 : 1,
      require_fullscreen === false ? 0 : 1,
      securityJson,
      String(instructions || '').trim()
    );

    const examId = Number(info.lastInsertRowid);
    if (Array.isArray(class_ids)) {
      const insertEc = db.prepare('INSERT OR IGNORE INTO exam_classes (exam_id, class_id) VALUES (?, ?)');
      for (const cid of class_ids) insertEc.run(examId, Number(cid));
    }

    logActivity('admin', req.admin.id, 'exam_created', { exam_code: code, title }, getClientIp(req));
    res.status(201).json({ id: examId, exam_code: code, embed_url: normalizedUrl.embedUrl });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Kode ujian sudah digunakan. Gunakan kode ujian lain.' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.put('/exams/:id', requireAdmin, (req, res) => {
  const examId = Number(req.params.id);
  const {
    exam_code,
    title,
    subject_id,
    teacher_id,
    exam_date,
    start_time,
    end_time,
    duration_minutes,
    google_form_url,
    exam_mode,
    is_active,
    auto_start_schedule,
    max_violations,
    auto_finish_on_timeout,
    require_fullscreen,
    security_config,
    instructions,
    class_ids,
  } = req.body || {};

  const normalizedUrl = normalizeGoogleFormEmbedUrl(google_form_url);
  if (!normalizedUrl.valid) {
    return res.status(400).json({ error: normalizedUrl.error });
  }

  let autoSched = auto_start_schedule ? 1 : 0;
  let manualActive = is_active ? 1 : 0;
  if (exam_mode === 'scheduled') {
    autoSched = 1;
  } else if (exam_mode === 'active') {
    autoSched = 0;
    manualActive = 1;
  } else if (exam_mode === 'inactive') {
    autoSched = 0;
    manualActive = 0;
  }
  const schedState = evaluateExamSchedule({
    exam_date: String(exam_date).trim(),
    start_time: String(start_time).trim(),
    end_time: String(end_time).trim(),
    auto_start_schedule: autoSched,
    is_active: manualActive,
  });
  const effectiveActive = autoSched ? (schedState.schedule_status === 'live' ? 1 : 0) : manualActive;
  const securityJson =
    security_config && typeof security_config === 'object'
      ? JSON.stringify(getEffectiveExamSecurityConfig({ security_config }))
      : db.prepare('SELECT security_config FROM exams WHERE id = ?').get(examId)?.security_config || '';

  try {
    const info = db.prepare(`
      UPDATE exams
      SET exam_code = ?, title = ?, subject_id = ?, teacher_id = ?, exam_date = ?,
          start_time = ?, end_time = ?, duration_minutes = ?, google_form_url = ?,
          embed_url = ?, is_active = ?, auto_start_schedule = ?, max_violations = ?, auto_finish_on_timeout = ?,
          require_fullscreen = ?, security_config = ?, instructions = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      String(exam_code).trim().toUpperCase(),
      String(title).trim(),
      Number(subject_id),
      Number(teacher_id),
      String(exam_date).trim(),
      String(start_time).trim(),
      String(end_time).trim(),
      Math.max(5, Number(duration_minutes || 90)),
      normalizedUrl.rawUrl,
      normalizedUrl.embedUrl,
      effectiveActive,
      autoSched,
      Math.max(1, Number(max_violations || 3)),
      auto_finish_on_timeout ? 1 : 0,
      require_fullscreen ? 1 : 0,
      securityJson,
      String(instructions || '').trim(),
      examId
    );

    if (info.changes === 0) return res.status(404).json({ error: 'Ujian tidak ditemukan.' });

    if (Array.isArray(class_ids)) {
      db.prepare('DELETE FROM exam_classes WHERE exam_id = ?').run(examId);
      const insertEc = db.prepare('INSERT OR IGNORE INTO exam_classes (exam_id, class_id) VALUES (?, ?)');
      for (const cid of class_ids) insertEc.run(examId, Number(cid));
    }

    res.json({ ok: true, embed_url: normalizedUrl.embedUrl });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Kode ujian sudah digunakan.' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.patch('/exams/:id/mode', requireAdmin, (req, res) => {
  const mode = String(req.body?.mode || '').trim().toLowerCase();
  if (!['scheduled', 'active', 'inactive'].includes(mode)) {
    return res.status(400).json({ error: 'Mode ujian tidak valid. Pilih: scheduled, active, atau inactive.' });
  }
  const exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(Number(req.params.id));
  if (!exam) return res.status(404).json({ error: 'Ujian tidak ditemukan.' });

  const autoSched = mode === 'scheduled' ? 1 : 0;
  const schedState = evaluateExamSchedule({
    ...exam,
    auto_start_schedule: autoSched,
    is_active: mode === 'active' ? 1 : 0,
  });
  const effectiveActive =
    mode === 'scheduled' ? (schedState.schedule_status === 'live' ? 1 : 0) : mode === 'active' ? 1 : 0;

  db.prepare(`
    UPDATE exams SET is_active = ?, auto_start_schedule = ?, updated_at = datetime('now') WHERE id = ?
  `).run(effectiveActive, autoSched, exam.id);

  const updated = db.prepare('SELECT * FROM exams WHERE id = ?').get(exam.id);
  const evaluated = evaluateExamSchedule(updated);
  broadcastAdmin('exam_mode_updated', { exam_id: exam.id, exam_mode: mode, is_active: Boolean(effectiveActive) });
  logActivity('admin', req.admin.id, 'exam_mode_changed', { exam_id: exam.id, exam_code: exam.exam_code, mode }, getClientIp(req));

  const modeLabels = {
    scheduled: 'Terjadwal Otomatis',
    active: 'Aktif Sekarang',
    inactive: 'Nonaktif',
  };
  res.json({
    ok: true,
    id: exam.id,
    exam_mode: mode,
    is_active: Boolean(effectiveActive),
    auto_start_schedule: Boolean(autoSched),
    ...evaluated,
    message: `Status ujian ${exam.exam_code} diubah menjadi "${modeLabels[mode]}".`,
  });
});

router.patch('/exams/:id/toggle', requireAdmin, (req, res) => {
  const exam = db.prepare('SELECT id, is_active FROM exams WHERE id = ?').get(Number(req.params.id));
  if (!exam) return res.status(404).json({ error: 'Ujian tidak ditemukan.' });
  const next = exam.is_active ? 0 : 1;
  db.prepare(`UPDATE exams SET is_active = ?, auto_start_schedule = 0, updated_at = datetime('now') WHERE id = ?`).run(next, exam.id);
  res.json({ id: exam.id, is_active: Boolean(next), exam_mode: next ? 'active' : 'inactive' });
});

router.delete('/exams/:id', requireAdmin, (req, res) => {
  const info = db.prepare('DELETE FROM exams WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) return res.status(404).json({ error: 'Ujian tidak ditemukan.' });
  res.json({ ok: true });
});

// ==================== LIVE MONITORING & SESSION ACTIONS ====================

router.get('/sessions', requireAdmin, (req, res) => {
  const { exam_id, status, q } = req.query;
  let sql = `
    SELECT es.*, s.full_name as student_name, s.nisn, c.name as class_name,
           e.title as exam_title, e.exam_code, e.max_violations, sub.name as subject_name
    FROM exam_sessions es
    JOIN students s ON s.id = es.student_id
    JOIN classes c ON c.id = s.class_id
    JOIN exams e ON e.id = es.exam_id
    JOIN subjects sub ON sub.id = e.subject_id
    WHERE 1=1
  `;
  const params = [];

  if (exam_id && Number(exam_id) > 0) {
    sql += ` AND es.exam_id = ?`;
    params.push(Number(exam_id));
  }
  if (status && status !== 'all') {
    sql += ` AND es.status = ?`;
    params.push(String(status));
  }
  if (q && String(q).trim()) {
    const like = `%${String(q).trim()}%`;
    sql += ` AND (s.full_name LIKE ? OR s.nisn LIKE ? OR e.exam_code LIKE ?)`;
    params.push(like, like, like);
  }
  sql += ` ORDER BY es.is_flagged_risk DESC, es.logged_in_at DESC`;

  const sessions = db.prepare(sql).all(...params).map((s) => ({
    ...s,
    is_flagged_risk: Boolean(s.is_flagged_risk),
    is_fullscreen: Boolean(s.is_fullscreen),
  }));
  res.json({ sessions });
});

// Admin manually verifies a student's submission (e.g. after inspecting Google Sheets)
router.post('/sessions/:id/verify', requireAdmin, (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });

  const nowIso = new Date().toISOString();
  const note = String(req.body?.notes || 'Diverifikasi secara manual oleh admin setelah pemeriksaan Google Sheets.');

  db.prepare(`
    UPDATE exam_sessions
    SET status = 'selesai',
        submission_status = 'sudah_mengirim',
        verified_at = ?,
        ended_at = COALESCE(ended_at, ?),
        admin_notes = ?
    WHERE id = ?
  `).run(nowIso, nowIso, note, session.id);

  notifySession(session.id, 'session_verified', {
    session_id: session.id,
    status: 'selesai',
    submission_status: 'sudah_mengirim',
    verified_at: nowIso,
    message: 'Pengiriman ujian Anda telah diverifikasi oleh pengawas/admin.',
  });
  broadcastAdmin('session_updated', { session_id: session.id, status: 'selesai' });
  logActivity('admin', req.admin.id, 'session_verified_manual', { session_id: session.id, note }, getClientIp(req));

  res.json({ ok: true });
});

// Admin cancels exam session
router.post('/sessions/:id/cancel', requireAdmin, (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });

  const nowIso = new Date().toISOString();
  const reason = String(req.body?.reason || 'Dibatalkan oleh pengawas/admin.');

  db.prepare(`
    UPDATE exam_sessions
    SET status = 'dibatalkan_admin',
        submission_status = 'perlu_pemeriksaan_admin',
        ended_at = ?,
        admin_notes = ?
    WHERE id = ?
  `).run(nowIso, reason, session.id);

  notifySession(session.id, 'session_cancelled', {
    session_id: session.id,
    status: 'dibatalkan_admin',
    reason,
  });
  broadcastAdmin('session_updated', { session_id: session.id, status: 'dibatalkan_admin' });
  logActivity('admin', req.admin.id, 'session_cancelled', { session_id: session.id, reason }, getClientIp(req));
  res.json({ ok: true });
});

// Admin unlocks device lock (if student's phone/laptop died and they move to a backup school device)
router.post('/sessions/:id/unlock-device', requireAdmin, (req, res) => {
  const info = db.prepare(`
    UPDATE exam_sessions SET device_fingerprint = 'ADMIN_UNLOCKED', admin_notes = 'Kunci perangkat dibuka oleh admin'
    WHERE id = ?
  `).run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  logActivity('admin', req.admin.id, 'session_device_unlocked', { session_id: req.params.id }, getClientIp(req));
  res.json({ ok: true, message: 'Kunci perangkat berhasil dibuka. Siswa dapat login kembali dari perangkat pengganti.' });
});

// Admin resets a violation-locked session AND unlocks the student's account so they can login & retake from scratch
router.post('/sessions/:id/unlock-violation', requireAdmin, (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });

  db.prepare(`
    UPDATE students
    SET is_active = 1, is_locked_violation = 0, lock_reason = '', updated_at = datetime('now')
    WHERE id = ?
  `).run(session.student_id);

  db.prepare(`
    UPDATE exam_sessions
    SET status = 'belum_dimulai',
        submission_status = 'belum_mengirim',
        started_at = NULL,
        ends_at = NULL,
        rules_accepted_at = NULL,
        ended_at = NULL,
        violation_count = 0,
        is_flagged_risk = 0,
        device_fingerprint = 'ADMIN_UNLOCKED',
        admin_notes = 'Akun dibuka & soal direset oleh admin (siap login ulang)'
    WHERE id = ?
  `).run(session.id);

  notifySession(session.id, 'session_unlocked', {
    session_id: session.id,
    message: 'Admin telah mereset sesi dan membuka kunci akun Anda. Silakan login kembali.',
  });
  broadcastAdmin('session_updated', { session_id: session.id, status: 'belum_dimulai' });
  logActivity('admin', req.admin.id, 'session_violation_unlocked', { session_id: session.id }, getClientIp(req));
  res.json({ ok: true, message: 'Akun siswa dibuka kuncinya & soal ujian direset. Siswa kini dapat login kembali.' });
});

// Admin sends a live real-time warning/notification directly to a student's screen
router.post('/sessions/:id/warn', requireAdmin, (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });

  const message = String(
    req.body?.message || 'Peringatan dari Pengawas: Harap fokus mengerjakan soal dan tetap berada di mode layar penuh.'
  ).trim();

  notifySession(session.id, 'admin_warning', {
    session_id: session.id,
    sender: req.admin.full_name,
    message,
  });
  logActivity('admin', req.admin.id, 'admin_warning_sent', { session_id: session.id, message }, getClientIp(req));
  res.json({ ok: true, message: 'Notifikasi peringatan terkirim langsung ke layar siswa.' });
});

// Admin broadcasts a live announcement/notification to ALL active exam participants
router.post('/broadcast-notice', requireAdmin, (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Isi pengumuman tidak boleh kosong.' });

  const delivered = broadcastAllStudents('admin_broadcast', {
    sender: req.admin.full_name,
    message,
  });
  logActivity('admin', req.admin.id, 'admin_broadcast_sent', { message, delivered }, getClientIp(req));
  res.json({ ok: true, delivered, message: `Pengumuman dikirim ke ${delivered} peserta ujian aktif.` });
});

// Admin bulk-resets multiple exam sessions & unlocks student accounts in one action
router.post('/sessions/bulk-reset', requireAdmin, (req, res) => {
  const rawIds = Array.isArray(req.body?.session_ids)
    ? req.body.session_ids
    : Array.isArray(req.body?.ids)
    ? req.body.ids
    : [];
  const sessionIds = Array.from(
    new Set(rawIds.map((v) => String(v || '').trim()).filter(Boolean))
  );
  if (!sessionIds.length) {
    return res.status(400).json({ error: 'Pilih minimal satu sesi siswa untuk direset.' });
  }

  const mode = req.body?.mode === 'delete_session' ? 'delete_session' : 'unlock_violation';
  const placeholders = sessionIds.map(() => '?').join(',');
  const targetSessions = db
    .prepare(`SELECT id, student_id FROM exam_sessions WHERE id IN (${placeholders})`)
    .all(...sessionIds);

  if (!targetSessions.length) {
    return res.status(404).json({ error: 'Tidak ada sesi aktif yang ditemukan untuk direset.' });
  }

  const uniqueStudentIds = Array.from(new Set(targetSessions.map((s) => s.student_id)));
  const foundSessionIds = targetSessions.map((s) => s.id);
  const stuPlaceholders = uniqueStudentIds.map(() => '?').join(',');
  const sesPlaceholders = foundSessionIds.map(() => '?').join(',');

  // Unlock all affected student accounts
  db.prepare(`
    UPDATE students
    SET is_active = 1, is_locked_violation = 0, lock_reason = '', updated_at = datetime('now')
    WHERE id IN (${stuPlaceholders})
  `).run(...uniqueStudentIds);

  if (mode === 'delete_session') {
    for (const sid of foundSessionIds) {
      notifySession(sid, 'session_unlocked', {
        session_id: sid,
        message: 'Admin telah mereset total sesi ujian Anda. Silakan login kembali.',
      });
    }
    db.prepare(`DELETE FROM exam_sessions WHERE id IN (${sesPlaceholders})`).run(...foundSessionIds);
  } else {
    db.prepare(`
      UPDATE exam_sessions
      SET status = 'belum_dimulai',
          submission_status = 'belum_mengirim',
          started_at = NULL,
          ends_at = NULL,
          rules_accepted_at = NULL,
          ended_at = NULL,
          violation_count = 0,
          is_flagged_risk = 0,
          device_fingerprint = 'ADMIN_UNLOCKED',
          admin_notes = 'Reset massal: akun dibuka & soal direset oleh admin (siap login ulang)'
      WHERE id IN (${sesPlaceholders})
    `).run(...foundSessionIds);

    for (const sid of foundSessionIds) {
      notifySession(sid, 'session_unlocked', {
        session_id: sid,
        message: 'Admin telah mereset sesi dan membuka kunci akun Anda. Silakan login kembali.',
      });
    }
  }

  broadcastAdmin('session_updated', { bulk: true, count: foundSessionIds.length });
  logActivity(
    'admin',
    req.admin.id,
    'sessions_bulk_reset',
    { mode, count: foundSessionIds.length, session_ids: foundSessionIds },
    getClientIp(req)
  );

  res.json({
    ok: true,
    reset_count: foundSessionIds.length,
    mode,
    message:
      mode === 'delete_session'
        ? `${foundSessionIds.length} sesi siswa berhasil direset total & akun dibuka kembali.`
        : `${foundSessionIds.length} siswa berhasil direset pelanggarannya, dibuka kunci akunnya, dan siap login ulang.`,
  });
});

// Admin resets session completely (allows official re-attempt AND unlocks account if locked)
router.delete('/sessions/:id', requireAdmin, (req, res) => {
  const session = db.prepare('SELECT student_id FROM exam_sessions WHERE id = ?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  db.prepare(`
    UPDATE students
    SET is_active = 1, is_locked_violation = 0, lock_reason = '', updated_at = datetime('now')
    WHERE id = ?
  `).run(session.student_id);
  db.prepare('DELETE FROM exam_sessions WHERE id = ?').run(req.params.id);
  logActivity('admin', req.admin.id, 'session_reset', { session_id: req.params.id }, getClientIp(req));
  res.json({ ok: true });
});

// ==================== VIOLATIONS & VERIFICATIONS ====================

router.get('/violations', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT v.*, s.full_name as student_name, s.nisn, s.is_locked_violation,
           c.name as class_name,
           e.title as exam_title, e.exam_code,
           es.status as session_status, es.violation_count as current_violation_count, es.is_flagged_risk
    FROM violations v
    JOIN students s ON s.id = v.student_id
    JOIN classes c ON c.id = s.class_id
    JOIN exams e ON e.id = v.exam_id
    LEFT JOIN exam_sessions es ON es.id = v.session_id
    ORDER BY v.id DESC
    LIMIT 200
  `).all().map((r) => ({
    ...r,
    is_locked_violation: Boolean(r.is_locked_violation),
    is_flagged_risk: Boolean(r.is_flagged_risk),
  }));
  res.json({ violations: rows });
});

router.get('/verifications', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT sv.*, s.full_name as student_name, e.title as exam_title
    FROM submission_verifications sv
    LEFT JOIN students s ON s.id = sv.student_id
    LEFT JOIN exams e ON e.id = sv.exam_id
    ORDER BY sv.id DESC
    LIMIT 200
  `).all();
  res.json({ verifications: rows });
});

// Simulate a Google Apps Script webhook directly from Admin Dashboard for testing
router.post('/webhook/simulate', requireAdmin, (req, res) => {
  const { nisn, exam_code } = req.body || {};
  if (!nisn) return res.status(400).json({ error: 'NISN wajib diisi untuk simulasi webhook.' });
  const result = processGoogleFormVerification(
    {
      nisn,
      exam_code: exam_code || '',
      form_response_id: `SIM-${Date.now()}`,
      submitted_at: new Date().toISOString(),
      source: 'admin_webhook_simulator',
    },
    getClientIp(req),
    'admin'
  );
  res.json(result);
});

router.get('/activity-logs', requireAdmin, (req, res) => {
  const logs = db.prepare('SELECT * FROM activity_logs ORDER BY id DESC LIMIT 100').all();
  res.json({ logs });
});

// ==================== MULTI-ADMIN MANAGEMENT ====================

router.get('/admins', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT a.id, a.username, a.full_name, a.role, a.created_at,
           COUNT(CASE WHEN s.expires_at > datetime('now') THEN 1 END) as active_sessions
    FROM admins a
    LEFT JOIN admin_sessions s ON s.admin_id = a.id
    GROUP BY a.id
    ORDER BY
      CASE a.role WHEN 'superadmin' THEN 1 WHEN 'admin' THEN 2 ELSE 3 END,
      a.id ASC
  `).all();
  res.json({ admins: rows });
});

router.post('/admins', requireAdmin, requireAdminManager, (req, res) => {
  const { username, full_name, password, role } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanName = String(full_name || '').trim();
  const cleanPass = String(password || '');
  const cleanRole = ['superadmin', 'admin', 'proktor'].includes(role) ? role : 'admin';

  if (!cleanUser || !/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
    return res.status(400).json({
      error: 'Username wajib 3-32 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).',
    });
  }
  if (!cleanName) {
    return res.status(400).json({ error: 'Nama lengkap admin wajib diisi.' });
  }
  if (cleanPass.length < 6) {
    return res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
  }
  if (cleanRole === 'superadmin' && req.admin.role !== 'superadmin') {
    return res.status(403).json({ error: 'Hanya Super Admin yang dapat membuat akun Super Admin.' });
  }

  try {
    const info = db.prepare(`
      INSERT INTO admins (username, password_hash, full_name, role)
      VALUES (?, ?, ?, ?)
    `).run(cleanUser, hashPassword(cleanPass), cleanName, cleanRole);

    const created = db
      .prepare('SELECT id, username, full_name, role, created_at FROM admins WHERE id = ?')
      .get(Number(info.lastInsertRowid));
    logActivity('admin', req.admin.id, 'admin_created', { username: cleanUser, role: cleanRole }, getClientIp(req));
    res.status(201).json({ admin: created });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Username admin sudah digunakan.' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.put('/admins/:id', requireAdmin, requireAdminManager, (req, res) => {
  const targetId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM admins WHERE id = ?').get(targetId);
  if (!existing) return res.status(404).json({ error: 'Akun admin tidak ditemukan.' });

  if (existing.role === 'superadmin' && req.admin.role !== 'superadmin') {
    return res.status(403).json({ error: 'Hanya Super Admin yang dapat mengubah akun Super Admin.' });
  }

  const { username, full_name, password, role } = req.body || {};
  const cleanUser = String(username ?? existing.username).trim().toLowerCase();
  const cleanName = String(full_name ?? existing.full_name).trim();
  const cleanRole = ['superadmin', 'admin', 'proktor'].includes(role) ? role : existing.role;

  if (!cleanUser || !/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
    return res.status(400).json({ error: 'Format username tidak valid (3-32 karakter).' });
  }
  if (!cleanName) {
    return res.status(400).json({ error: 'Nama lengkap admin wajib diisi.' });
  }
  if (cleanRole === 'superadmin' && req.admin.role !== 'superadmin') {
    return res.status(403).json({ error: 'Hanya Super Admin yang dapat menetapkan peran Super Admin.' });
  }

  // Prevent demoting the last remaining superadmin
  if (existing.role === 'superadmin' && cleanRole !== 'superadmin') {
    const superCount = db.prepare(`SELECT COUNT(*) as c FROM admins WHERE role = 'superadmin'`).get().c;
    if (superCount <= 1) {
      return res.status(400).json({ error: 'Tidak dapat menurunkan peran Super Admin terakhir.' });
    }
  }

  const nextPasswordHash =
    password && String(password).length > 0
      ? (() => {
          if (String(password).length < 6) return null;
          return hashPassword(String(password));
        })()
      : existing.password_hash;

  if (nextPasswordHash === null) {
    return res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
  }

  try {
    db.prepare(`
      UPDATE admins
      SET username = ?, full_name = ?, role = ?, password_hash = ?
      WHERE id = ?
    `).run(cleanUser, cleanName, cleanRole, nextPasswordHash, targetId);

    const updated = db
      .prepare('SELECT id, username, full_name, role, created_at FROM admins WHERE id = ?')
      .get(targetId);
    logActivity('admin', req.admin.id, 'admin_updated', { target_id: targetId, role: cleanRole }, getClientIp(req));
    res.json({ admin: updated });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'Username sudah digunakan akun lain.' });
    }
    res.status(500).json({ error: err.message });
  }
});

router.delete('/admins/:id', requireAdmin, requireAdminManager, (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.admin.id) {
    return res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang Anda gunakan.' });
  }
  const existing = db.prepare('SELECT * FROM admins WHERE id = ?').get(targetId);
  if (!existing) return res.status(404).json({ error: 'Akun admin tidak ditemukan.' });

  if (existing.role === 'superadmin') {
    if (req.admin.role !== 'superadmin') {
      return res.status(403).json({ error: 'Hanya Super Admin yang dapat menghapus akun Super Admin.' });
    }
    const superCount = db.prepare(`SELECT COUNT(*) as c FROM admins WHERE role = 'superadmin'`).get().c;
    if (superCount <= 1) {
      return res.status(400).json({ error: 'Tidak dapat menghapus Super Admin terakhir.' });
    }
  }

  db.prepare('DELETE FROM admins WHERE id = ?').run(targetId);
  logActivity('admin', req.admin.id, 'admin_deleted', { deleted_username: existing.username }, getClientIp(req));
  res.json({ ok: true });
});

router.post('/profile/password', requireAdmin, (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (!current_password || !new_password) {
    return res.status(400).json({ error: 'Kata sandi saat ini dan kata sandi baru wajib diisi.' });
  }
  if (String(new_password).length < 6) {
    return res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
  }
  const adminRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  if (!adminRow || !verifyPassword(String(current_password), adminRow.password_hash)) {
    return res.status(401).json({ error: 'Kata sandi saat ini salah.' });
  }
  db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hashPassword(String(new_password)), req.admin.id);
  logActivity('admin', req.admin.id, 'admin_password_changed', {}, getClientIp(req));
  res.json({ ok: true, message: 'Kata sandi berhasil diperbarui.' });
});

// ==================== SETTINGS, BRANDING LOGO & APPS SCRIPT GENERATOR ====================

router.get('/settings', requireAdmin, (req, res) => {
  const settings = getAllSettings();
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({
    settings,
    storage: getStorageInfo(),
    webhook_endpoint: `${baseUrl}/api/webhook/google-forms`,
    apps_script_code: generateAppsScriptCode(`${baseUrl}/api/webhook/google-forms`, settings.webhook_secret),
  });
});

// ==================== DATABASE BACKUP & RESTORE (DATA PRESERVATION) ====================

router.get('/backup/export', requireAdmin, requireAdminManager, (req, res) => {
  const settingsRows = db.prepare('SELECT key, value FROM settings').all();
  const appLogo = getSetting('app_logo', '');
  let logoAsset = null;
  if (appLogo.startsWith('/uploads/')) {
    const filePath = path.join(UPLOADS_DIR, path.basename(appLogo));
    try {
      if (fs.existsSync(filePath)) {
        logoAsset = {
          filename: path.basename(appLogo),
          data_base64: fs.readFileSync(filePath).toString('base64'),
        };
      }
    } catch {}
  }

  const backup = {
    version: 1,
    exported_at: new Date().toISOString(),
    app: 'PORTAL_UJIAN_ONLINE',
    tables: {
      settings: settingsRows,
      classes: db.prepare('SELECT * FROM classes').all(),
      teachers: db.prepare('SELECT * FROM teachers').all(),
      subjects: db.prepare('SELECT * FROM subjects').all(),
      students: db.prepare('SELECT * FROM students').all(),
      exams: db.prepare('SELECT * FROM exams').all(),
      exam_classes: db.prepare('SELECT * FROM exam_classes').all(),
      admins: db.prepare('SELECT * FROM admins').all(),
      exam_sessions: db.prepare('SELECT * FROM exam_sessions').all(),
      violations: db.prepare('SELECT * FROM violations').all(),
      submission_verifications: db.prepare('SELECT * FROM submission_verifications').all(),
    },
    logo_asset: logoAsset,
  };

  logActivity('admin', req.admin.id, 'database_backup_exported', {}, getClientIp(req));
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="backup-portal-ujian-${stamp}.json"`);
  res.send(JSON.stringify(backup, null, 2));
});

router.post('/backup/restore', requireAdmin, requireAdminManager, (req, res) => {
  const payload = req.body;
  if (!payload || payload.app !== 'PORTAL_UJIAN_ONLINE' || !payload.tables || typeof payload.tables !== 'object') {
    return res.status(400).json({ error: 'Format file backup tidak valid. Gunakan file .json hasil Download Backup dari Portal Ujian ini.' });
  }

  const t = payload.tables;
  const requiredArrays = ['classes', 'teachers', 'subjects', 'students', 'exams'];
  for (const key of requiredArrays) {
    if (!Array.isArray(t[key])) {
      return res.status(400).json({ error: `File backup tidak lengkap (bagian "${key}" hilang).` });
    }
  }

  const restoreTable = (tableName, rows) => {
    db.exec(`DELETE FROM ${tableName}`);
    if (!Array.isArray(rows) || !rows.length) return 0;
    const validCols = new Set(db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name));
    let count = 0;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const cols = Object.keys(row).filter((k) => validCols.has(k));
      if (!cols.length) continue;
      const placeholders = cols.map(() => '?').join(',');
      db.prepare(`INSERT OR REPLACE INTO ${tableName} (${cols.join(',')}) VALUES (${placeholders})`).run(
        ...cols.map((c) => row[c])
      );
      count++;
    }
    return count;
  };

  try {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');

    const counts = {
      classes: restoreTable('classes', t.classes),
      teachers: restoreTable('teachers', t.teachers),
      subjects: restoreTable('subjects', t.subjects),
      students: restoreTable('students', t.students),
      exams: restoreTable('exams', t.exams),
      exam_classes: restoreTable('exam_classes', t.exam_classes || []),
      exam_sessions: restoreTable('exam_sessions', t.exam_sessions || []),
      violations: restoreTable('violations', t.violations || []),
      submission_verifications: restoreTable('submission_verifications', t.submission_verifications || []),
    };

    if (Array.isArray(t.settings) && t.settings.length) {
      restoreTable('settings', t.settings);
    }
    setSetting('initial_seed_completed', '1');

    if (Array.isArray(t.admins) && t.admins.length) {
      restoreTable('admins', t.admins);
    }

    db.exec('COMMIT;');
    db.exec('PRAGMA foreign_keys = ON;');

    // Restore custom uploaded logo file if included in backup
    if (payload.logo_asset?.filename && payload.logo_asset?.data_base64) {
      try {
        const safeName = path.basename(payload.logo_asset.filename).replace(/[^a-zA-Z0-9._-]/g, '');
        if (safeName) {
          fs.writeFileSync(path.join(UPLOADS_DIR, safeName), Buffer.from(payload.logo_asset.data_base64, 'base64'));
        }
      } catch {}
    }

    broadcastAllStudents('security_config_updated', { updated: true });
    broadcastAdmin('session_updated', { restored: true });
    logActivity('admin', req.admin.id, 'database_backup_restored', counts, getClientIp(req));

    res.json({
      ok: true,
      counts,
      message: `Backup berhasil dipulihkan! (${counts.classes} kelas, ${counts.students} siswa, ${counts.teachers} guru, ${counts.exams} ujian).`,
    });
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
      db.exec('PRAGMA foreign_keys = ON;');
    } catch {}
    res.status(500).json({ error: 'Gagal memulihkan backup: ' + err.message });
  }
});

router.put('/settings', requireAdmin, (req, res) => {
  const allowedKeys = [
    'app_name',
    'app_logo',
    'school_name',
    'school_address',
    'default_max_violations',
    'timeout_policy',
    'exam_rules',
    'verification_mode',
    'enable_fullscreen_lock',
    'enable_anti_split_screen',
    'enable_anti_notification_bubble',
    'enable_anti_screenshot',
    'enable_anti_copy_paste',
    'enable_anti_devtools',
    'enable_anti_multi_tab',
    'enable_watermark',
    'enable_sound_alerts',
    'violation_limit_action',
  ];
  const body = req.body || {};
  for (const key of allowedKeys) {
    if (body[key] !== undefined) {
      const val = key === 'exam_rules' && Array.isArray(body[key]) ? JSON.stringify(body[key]) : String(body[key]);
      setSetting(key, val);
    }
  }
  const updatedSettings = getAllSettings();
  broadcastAllStudents('security_config_updated', { updated: true });
  logActivity('admin', req.admin.id, 'settings_updated', Object.keys(body), getClientIp(req));
  res.json({ ok: true, settings: updatedSettings });
});

// Upload Custom Application Logo (PNG / JPG / WEBP / SVG up to 2MB)
router.post('/settings/logo', requireAdmin, logoUpload.single('logo'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'File gambar logo wajib diunggah.' });
  }
  const allowedMimes = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
  };
  const ext = allowedMimes[req.file.mimetype];
  if (!ext) {
    return res.status(400).json({
      error: 'Format logo tidak didukung. Gunakan file gambar PNG, JPG, WEBP, atau SVG (maksimal 2MB).',
    });
  }

  // Clean up previous custom uploaded logo file if any
  const prevLogo = getSetting('app_logo', '');
  if (prevLogo.startsWith('/uploads/logo-')) {
    const prevPath = path.join(UPLOADS_DIR, path.basename(prevLogo));
    try {
      if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
    } catch {}
  }

  const filename = `logo-${Date.now()}${ext}`;
  const destPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(destPath, req.file.buffer);

  const publicUrl = `/uploads/${filename}`;
  setSetting('app_logo', publicUrl);
  broadcastAllStudents('security_config_updated', { updated: true });
  logActivity('admin', req.admin.id, 'app_logo_updated', { app_logo: publicUrl }, getClientIp(req));

  res.json({ ok: true, app_logo: publicUrl });
});

router.delete('/settings/logo', requireAdmin, (req, res) => {
  const prevLogo = getSetting('app_logo', '');
  if (prevLogo.startsWith('/uploads/logo-')) {
    const prevPath = path.join(UPLOADS_DIR, path.basename(prevLogo));
    try {
      if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
    } catch {}
  }
  setSetting('app_logo', '/logo-sma-ku.svg');
  broadcastAllStudents('security_config_updated', { updated: true });
  logActivity('admin', req.admin.id, 'app_logo_reset', {}, getClientIp(req));
  res.json({ ok: true, app_logo: '/logo-sma-ku.svg' });
});

router.post('/settings/rotate-secret', requireAdmin, (req, res) => {
  const newSecret = `sku_${generateToken(20)}`;
  setSetting('webhook_secret', newSecret);
  logActivity('admin', req.admin.id, 'webhook_secret_rotated', {}, getClientIp(req));
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({
    webhook_secret: newSecret,
    apps_script_code: generateAppsScriptCode(`${baseUrl}/api/webhook/google-forms`, newSecret),
  });
});

function generateAppsScriptCode(endpointUrl, webhookSecret) {
  return `/**
 * GOOGLE APPS SCRIPT — VERIFIKASI OTOMATIS PORTAL UJIAN ONLINE
 * SMA KHAIRUL ULUM
 *
 * Cara pemasangan di Google Sheets (yang terhubung dengan Google Forms):
 * 1. Buka Google Sheets hasil respons Google Forms ujian.
 * 2. Pilih menu: Ekstensi (Extensions) -> Apps Script.
 * 3. Hapus kode default, tempel (paste) seluruh kode ini, lalu Simpan.
 * 4. Buka menu Pemicu (Triggers / ikon jam di sisi kiri) -> + Tambah Pemicu:
 *    - Pilih fungsi: onFormSubmitTrigger
 *    - Sumber acara: Dari spreadsheet (From spreadsheet)
 *    - Jenis acara: Saat formulir dikirim (On form submit)
 * 5. Simpan dan berikan izin akses yang diminta Google.
 */

const PORTAL_WEBHOOK_URL = "${endpointUrl}";
const PORTAL_WEBHOOK_SECRET = "${webhookSecret}";

// Nama kolom di Google Sheets (sesuaikan dengan pertanyaan di Google Forms Anda)
const COL_NISN = "NISN";
const COL_KODE_UJIAN = "Kode Ujian";
const COL_EMAIL = "Email Address";

function onFormSubmitTrigger(e) {
  try {
    const namedValues = (e && e.namedValues) ? e.namedValues : {};

    const getVal = (keyList) => {
      for (const k of keyList) {
        for (const col in namedValues) {
          if (col.trim().toLowerCase() === k.toLowerCase()) {
            return String(namedValues[col][0] || "").trim();
          }
        }
      }
      return "";
    };

    const nisn = getVal([COL_NISN, "NISN Siswa", "Kode Peserta"]);
    const examCode = getVal([COL_KODE_UJIAN, "ID Ujian", "Kode"]);
    const email = getVal([COL_EMAIL, "Alamat Email", "Email"]);
    const timestamp = getVal(["Timestamp"]) || new Date().toISOString();

    const payload = {
      nisn: nisn,
      exam_code: examCode,
      respondent_email: email,
      form_response_id: "GS-" + new Date().getTime() + "-" + nisn,
      submitted_at: new Date(timestamp).toISOString(),
      raw_answers: namedValues
    };

    const options = {
      method: "post",
      contentType: "application/json",
      headers: {
        "X-Webhook-Secret": PORTAL_WEBHOOK_SECRET
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };

    const response = UrlFetchApp.fetch(PORTAL_WEBHOOK_URL, options);
    Logger.log("Portal Response (" + response.getResponseCode() + "): " + response.getContentText());
  } catch (err) {
    Logger.log("Gagal mengirim verifikasi ke Portal Ujian: " + err.message);
  }
}`;
}

export default router;
