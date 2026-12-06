import { Router } from 'express';
import { db, getSetting, logActivity } from '../db.js';
import { getClientIp, normalizeNisn, timingSafeSecretCompare } from '../security.js';
import { broadcastAdmin, notifySession } from '../sse.js';

const router = Router();

/**
 * Shared processor for Google Forms -> Google Sheets -> Google Apps Script verification payload.
 */
export function processGoogleFormVerification(payload, sourceIp = '', sourceLabel = 'webhook') {
  const nisn = normalizeNisn(payload.nisn || payload.kode_peserta || '');
  const examCode = String(payload.exam_code || payload.kode_ujian || '').trim().toUpperCase();
  const examIdInput = payload.exam_id ? Number(payload.exam_id) : null;
  const respondentEmail = String(payload.respondent_email || payload.email || '').trim();
  const formResponseId = String(payload.form_response_id || payload.response_id || '').trim();
  const submittedAt = payload.submitted_at || new Date().toISOString();

  // Deduplicate if same form_response_id already processed
  if (formResponseId) {
    const dup = db.prepare('SELECT id FROM submission_verifications WHERE form_response_id = ?').get(formResponseId);
    if (dup) {
      return {
        ok: true,
        duplicate: true,
        match_status: 'duplicate',
        message: 'Respons dengan ID ini sudah pernah diverifikasi sebelumnya.',
      };
    }
  }

  // Locate student by NISN
  const student = nisn
    ? db.prepare('SELECT id, nisn, full_name, class_id FROM students WHERE nisn = ?').get(nisn)
    : null;

  // Locate exam by ID, exam_code, or student's active/waiting session
  let exam = null;
  if (examIdInput) {
    exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(examIdInput);
  }
  if (!exam && examCode) {
    exam = db.prepare('SELECT * FROM exams WHERE UPPER(exam_code) = ?').get(examCode);
  }

  let session = null;
  if (student && exam) {
    session = db.prepare(`
      SELECT * FROM exam_sessions WHERE student_id = ? AND exam_id = ?
    `).get(student.id, exam.id);
  } else if (student && !exam) {
    // Fallback: match the student's most recent active/waiting exam session
    session = db.prepare(`
      SELECT * FROM exam_sessions
      WHERE student_id = ? AND status IN ('sedang_berlangsung', 'menunggu_verifikasi', 'menunggu_konfirmasi', 'waktu_habis')
      ORDER BY logged_in_at DESC LIMIT 1
    `).get(student.id);
    if (session) {
      exam = db.prepare('SELECT * FROM exams WHERE id = ?').get(session.exam_id);
    }
  }

  const nowIso = new Date().toISOString();
  let matchStatus = 'unmatched';
  let notes = '';

  if (session) {
    // Determine if on-time or late (allow 120s grace period for Google Apps Script trigger latency)
    const graceMs = 120 * 1000;
    const submittedMs = new Date(submittedAt).getTime();
    const endsMs = session.ends_at ? new Date(session.ends_at).getTime() : Infinity;
    const isLate = !Number.isNaN(submittedMs) && submittedMs > endsMs + graceMs;

    matchStatus = isLate ? 'late' : 'matched';
    const nextSubmissionStatus = isLate ? 'terlambat' : 'sudah_mengirim';
    notes = isLate
      ? 'Respons diterima setelah batas waktu ujian berakhir (+masa tenggang 2 menit).'
      : 'Respons Google Forms berhasil dicocokkan dan diverifikasi.';

    db.prepare(`
      UPDATE exam_sessions
      SET status = 'selesai',
          submission_status = ?,
          verified_at = ?,
          ended_at = COALESCE(ended_at, ?)
      WHERE id = ?
    `).run(nextSubmissionStatus, nowIso, nowIso, session.id);

    // Notify student immediately via SSE
    notifySession(session.id, 'session_verified', {
      session_id: session.id,
      status: 'selesai',
      submission_status: nextSubmissionStatus,
      verified_at: nowIso,
      message: isLate
        ? 'Pengiriman jawaban Google Forms Anda telah diverifikasi (Tercatat Terlambat).'
        : 'Pengiriman jawaban Google Forms Anda telah berhasil diverifikasi!',
    });

    broadcastAdmin('submission_verified', {
      session_id: session.id,
      student_id: student.id,
      student_name: student.full_name,
      nisn: student.nisn,
      exam_id: exam?.id,
      exam_code: exam?.exam_code,
      exam_title: exam?.title,
      submission_status: nextSubmissionStatus,
      verified_at: nowIso,
    });
  } else if (student && exam) {
    matchStatus = 'unmatched';
    notes = 'Siswa dan ujian ditemukan, namun tidak ada sesi ujian aktif di portal (perlu pemeriksaan admin).';
  } else {
    matchStatus = 'unmatched';
    notes = !student
      ? `NISN "${nisn || '(kosong)'}" tidak ditemukan di database siswa.`
      : `Kode ujian "${examCode || '(kosong)'}" tidak cocok dengan ujian/sesi aktif siswa.`;
  }

  const info = db.prepare(`
    INSERT INTO submission_verifications (
      exam_id, student_id, session_id, nisn_received, exam_code_received,
      respondent_email, form_response_id, submitted_at, received_at, raw_payload, match_status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    exam?.id || null,
    student?.id || null,
    session?.id || null,
    nisn,
    examCode,
    respondentEmail,
    formResponseId,
    submittedAt,
    nowIso,
    JSON.stringify(payload || {}),
    matchStatus,
    notes
  );

  logActivity(
    sourceLabel,
    nisn || 'unknown',
    'google_forms_verification',
    { verification_id: Number(info.lastInsertRowid), match_status: matchStatus, exam_code: examCode },
    sourceIp
  );

  if (matchStatus === 'unmatched') {
    broadcastAdmin('verification_unmatched', {
      verification_id: Number(info.lastInsertRowid),
      nisn,
      exam_code: examCode,
      notes,
    });
  }

  return {
    ok: true,
    verification_id: Number(info.lastInsertRowid),
    match_status: matchStatus,
    session_id: session?.id || null,
    student_name: student?.full_name || null,
    exam_title: exam?.title || null,
    notes,
  };
}

// Secure endpoint for Google Apps Script trigger
router.post('/google-forms', (req, res) => {
  const configuredSecret = getSetting('webhook_secret', '');
  const headerSecret =
    req.headers['x-webhook-secret'] ||
    (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '');

  if (!configuredSecret || !timingSafeSecretCompare(headerSecret, configuredSecret)) {
    logActivity('webhook', 'unauthorized', 'webhook_auth_failed', {}, getClientIp(req));
    return res.status(401).json({ error: 'Webhook secret tidak valid.' });
  }

  const result = processGoogleFormVerification(req.body || {}, getClientIp(req), 'webhook');
  res.status(result.match_status === 'unmatched' ? 202 : 200).json(result);
});

// Demo form submission bridge (ONLY for the built-in /demo-form simulator so reviewers can test
// the full Google Forms -> Sheets -> Apps Script -> Portal verification loop locally!)
router.post('/demo-form-submit', (req, res) => {
  const { nisn, exam_code, answers } = req.body || {};
  if (!nisn || !exam_code) {
    return res.status(400).json({ error: 'NISN dan Kode Ujian wajib diisi di dalam formulir.' });
  }
  const result = processGoogleFormVerification(
    {
      nisn,
      exam_code,
      form_response_id: `DEMO-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      submitted_at: new Date().toISOString(),
      source: 'demo_google_form_simulator',
      answers,
    },
    getClientIp(req),
    'webhook'
  );
  res.json(result);
});

export default router;
