import { Router } from 'express';
import {
  db,
  getAllSettings,
  getEffectiveExamSecurityConfig,
  getGlobalSecurityConfig,
  getSetting,
  logActivity,
} from '../db.js';
import {
  generateToken,
  generateUUID,
  getClientIp,
  normalizeName,
  normalizeNisn,
} from '../security.js';
import { broadcastAdmin, registerSessionSSE } from '../sse.js';
import { evaluateExamSchedule, syncAutoScheduledExams } from '../schedule.js';

const router = Router();

// In-memory authorized Google Forms login grace windows (keyed by session.id)
// Prevents false violations when students sign in to Google Accounts for embedded Google Forms.
// Strictly capped (max 3 uses per session, max 120 seconds each) and audited in activity_logs.
const googleLoginGraceMap = new Map(); // sessionId -> { untilMs: number, count: number }

function computeExamEndDateTime(exam, startedAtIso) {
  const startedMs = new Date(startedAtIso).getTime();
  const durationEndMs = startedMs + Number(exam.duration_minutes || 90) * 60 * 1000;

  // Also respect scheduled exam end_time on exam_date (local server time)
  let scheduleEndMs = durationEndMs;
  if (exam.exam_date && exam.end_time) {
    const candidate = new Date(`${exam.exam_date}T${exam.end_time}:59`);
    if (!Number.isNaN(candidate.getTime()) && candidate.getTime() > startedMs) {
      scheduleEndMs = Math.min(durationEndMs, candidate.getTime());
    }
  }
  return new Date(scheduleEndMs).toISOString();
}

function enrichSession(sessionRow) {
  if (!sessionRow) return null;
  const student = db.prepare(`
    SELECT s.id, s.nisn, s.full_name, s.photo_url, s.gender, c.id as class_id, c.name as class_name, c.grade_level
    FROM students s
    JOIN classes c ON c.id = s.class_id
    WHERE s.id = ?
  `).get(sessionRow.student_id);

  const exam = db.prepare(`
    SELECT e.*, sub.name as subject_name, sub.code as subject_code, t.full_name as teacher_name
    FROM exams e
    JOIN subjects sub ON sub.id = e.subject_id
    JOIN teachers t ON t.id = e.teacher_id
    WHERE e.id = ?
  `).get(sessionRow.exam_id);

  const violations = db.prepare(`
    SELECT id, violation_type, severity, occurred_at, returned_at, duration_seconds, details
    FROM violations
    WHERE session_id = ?
    ORDER BY id DESC
    LIMIT 20
  `).all(sessionRow.id);

  const nowMs = Date.now();
  let remainingSeconds = null;
  if (sessionRow.ends_at) {
    remainingSeconds = Math.max(0, Math.floor((new Date(sessionRow.ends_at).getTime() - nowMs) / 1000));
  }

  return {
    ...sessionRow,
    is_flagged_risk: Boolean(sessionRow.is_flagged_risk),
    is_fullscreen: Boolean(sessionRow.is_fullscreen),
    device_info: safeJsonParse(sessionRow.device_info, {}),
    student,
    exam: exam
      ? {
          ...exam,
          is_active: Boolean(exam.is_active),
          auto_finish_on_timeout: Boolean(exam.auto_finish_on_timeout),
          require_fullscreen: Boolean(exam.require_fullscreen),
        }
      : null,
    violations,
    security_config: getEffectiveExamSecurityConfig(exam),
    server_now: new Date(nowMs).toISOString(),
    remaining_seconds: remainingSeconds,
  };
}

function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function enforceTimeoutIfExpired(session) {
  if (!session || session.status !== 'sedang_berlangsung' || !session.ends_at) return session;
  const nowMs = Date.now();
  const endsMs = new Date(session.ends_at).getTime();
  if (nowMs >= endsMs) {
    const nowIso = new Date(nowMs).toISOString();
    const policy = getSetting('timeout_policy', 'lock_and_wait_verification');
    const nextSubmissionStatus =
      session.submission_status === 'sudah_mengirim' ? 'sudah_mengirim' : 'terlambat';

    db.prepare(`
      UPDATE exam_sessions
      SET status = 'waktu_habis',
          submission_status = CASE WHEN submission_status = 'sudah_mengirim' THEN 'sudah_mengirim' ELSE ? END,
          ended_at = COALESCE(ended_at, ?),
          last_heartbeat_at = ?
      WHERE id = ?
    `).run(nextSubmissionStatus, nowIso, nowIso, session.id);

    logActivity('system', session.student_id, 'exam_timeout', { session_id: session.id, policy });
    broadcastAdmin('session_updated', { session_id: session.id, status: 'waktu_habis' });
    return db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(session.id);
  }
  return session;
}

function getStudentToken(req) {
  const headerToken = req.headers['x-session-token'];
  if (headerToken) return String(headerToken);
  if (req.query.token) return String(req.query.token);
  if (req.cookies?.student_session_token) return String(req.cookies.student_session_token);
  return '';
}

function authenticateSession(req, res, next) {
  const token = getStudentToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Sesi ujian tidak ditemukan. Silakan login kembali.' });
  }
  let session = db.prepare('SELECT * FROM exam_sessions WHERE session_token = ?').get(token);
  if (!session) {
    return res.status(401).json({ error: 'Sesi tidak valid atau telah digantikan. Silakan login kembali.' });
  }
  const stuBlock = db.prepare('SELECT is_blocked_exam, block_reason FROM students WHERE id = ?').get(session.student_id);
  if (stuBlock?.is_blocked_exam) {
    return res.status(403).json({
      blocked: true,
      error: `AKSES UJIAN DIBLOKIR: ${
        stuBlock.block_reason || 'Anda tidak diikutkan dalam ujian ini oleh Admin/Panitia Ujian.'
      }`,
    });
  }
  session = enforceTimeoutIfExpired(session);
  req.examSession = session;
  next();
}

function getSecurityConfig() {
  return getGlobalSecurityConfig();
}

// Public portal configuration (for login screen)
router.get('/config', (req, res) => {
  const settings = getAllSettings();
  res.json({
    app_name: settings.app_name || 'PORTAL UJIAN ONLINE',
    app_logo: settings.app_logo || '/logo-sma-ku.svg',
    school_name: settings.school_name || 'SMA KHAIRUL ULUM',
    school_address: settings.school_address || '',
    exam_rules: safeJsonParse(settings.exam_rules, []),
    security_config: getSecurityConfig(),
    server_now: new Date().toISOString(),
  });
});

// 1. Student Login (Nama Lengkap + NISN)
router.post('/login', (req, res) => {
  const { full_name, nisn, device_fingerprint, device_info } = req.body || {};
  const cleanNisn = normalizeNisn(nisn);
  const cleanName = normalizeName(full_name);

  if (!cleanName || !cleanNisn) {
    return res.status(400).json({ error: 'Nama Lengkap dan NISN wajib diisi.' });
  }

  const student = db.prepare(`
    SELECT s.*, c.name as class_name, c.grade_level
    FROM students s
    JOIN classes c ON c.id = s.class_id
    WHERE s.nisn = ?
  `).get(cleanNisn);

  if (!student) {
    logActivity('student', cleanNisn, 'login_failed_nisn', { full_name }, getClientIp(req));
    return res.status(401).json({
      error: 'NISN tidak terdaftar pada database siswa SMA KHAIRUL ULUM. Periksa kembali NISN Anda.',
    });
  }

  if (student.is_blocked_exam) {
    logActivity('student', student.id, 'login_blocked_by_admin', { nisn: cleanNisn, reason: student.block_reason || '' }, getClientIp(req));
    return res.status(403).json({
      blocked: true,
      error:
        `AKSES UJIAN DIBLOKIR: ${
          student.block_reason || 'Akun Anda dikunci oleh Admin/Panitia sehingga tidak diikutkan pada ujian ini.'
        } Silakan hubungi Panitia/Admin Ujian untuk informasi lebih lanjut.`,
    });
  }

  if (student.is_locked_violation) {
    logActivity('student', student.id, 'login_blocked_account_locked', { nisn: cleanNisn }, getClientIp(req));
    return res.status(403).json({
      locked: true,
      error:
        `AKUN TERKUNCI: ${
          student.lock_reason || 'Anda telah mencapai batas pelanggaran maksimal saat ujian.'
        } Anda tidak dapat masuk atau mengerjakan ujian selama akun belum direset oleh Admin/Pengawas.`,
    });
  }

  if (!student.is_active) {
    return res.status(403).json({
      error: 'Akun siswa ini sedang dinonaktifkan. Hubungi panitia/admin ujian.',
    });
  }

  if (normalizeName(student.full_name) !== cleanName) {
    logActivity('student', student.id, 'login_failed_name_mismatch', { nisn: cleanNisn, entered: full_name }, getClientIp(req));
    return res.status(401).json({
      error: 'Nama Lengkap tidak cocok dengan NISN yang terdaftar. Pastikan ejaan sesuai data sekolah.',
    });
  }

  const fingerprint = String(device_fingerprint || 'unknown-device').slice(0, 128);
  const ip = getClientIp(req);
  const deviceMeta = JSON.stringify({
    ...(typeof device_info === 'object' && device_info ? device_info : {}),
    userAgent: req.headers['user-agent'] || '',
  });

  // Check if student already has an active running session
  const activeSession = db.prepare(`
    SELECT * FROM exam_sessions
    WHERE student_id = ? AND status IN ('sedang_berlangsung', 'menunggu_konfirmasi', 'menunggu_verifikasi', 'terkunci_pelanggaran')
    ORDER BY logged_in_at DESC
    LIMIT 1
  `).get(student.id);

  if (activeSession) {
    const checked = enforceTimeoutIfExpired(activeSession);
    if (
      ['sedang_berlangsung', 'menunggu_konfirmasi', 'menunggu_verifikasi', 'terkunci_pelanggaran'].includes(checked.status) &&
      checked.device_fingerprint &&
      checked.device_fingerprint !== 'ADMIN_UNLOCKED' &&
      checked.device_fingerprint !== fingerprint
    ) {
      // Block concurrent session on another device & record security violation
      db.prepare(`
        INSERT INTO violations (session_id, student_id, exam_id, violation_type, severity, details)
        VALUES (?, ?, ?, 'duplicate_device_attempt', 'peringatan_serius', ?)
      `).run(
        checked.id,
        student.id,
        checked.exam_id,
        `Percobaan login dari perangkat lain ditolak (IP: ${ip})`
      );
      db.prepare(`
        UPDATE exam_sessions
        SET violation_count = violation_count + 1, is_flagged_risk = 1
        WHERE id = ?
      `).run(checked.id);

      broadcastAdmin('violation_alert', {
        session_id: checked.id,
        student_name: student.full_name,
        nisn: student.nisn,
        violation_type: 'duplicate_device_attempt',
        severity: 'peringatan_serius',
        details: `Percobaan login dari perangkat lain ditolak (IP: ${ip})`,
      });

      logActivity('student', student.id, 'duplicate_device_blocked', { session_id: checked.id, ip }, ip);

      return res.status(409).json({
        error:
          'Akun ini sedang memiliki sesi ujian aktif di perangkat lain. Satu akun hanya diperbolehkan 1 sesi aktif. Hubungi proktor/admin jika perangkat Anda bermasalah.',
      });
    }

    // Same device or admin unlocked -> restore session seamlessly!
    if (checked.device_fingerprint === 'ADMIN_UNLOCKED') {
      db.prepare(`
        UPDATE exam_sessions SET device_fingerprint = ?, device_info = ?, ip_address = ?, last_heartbeat_at = datetime('now')
        WHERE id = ?
      `).run(fingerprint, deviceMeta, ip, checked.id);
    }

    const restored = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(checked.id);
    res.cookie('student_session_token', restored.session_token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 12 * 60 * 60 * 1000,
    });

    logActivity('student', student.id, 'session_recovered', { session_id: restored.id }, ip);

    return res.json({
      recovered: true,
      session_token: restored.session_token,
      session: enrichSession(restored),
      student: {
        id: student.id,
        nisn: student.nisn,
        full_name: student.full_name,
        class_id: student.class_id,
        class_name: student.class_name,
        grade_level: student.grade_level,
        photo_url: student.photo_url,
      },
      exams: getExamsForStudent(student.id, student.class_id),
    });
  }

  // Get available exams for student's class
  const exams = getExamsForStudent(student.id, student.class_id);

  // Create a short-lived pre-exam auth token (or attach to first available exam later)
  // We store a lightweight login state in signed payload or return available exams + student token
  // Actually, let's create or fetch a `belum_dimulai` session if there's an active exam, or issue a login token
  const loginToken = generateToken(24);
  // Save login record in activity logs
  logActivity('student', student.id, 'student_login', { nisn: student.nisn, device: fingerprint }, ip);

  // If there is at least 1 active exam that hasn't finished yet, we return the list so student confirms & picks exam
  res.json({
    recovered: false,
    login_token: loginToken,
    student: {
      id: student.id,
      nisn: student.nisn,
      full_name: student.full_name,
      class_id: student.class_id,
      class_name: student.class_name,
      grade_level: student.grade_level,
      photo_url: student.photo_url,
    },
    exams,
    rules: safeJsonParse(getSetting('exam_rules', '[]'), []),
    server_now: new Date().toISOString(),
  });
});

function getExamsForStudent(studentId, classId) {
  syncAutoScheduledExams();
  const nowMs = Date.now();
  const rows = db.prepare(`
    SELECT e.*, sub.name as subject_name, sub.code as subject_code, t.full_name as teacher_name,
           es.id as session_id, es.status as session_status, es.submission_status,
           es.violation_count, es.started_at, es.ends_at, es.verified_at
    FROM exams e
    JOIN exam_classes ec ON ec.exam_id = e.id AND ec.class_id = ?
    JOIN subjects sub ON sub.id = e.subject_id
    JOIN teachers t ON t.id = e.teacher_id
    LEFT JOIN exam_sessions es ON es.exam_id = e.id AND es.student_id = ?
    WHERE e.is_active = 1 OR e.auto_start_schedule = 1
    ORDER BY e.exam_date DESC, e.start_time ASC
  `).all(classId, studentId);

  return rows
    .map((r) => {
      const sched = evaluateExamSchedule(r, nowMs);
      return {
        ...r,
        is_active: Boolean(r.is_active),
        require_fullscreen: Boolean(r.require_fullscreen),
        auto_finish_on_timeout: Boolean(r.auto_finish_on_timeout),
        security_config: getEffectiveExamSecurityConfig(r),
        ...sched,
      };
    })
    .filter((ex) => {
      // Hide ended auto-scheduled exams unless student already has a session record to review
      if (ex.auto_start_schedule && ex.schedule_status === 'ended' && !ex.session_id) return false;
      return true;
    });
}

// Refresh student's exam list & schedule countdowns
router.get('/exams', (req, res) => {
  const studentId = Number(req.query.student_id);
  const nisn = normalizeNisn(req.query.nisn || '');
  if (!studentId || !nisn) return res.status(400).json({ error: 'Parameter siswa tidak valid.' });
  const student = db.prepare('SELECT id, class_id, is_blocked_exam, block_reason FROM students WHERE id = ? AND nisn = ?').get(studentId, nisn);
  if (!student) return res.status(404).json({ error: 'Siswa tidak ditemukan.' });
  if (student.is_blocked_exam) {
    return res.status(403).json({
      blocked: true,
      error: `AKSES UJIAN DIBLOKIR: ${
        student.block_reason || 'Akun Anda dikunci oleh Admin/Panitia sehingga tidak diikutkan pada ujian ini.'
      }`,
    });
  }
  res.json({
    exams: getExamsForStudent(student.id, student.class_id),
    server_now: new Date().toISOString(),
  });
});

// 2. Select & Initialize Exam Session (before pressing MULAI UJIAN or on pressing MULAI UJIAN)
router.post('/exam/start', (req, res) => {
  syncAutoScheduledExams();
  const {
    student_id,
    nisn,
    exam_id,
    rules_accepted,
    fullscreen_active,
    mobile_strict_mode,
    device_fingerprint,
    device_info,
  } = req.body || {};

  if (!rules_accepted) {
    return res.status(400).json({
      error: 'Anda harus menyetujui tata tertib dan pernyataan kesediaan mengikuti ujian terlebih dahulu.',
    });
  }

  const student = db.prepare(`
    SELECT s.*, c.name as class_name FROM students s JOIN classes c ON c.id = s.class_id
    WHERE s.id = ? AND s.nisn = ?
  `).get(Number(student_id), normalizeNisn(nisn));

  if (!student) {
    return res.status(401).json({ error: 'Identitas siswa tidak valid.' });
  }
  if (student.is_blocked_exam) {
    return res.status(403).json({
      blocked: true,
      error: `AKSES UJIAN DIBLOKIR: ${
        student.block_reason || 'Akun Anda dikunci oleh Admin/Panitia sehingga tidak diikutkan pada ujian ini.'
      } Hubungi Panitia/Admin Ujian.`,
    });
  }
  if (student.is_locked_violation || !student.is_active) {
    return res.status(403).json({
      locked: true,
      error: student.is_locked_violation
        ? `AKUN TERKUNCI: ${student.lock_reason || 'Akun terkunci karena pelanggaran maksimal.'} Hubungi Admin untuk mereset akun Anda.`
        : 'Akun siswa ini sedang dinonaktifkan. Hubungi admin.',
    });
  }

  const exam = db.prepare(`
    SELECT e.*
    FROM exams e
    JOIN exam_classes ec ON ec.exam_id = e.id AND ec.class_id = ?
    WHERE e.id = ?
  `).get(student.class_id, Number(exam_id));

  if (!exam) {
    return res.status(404).json({ error: 'Ujian tidak ditemukan atau bukan untuk kelas Anda.' });
  }

  const sched = evaluateExamSchedule(exam);
  if (exam.auto_start_schedule) {
    if (sched.schedule_status === 'upcoming') {
      return res.status(403).json({
        error: `Ujian belum memasuki waktu jadwal. Ujian akan dimulai otomatis pada ${exam.exam_date} pukul ${exam.start_time} WIB.`,
        schedule: sched,
      });
    }
    if (sched.schedule_status === 'ended') {
      return res.status(403).json({
        error: `Jadwal ujian telah berakhir pada ${exam.exam_date} pukul ${exam.end_time} WIB.`,
        schedule: sched,
      });
    }
  } else if (!exam.is_active) {
    return res.status(404).json({ error: 'Ujian sedang tidak aktif.' });
  }

  const ua = String(req.headers['user-agent'] || '');
  const isIOSClient = /iPhone|iPad|iPod/i.test(ua) || String(device_info?.os || '').toLowerCase().includes('ios');
  const allowedMobileFallback = Boolean(mobile_strict_mode && isIOSClient);

  if (exam.require_fullscreen && !fullscreen_active && !allowedMobileFallback) {
    return res.status(400).json({
      error: 'Mode Layar Penuh (Fullscreen) wajib aktif sebelum ujian dapat dimulai.',
    });
  }

  const fingerprint = String(device_fingerprint || 'unknown-device').slice(0, 128);
  const ip = getClientIp(req);
  const deviceMeta = JSON.stringify({
    ...(typeof device_info === 'object' && device_info ? device_info : {}),
    userAgent: req.headers['user-agent'] || '',
  });

  // Ensure student does not have another DIFFERENT exam running concurrently
  const otherRunning = db.prepare(`
    SELECT id, exam_id FROM exam_sessions
    WHERE student_id = ? AND exam_id != ? AND status = 'sedang_berlangsung'
  `).get(student.id, exam.id);
  if (otherRunning) {
    return res.status(409).json({
      error: 'Anda masih memiliki sesi ujian lain yang sedang berlangsung. Selesaikan ujian tersebut terlebih dahulu.',
    });
  }

  // Check existing session for (student_id, exam_id)
  let existing = db.prepare(`
    SELECT * FROM exam_sessions WHERE student_id = ? AND exam_id = ?
  `).get(student.id, exam.id);

  if (existing) {
    existing = enforceTimeoutIfExpired(existing);

    if (['selesai', 'waktu_habis', 'dibatalkan_admin'].includes(existing.status)) {
      return res.status(403).json({
        error:
          existing.status === 'selesai'
            ? 'Anda sudah menyelesaikan ujian ini dan pengiriman jawaban telah terverifikasi.'
            : existing.status === 'waktu_habis'
            ? 'Waktu ujian Anda untuk mata pelajaran ini telah berakhir.'
            : 'Sesi ujian Anda telah dibatalkan oleh admin. Hubungi pengawas.',
        session: enrichSession(existing),
      });
    }

    if (
      existing.device_fingerprint &&
      existing.device_fingerprint !== 'ADMIN_UNLOCKED' &&
      existing.device_fingerprint !== fingerprint
    ) {
      return res.status(409).json({
        error: 'Sesi ujian ini terkunci pada perangkat pertama yang Anda gunakan. Hubungi admin untuk membuka kunci perangkat.',
      });
    }

    // Resume existing session WITHOUT resetting timer!
    const nowIso = new Date().toISOString();
    const startedAt = existing.started_at || nowIso;
    const endsAt = existing.ends_at || computeExamEndDateTime(exam, startedAt);
    const nextStatus = existing.status === 'belum_dimulai' ? 'sedang_berlangsung' : existing.status;

    db.prepare(`
      UPDATE exam_sessions
      SET status = ?,
          submission_status = CASE WHEN submission_status = 'belum_mengirim' THEN 'sedang_mengerjakan' ELSE submission_status END,
          started_at = ?,
          ends_at = ?,
          rules_accepted_at = COALESCE(rules_accepted_at, ?),
          device_fingerprint = ?,
          device_info = ?,
          ip_address = ?,
          is_fullscreen = ?,
          last_heartbeat_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      startedAt,
      endsAt,
      nowIso,
      fingerprint,
      deviceMeta,
      ip,
      fullscreen_active ? 1 : 0,
      nowIso,
      existing.id
    );

    const updated = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(existing.id);
    res.cookie('student_session_token', updated.session_token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 12 * 60 * 60 * 1000,
    });

    broadcastAdmin('session_updated', { session_id: updated.id, status: updated.status });

    return res.json({
      resumed: true,
      session_token: updated.session_token,
      session: enrichSession(updated),
    });
  }

  // Create fresh exam session
  const sessionId = generateUUID();
  const sessionToken = generateToken(32);
  const nowIso = new Date().toISOString();
  const endsAt = computeExamEndDateTime(exam, nowIso);

  db.prepare(`
    INSERT INTO exam_sessions (
      id, student_id, exam_id, session_token, device_fingerprint, device_info, ip_address,
      status, submission_status, rules_accepted_at, logged_in_at, started_at, ends_at,
      last_heartbeat_at, is_fullscreen
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'sedang_berlangsung', 'sedang_mengerjakan', ?, ?, ?, ?, ?, ?)
  `).run(
    sessionId,
    student.id,
    exam.id,
    sessionToken,
    fingerprint,
    deviceMeta,
    ip,
    nowIso,
    nowIso,
    nowIso,
    endsAt,
    nowIso,
    fullscreen_active ? 1 : 0
  );

  // Check if a webhook verification already arrived earlier (edge case)
  const existingVerification = db.prepare(`
    SELECT * FROM submission_verifications
    WHERE nisn_received = ? AND (exam_id = ? OR exam_code_received = ?) AND match_status = 'unmatched'
    ORDER BY id DESC LIMIT 1
  `).get(student.nisn, exam.id, exam.exam_code);

  if (existingVerification) {
    db.prepare(`
      UPDATE exam_sessions
      SET status = 'selesai', submission_status = 'sudah_mengirim', verified_at = ?, ended_at = ?
      WHERE id = ?
    `).run(nowIso, nowIso, sessionId);
    db.prepare(`
      UPDATE submission_verifications SET session_id = ?, student_id = ?, exam_id = ?, match_status = 'matched'
      WHERE id = ?
    `).run(sessionId, student.id, exam.id, existingVerification.id);
  }

  const created = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(sessionId);
  res.cookie('student_session_token', sessionToken, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60 * 1000,
  });

  logActivity('student', student.id, 'exam_started', { session_id: sessionId, exam_code: exam.exam_code }, ip);
  broadcastAdmin('session_started', {
    session_id: sessionId,
    student_name: student.full_name,
    nisn: student.nisn,
    class_name: student.class_name,
    exam_title: exam.title,
  });

  res.status(201).json({
    resumed: false,
    session_token: sessionToken,
    session: enrichSession(created),
  });
});

// 3. Get Current Session (for reload / disconnect recovery)
router.get('/session', authenticateSession, (req, res) => {
  res.json({ session: enrichSession(req.examSession) });
});

// 4. Server-Synced Heartbeat & Fullscreen Status
router.post('/exam/heartbeat', authenticateSession, (req, res) => {
  const { is_fullscreen } = req.body || {};
  const nowIso = new Date().toISOString();

  db.prepare(`
    UPDATE exam_sessions
    SET last_heartbeat_at = ?, is_fullscreen = ?
    WHERE id = ?
  `).run(nowIso, is_fullscreen ? 1 : 0, req.examSession.id);

  let latest = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(req.examSession.id);
  latest = enforceTimeoutIfExpired(latest);

  res.json({
    session: enrichSession(latest),
    server_now: nowIso,
  });
});

// 5. Record Security Violation (Fullscreen exit, split-screen, tab switch, visibility hidden, screenshot, multi-tab, etc.)
router.post('/exam/violation', authenticateSession, (req, res) => {
  const session = req.examSession;
  if (!['sedang_berlangsung', 'menunggu_konfirmasi', 'menunggu_verifikasi'].includes(session.status)) {
    return res.json({ ignored: true, session: enrichSession(session) });
  }

  const { violation_type, details } = req.body || {};

  // If student is inside an authorized Google Forms Account Login grace window,
  // ignore fullscreen/tab/blur/overlay events so signing into Google Forms is NEVER flagged!
  const grace = googleLoginGraceMap.get(session.id);
  const googleAuthIgnoredTypes = [
    'exit_fullscreen',
    'page_hidden',
    'tab_switch',
    'window_blur',
    'notification_bubble_overlay',
    'split_screen_detected',
    'floating_window_detected',
  ];
  if (grace && Date.now() <= grace.untilMs && googleAuthIgnoredTypes.includes(violation_type)) {
    return res.json({
      ignored: true,
      google_login_grace: true,
      violation_count: session.violation_count,
      session: enrichSession(session),
    });
  }

  const allowedTypes = [
    'exit_fullscreen',
    'split_screen_detected',
    'floating_window_detected',
    'tab_switch',
    'window_blur',
    'page_hidden',
    'multi_tab_attempt',
    'screenshot_attempt',
    'copy_paste_attempt',
    'context_menu',
    'shortcut_blocked',
    'devtools_suspect',
    'notification_bubble_overlay',
    'pip_floating_detected',
  ];
  const type = allowedTypes.includes(violation_type) ? violation_type : 'window_blur';

  const exam = db.prepare('SELECT max_violations, title, exam_code, security_config FROM exams WHERE id = ?').get(session.exam_id);
  const student = db.prepare('SELECT full_name, nisn FROM students WHERE id = ?').get(session.student_id);
  const maxViolations = Number(exam?.max_violations || getSetting('default_max_violations', '3'));
  const secCfg = getEffectiveExamSecurityConfig(exam);

  // Deduplicate rapid double events (e.g., fullscreen exit + split-screen/blur firing within 1.5s)
  const recent = db.prepare(`
    SELECT id, occurred_at FROM violations
    WHERE session_id = ? AND violation_type = ? AND (strftime('%s', 'now') - strftime('%s', occurred_at)) < 2
    ORDER BY id DESC LIMIT 1
  `).get(session.id, type);

  if (recent) {
    const current = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(session.id);
    return res.json({
      deduplicated: true,
      violation_id: recent.id,
      violation_count: current.violation_count,
      max_violations: maxViolations,
      severity:
        current.violation_count >= maxViolations
          ? 'peringatan_serius'
          : current.violation_count === 2
          ? 'peringatan_2'
          : 'peringatan_1',
      session: enrichSession(current),
    });
  }

  const newCount = Number(session.violation_count || 0) + 1;
  let severity = 'peringatan_1';
  let isFlaggedRisk = session.is_flagged_risk ? 1 : 0;
  let nextStatus = session.status;
  let lockAccountAndLogout = false;
  let resetAndLogout = false;

  if (newCount >= maxViolations) {
    severity = 'peringatan_serius';
    isFlaggedRisk = 1;
    if (secCfg.violation_limit_action === 'lock_and_logout') {
      lockAccountAndLogout = true;
    } else if (secCfg.violation_limit_action === 'reset_and_logout') {
      resetAndLogout = true;
    } else if (secCfg.violation_limit_action === 'auto_lock') {
      nextStatus = 'terkunci_pelanggaran';
    }
  } else if (newCount === 2) {
    severity = 'peringatan_2';
  }

  const info = db.prepare(`
    INSERT INTO violations (session_id, student_id, exam_id, violation_type, severity, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(session.id, session.student_id, session.exam_id, type, severity, String(details || '').slice(0, 300));

  if (lockAccountAndLogout) {
    // LOCK STUDENT ACCOUNT + INVALIDATE SESSION + REQUIRE ADMIN RESET BEFORE STUDENT CAN LOG IN OR RETAKE EXAM!
    const rotatedToken = generateToken(32);
    const lockReason = `Mencapai batas pelanggaran maksimal (${newCount}/${maxViolations}) pada ujian ${exam?.exam_code || ''}.`;
    const sessionNote = `Akun terkunci & soal direset otomatis (${new Date().toLocaleTimeString('id-ID')}) karena pelanggaran maksimal (${newCount}/${maxViolations}). Wajib direset admin.`;

    db.prepare(`
      UPDATE students
      SET is_locked_violation = 1,
          is_active = 0,
          lock_reason = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(lockReason, session.student_id);

    db.prepare(`
      UPDATE exam_sessions
      SET session_token = ?,
          status = 'terkunci_pelanggaran',
          submission_status = 'perlu_pemeriksaan_admin',
          started_at = NULL,
          ends_at = NULL,
          rules_accepted_at = NULL,
          ended_at = datetime('now'),
          violation_count = ?,
          is_flagged_risk = 1,
          is_fullscreen = 0,
          admin_notes = ?,
          last_heartbeat_at = datetime('now')
      WHERE id = ?
    `).run(rotatedToken, newCount, sessionNote, session.id);

    res.clearCookie('student_session_token');

    logActivity(
      'student',
      session.student_id,
      'account_locked_max_violations',
      { session_id: session.id, type, count: newCount, max: maxViolations },
      getClientIp(req)
    );

    broadcastAdmin('violation_alert', {
      violation_id: Number(info.lastInsertRowid),
      session_id: session.id,
      student_id: session.student_id,
      student_name: student?.full_name || '',
      nisn: student?.nisn || '',
      exam_title: exam?.title || '',
      violation_type: type,
      violation_count: newCount,
      max_violations: maxViolations,
      severity: 'peringatan_serius',
      is_flagged_risk: true,
      is_account_locked: true,
      is_reset: true,
      details: `AKUN TERKUNCI (${newCount}/${maxViolations}) — Siswa dikembalikan ke Login & tidak bisa ujian sebelum direset Admin.`,
    });

    return res.json({
      violation_id: Number(info.lastInsertRowid),
      violation_count: newCount,
      max_violations: maxViolations,
      severity: 'peringatan_serius',
      is_flagged_risk: true,
      reset_and_logout: true,
      account_locked: true,
      warning_message: `BATAS PELANGGARAN MAKSIMAL TERCAPAI (${newCount}/${maxViolations})! Akun Anda telah DIKUNCI OTOMATIS, soal direset, dan Anda diarahkan kembali ke halaman Login. Hubungi Admin/Pengawas untuk mereset akun Anda agar dapat mengerjakan ujian kembali.`,
      session: null,
    });
  }

  if (resetAndLogout) {
    // Reset exam session & invalidate current session token while preserving full violations audit log!
    const rotatedToken = generateToken(32);
    const resetNote = `Sesi & soal direset otomatis (${new Date().toLocaleTimeString('id-ID')}) karena mencapai batas pelanggaran maksimal (${newCount}/${maxViolations}).`;
    db.prepare(`
      UPDATE exam_sessions
      SET session_token = ?,
          status = 'belum_dimulai',
          submission_status = 'belum_mengirim',
          rules_accepted_at = NULL,
          started_at = NULL,
          ends_at = NULL,
          submitted_claimed_at = NULL,
          verified_at = NULL,
          ended_at = NULL,
          violation_count = 0,
          is_flagged_risk = 1,
          is_fullscreen = 0,
          device_fingerprint = 'ADMIN_UNLOCKED',
          admin_notes = ?,
          last_heartbeat_at = datetime('now')
      WHERE id = ?
    `).run(rotatedToken, resetNote, session.id);

    res.clearCookie('student_session_token');

    logActivity(
      'student',
      session.student_id,
      'exam_reset_max_violations',
      { session_id: session.id, type, count: newCount, max: maxViolations },
      getClientIp(req)
    );

    broadcastAdmin('violation_alert', {
      violation_id: Number(info.lastInsertRowid),
      session_id: session.id,
      student_id: session.student_id,
      student_name: student?.full_name || '',
      nisn: student?.nisn || '',
      exam_title: exam?.title || '',
      violation_type: type,
      violation_count: newCount,
      max_violations: maxViolations,
      severity: 'peringatan_serius',
      is_flagged_risk: true,
      is_reset: true,
      details: `Mencapai batas pelanggaran (${newCount}/${maxViolations}) — Soal direset & siswa dikembalikan ke Login.`,
    });

    return res.json({
      violation_id: Number(info.lastInsertRowid),
      violation_count: newCount,
      max_violations: maxViolations,
      severity: 'peringatan_serius',
      is_flagged_risk: true,
      reset_and_logout: true,
      warning_message: `BATAS PELANGGARAN MAKSIMAL TERCAPAI (${newCount}/${maxViolations})! Sesi ujian dan soal Anda telah direset otomatis. Anda akan diarahkan kembali ke halaman Login.`,
      session: null,
    });
  }

  db.prepare(`
    UPDATE exam_sessions
    SET status = ?,
        violation_count = ?,
        is_flagged_risk = ?,
        is_fullscreen = CASE WHEN ? = 'exit_fullscreen' THEN 0 ELSE is_fullscreen END,
        last_heartbeat_at = datetime('now')
    WHERE id = ?
  `).run(nextStatus, newCount, isFlaggedRisk, type, session.id);

  const updated = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(session.id);

  logActivity(
    'student',
    session.student_id,
    'exam_violation',
    { session_id: session.id, type, count: newCount, severity, locked: nextStatus === 'terkunci_pelanggaran' },
    getClientIp(req)
  );

  // Notify admin immediately with real-time alarm payload
  broadcastAdmin('violation_alert', {
    violation_id: Number(info.lastInsertRowid),
    session_id: session.id,
    student_id: session.student_id,
    student_name: student?.full_name || '',
    nisn: student?.nisn || '',
    exam_title: exam?.title || '',
    violation_type: type,
    violation_count: newCount,
    max_violations: maxViolations,
    severity,
    is_flagged_risk: Boolean(isFlaggedRisk),
    is_locked: nextStatus === 'terkunci_pelanggaran',
    details: String(details || ''),
  });

  res.json({
    violation_id: Number(info.lastInsertRowid),
    violation_count: newCount,
    max_violations: maxViolations,
    severity,
    is_flagged_risk: Boolean(isFlaggedRisk),
    is_locked: nextStatus === 'terkunci_pelanggaran',
    reset_and_logout: false,
    warning_message:
      nextStatus === 'terkunci_pelanggaran'
        ? `SESI UJIAN TERKUNCI OTOMATIS (Pelanggaran ke-${newCount}/${maxViolations}): Anda telah mencapai batas pelanggaran. Hubungi pengawas ruangan untuk membuka kunci sesi ujian.`
        : severity === 'peringatan_serius'
        ? `PERINGATAN SERIUS (Pelanggaran ke-${newCount} dari batas ${maxViolations}): Aktivitas Anda telah dilaporkan secara real-time ke pengawas/admin dan akun Anda ditandai berisiko pelanggaran.`
        : severity === 'peringatan_2'
        ? `PERINGATAN KEDUA (Pelanggaran ke-${newCount}): Pelanggaran tercatat di server. Satu pelanggaran lagi akan mereset soal dan mengembalikan Anda ke halaman Login.`
        : `PERINGATAN PERTAMA (Pelanggaran ke-${newCount}): Aktivitas mencurigakan terdeteksi (${details || type}). Segera kembali ke layar penuh dan fokus pada halaman ujian.`,
    session: enrichSession(updated),
  });
});

// 5b. Authorized Google Forms Account Login Grace Mode (prevents false violations when Google Forms requires Google Sign-In)
router.post('/exam/google-login-pause', authenticateSession, (req, res) => {
  const session = req.examSession;
  if (!['sedang_berlangsung', 'menunggu_konfirmasi', 'menunggu_verifikasi'].includes(session.status)) {
    return res.status(400).json({ error: 'Sesi ujian tidak sedang berlangsung.' });
  }

  const prev = googleLoginGraceMap.get(session.id) || { untilMs: 0, count: 0 };
  const isAuto = Boolean(req.body?.auto);
  const MAX_GOOGLE_AUTH_USES = 3;

  if (prev.untilMs > Date.now() + 5000) {
    return res.json({
      ok: true,
      grace_seconds: Math.ceil((prev.untilMs - Date.now()) / 1000),
      uses_remaining: Math.max(0, MAX_GOOGLE_AUTH_USES - prev.count),
    });
  }

  if (prev.count >= MAX_GOOGLE_AUTH_USES) {
    return res.status(429).json({
      error: 'Batas izin login akun Google (maks. 3 kali per ujian) telah tercapai. Hubungi pengawas jika masih terkendala.',
    });
  }

  const durationSec = isAuto ? 90 : 120;
  const nextState = {
    untilMs: Date.now() + durationSec * 1000,
    count: prev.count + 1,
  };
  googleLoginGraceMap.set(session.id, nextState);

  logActivity(
    'student',
    session.student_id,
    'google_login_started',
    { session_id: session.id, auto: isAuto, attempt: nextState.count, duration_seconds: durationSec },
    getClientIp(req)
  );
  broadcastAdmin('student_google_login', {
    session_id: session.id,
    student_id: session.student_id,
    attempt: nextState.count,
    auto: isAuto,
  });

  res.json({
    ok: true,
    grace_seconds: durationSec,
    uses_remaining: Math.max(0, MAX_GOOGLE_AUTH_USES - nextState.count),
    message: `Mode Login Akun Google aktif selama ${durationSec} detik (tidak terbaca pelanggaran).`,
  });
});

router.post('/exam/google-login-resume', authenticateSession, (req, res) => {
  const session = req.examSession;
  const prev = googleLoginGraceMap.get(session.id);
  if (prev) {
    googleLoginGraceMap.set(session.id, { ...prev, untilMs: 0 });
  }
  logActivity('student', session.student_id, 'google_login_resumed', { session_id: session.id }, getClientIp(req));
  res.json({ ok: true, message: 'Keamanan penuh ruang ujian diaktifkan kembali.' });
});

// 6. Record Return Duration for an Open Violation
router.post('/exam/violation-return', authenticateSession, (req, res) => {
  const { violation_id, duration_seconds } = req.body || {};
  const dur = Math.max(0, Math.min(86400, Number(duration_seconds || 0)));

  if (violation_id) {
    db.prepare(`
      UPDATE violations
      SET returned_at = datetime('now'), duration_seconds = ?
      WHERE id = ? AND session_id = ?
    `).run(dur, Number(violation_id), req.examSession.id);
  } else {
    db.prepare(`
      UPDATE violations
      SET returned_at = datetime('now'), duration_seconds = ?
      WHERE id = (
        SELECT id FROM violations WHERE session_id = ? AND returned_at IS NULL ORDER BY id DESC LIMIT 1
      )
    `).run(dur, req.examSession.id);
  }

  db.prepare(`UPDATE exam_sessions SET is_fullscreen = 1, last_heartbeat_at = datetime('now') WHERE id = ?`).run(
    req.examSession.id
  );

  res.json({ ok: true });
});

// 7. Complete Exam directly in-app (default mode: direct_app, NO Google Apps Script required)
//    OR wait for Google Sheets webhook when admin switches verification_mode to 'apps_script_required'.
router.post('/exam/claim-submitted', authenticateSession, (req, res) => {
  const session = req.examSession;
  if (session.status === 'selesai') {
    return res.json({ verified: true, mode: 'direct_app', session: enrichSession(session) });
  }
  if (session.status === 'terkunci_pelanggaran') {
    return res.status(403).json({ error: 'Sesi Anda sedang terkunci karena batas pelanggaran. Hubungi pengawas.' });
  }

  const nowIso = new Date().toISOString();
  const { confirmed_submitted, confirm_nisn_last4 } = req.body || {};

  const student = db.prepare('SELECT id, nisn, full_name FROM students WHERE id = ?').get(session.student_id);
  const exam = db.prepare('SELECT id, exam_code, title, security_config FROM exams WHERE id = ?').get(session.exam_id);
  const secCfg = getEffectiveExamSecurityConfig(exam);

  // Check if a matching Google Sheets verification arrived for THIS session (not a stale previous attempt)
  const matched = db.prepare(`
    SELECT * FROM submission_verifications
    WHERE (session_id = ? OR (nisn_received = ? AND (exam_id = ? OR exam_code_received = ?) AND received_at >= ?))
    ORDER BY id DESC LIMIT 1
  `).get(session.id, student?.nisn || '', session.exam_id, exam?.exam_code || '', session.logged_in_at || '');

  if (matched) {
    db.prepare(`
      UPDATE exam_sessions
      SET status = 'selesai',
          submission_status = 'sudah_mengirim',
          submitted_claimed_at = COALESCE(submitted_claimed_at, ?),
          verified_at = COALESCE(verified_at, ?),
          ended_at = COALESCE(ended_at, ?)
      WHERE id = ?
    `).run(nowIso, nowIso, nowIso, session.id);

    const updated = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(session.id);
    broadcastAdmin('session_updated', { session_id: session.id, status: 'selesai' });
    return res.json({
      verified: true,
      mode: 'sheets_verified',
      message: 'Pengiriman jawaban Google Forms Anda telah terverifikasi oleh sistem!',
      session: enrichSession(updated),
    });
  }

  // DIRECT IN-APP COMPLETION MODE (Default — does NOT require Google Apps Script!)
  if (secCfg.verification_mode === 'direct_app') {
    if (confirmed_submitted === false) {
      return res.status(400).json({
        error: 'Pastikan Anda telah menekan tombol KIRIM / SUBMIT di dalam Google Forms terlebih dahulu.',
      });
    }
    if (confirm_nisn_last4 !== undefined && String(confirm_nisn_last4).trim() !== '') {
      const expectedLast4 = String(student?.nisn || '').slice(-4);
      if (String(confirm_nisn_last4).trim() !== expectedLast4) {
        return res.status(400).json({
          error: '4 digit terakhir NISN konfirmasi tidak cocok. Periksa kembali NISN Anda.',
        });
      }
    }

    db.prepare(`
      UPDATE exam_sessions
      SET status = 'selesai',
          submission_status = 'sudah_mengirim',
          submitted_claimed_at = ?,
          verified_at = ?,
          ended_at = ?,
          admin_notes = CASE WHEN admin_notes = '' THEN 'Diselesaikan langsung melalui Portal Ujian (Mode Tanpa Apps Script)' ELSE admin_notes END
      WHERE id = ?
    `).run(nowIso, nowIso, nowIso, session.id);

    const updated = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(session.id);
    logActivity(
      'student',
      session.student_id,
      'exam_finished_direct_app',
      { session_id: session.id, exam_code: exam?.exam_code },
      getClientIp(req)
    );
    broadcastAdmin('session_finished', {
      session_id: session.id,
      student_name: student?.full_name || '',
      nisn: student?.nisn || '',
      exam_code: exam?.exam_code || '',
      exam_title: exam?.title || '',
      mode: 'direct_app',
    });

    return res.json({
      verified: true,
      mode: 'direct_app',
      message: 'Ujian berhasil diselesaikan dan dikunci langsung melalui Portal Ujian Online!',
      session: enrichSession(updated),
    });
  }

  // OPTIONAL STRICT GOOGLE APPS SCRIPT MODE -> wait for webhook
  db.prepare(`
    UPDATE exam_sessions
    SET status = 'menunggu_verifikasi',
        submission_status = 'menunggu_verifikasi',
        submitted_claimed_at = ?
    WHERE id = ?
  `).run(nowIso, session.id);

  const updated = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(session.id);
  logActivity('student', session.student_id, 'submission_claimed_waiting_verification', { session_id: session.id }, getClientIp(req));
  broadcastAdmin('session_updated', {
    session_id: session.id,
    status: 'menunggu_verifikasi',
    submission_status: 'menunggu_verifikasi',
  });

  res.json({
    verified: false,
    mode: 'apps_script_required',
    message:
      'Konfirmasi diterima. Sistem sedang menunggu verifikasi otomatis dari Google Sheets (Google Apps Script). Jangan tutup halaman ini sebelum status berubah menjadi SELESAI, atau hubungi pengawas jika perlu pemeriksaan manual.',
    session: enrichSession(updated),
  });
});

// Return back to exam form if student accidentally clicked "Sudah Kirim" before submitting Google Form
router.post('/exam/resume-from-waiting', authenticateSession, (req, res) => {
  const session = req.examSession;
  if (session.status !== 'menunggu_verifikasi') {
    return res.status(400).json({ error: 'Sesi tidak dalam status menunggu verifikasi.' });
  }
  const remaining = session.ends_at ? new Date(session.ends_at).getTime() - Date.now() : 0;
  if (remaining <= 0) {
    const expired = enforceTimeoutIfExpired({ ...session, status: 'sedang_berlangsung' });
    return res.status(400).json({ error: 'Waktu ujian telah habis.', session: enrichSession(expired) });
  }

  db.prepare(`
    UPDATE exam_sessions
    SET status = 'sedang_berlangsung', submission_status = 'sedang_mengerjakan'
    WHERE id = ?
  `).run(session.id);

  const updated = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(session.id);
  broadcastAdmin('session_updated', { session_id: session.id, status: 'sedang_berlangsung' });
  res.json({ session: enrichSession(updated) });
});

// 8. Real-time SSE Stream for Student Session
router.get('/exam/events', authenticateSession, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ session_id: req.examSession.id })}\n\n`);
  registerSessionSSE(req.examSession.id, res);
});

router.post('/logout', (req, res) => {
  res.clearCookie('student_session_token');
  res.json({ ok: true });
});

export default router;
