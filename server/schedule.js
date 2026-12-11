import { db, logActivity } from './db.js';
import { broadcastAdmin } from './sse.js';

const SCHOOL_TZ_OFFSET = process.env.SCHOOL_TZ_OFFSET || '+07:00';

export function parseSchoolDateTimeMs(dateStr, timeStr, isEnd = false) {
  if (!dateStr || !timeStr) return NaN;
  const cleanTime = String(timeStr).trim();
  const hhmm = cleanTime.length === 5 ? `${cleanTime}:${isEnd ? '59' : '00'}` : cleanTime;
  const iso = `${String(dateStr).trim()}T${hhmm}${SCHOOL_TZ_OFFSET}`;
  return Date.parse(iso);
}

/**
 * Computes live schedule status for an exam using authoritative server time (WIB +07:00 default).
 */
export function evaluateExamSchedule(exam, nowMs = Date.now()) {
  const startMs = parseSchoolDateTimeMs(exam.exam_date, exam.start_time, false);
  const endMs = parseSchoolDateTimeMs(exam.exam_date, exam.end_time, true);
  const autoEnabled = Boolean(exam.auto_start_schedule);
  const examMode = autoEnabled ? 'scheduled' : exam.is_active ? 'active' : 'inactive';

  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return {
      exam_mode: examMode,
      auto_start_schedule: autoEnabled,
      schedule_status: exam.is_active ? 'live' : 'ended',
      starts_in_seconds: 0,
      ends_in_seconds: 0,
      start_iso: null,
      end_iso: null,
      can_start_now: Boolean(exam.is_active),
    };
  }

  let schedule_status = 'live';
  let starts_in_seconds = 0;
  let ends_in_seconds = 0;

  if (nowMs < startMs) {
    schedule_status = 'upcoming';
    starts_in_seconds = Math.max(0, Math.ceil((startMs - nowMs) / 1000));
    ends_in_seconds = Math.max(0, Math.floor((endMs - nowMs) / 1000));
  } else if (nowMs > endMs) {
    schedule_status = 'ended';
    starts_in_seconds = 0;
    ends_in_seconds = 0;
  } else {
    schedule_status = 'live';
    starts_in_seconds = 0;
    ends_in_seconds = Math.max(0, Math.floor((endMs - nowMs) / 1000));
  }

  const can_start_now = autoEnabled
    ? schedule_status === 'live'
    : Boolean(exam.is_active);

  return {
    exam_mode: examMode,
    auto_start_schedule: autoEnabled,
    schedule_status,
    starts_in_seconds,
    ends_in_seconds,
    start_iso: new Date(startMs).toISOString(),
    end_iso: new Date(endMs).toISOString(),
    can_start_now,
  };
}

/**
 * Automatically activates exams when their scheduled start_time arrives
 * and deactivates them after end_time when auto_start_schedule = 1.
 */
export function syncAutoScheduledExams() {
  const nowMs = Date.now();
  const scheduledExams = db
    .prepare('SELECT id, exam_code, title, exam_date, start_time, end_time, is_active, auto_start_schedule FROM exams WHERE auto_start_schedule = 1')
    .all();

  let changed = 0;
  for (const ex of scheduledExams) {
    const state = evaluateExamSchedule(ex, nowMs);
    if (state.schedule_status === 'live' && !ex.is_active) {
      db.prepare(`UPDATE exams SET is_active = 1, updated_at = datetime('now') WHERE id = ?`).run(ex.id);
      logActivity('system', 'scheduler', 'exam_auto_started', { exam_id: ex.id, exam_code: ex.exam_code });
      broadcastAdmin('exam_auto_started', { exam_id: ex.id, exam_code: ex.exam_code, title: ex.title });
      changed++;
    } else if (state.schedule_status === 'ended' && ex.is_active) {
      db.prepare(`UPDATE exams SET is_active = 0, updated_at = datetime('now') WHERE id = ?`).run(ex.id);
      logActivity('system', 'scheduler', 'exam_auto_ended', { exam_id: ex.id, exam_code: ex.exam_code });
      broadcastAdmin('exam_auto_ended', { exam_id: ex.id, exam_code: ex.exam_code, title: ex.title });
      changed++;
    }
  }
  return changed;
}
