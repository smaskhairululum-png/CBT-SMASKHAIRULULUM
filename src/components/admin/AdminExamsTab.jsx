import React, { useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Power,
  ExternalLink,
  Calendar,
  Clock,
  ShieldAlert,
  ShieldCheck,
  Link2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { apiRequest, formatDateID } from '../../lib/api';
import { Modal } from './AdminCrudTabs';

const DEFAULT_EXAM_SECURITY = {
  verification_mode: 'direct_app',
  violation_limit_action: 'lock_and_logout',
  enable_fullscreen_lock: true,
  enable_anti_split_screen: true,
  enable_anti_notification_bubble: true,
  enable_anti_screenshot: true,
  enable_anti_copy_paste: true,
  enable_anti_multi_tab: true,
  enable_anti_devtools: true,
  enable_watermark: true,
  enable_sound_alerts: true,
};

const SECURITY_TOGGLE_ITEMS = [
  { key: 'enable_fullscreen_lock', short: 'Kunci Fullscreen (Esc/F11)', label: 'Kunci Layar Penuh Ketat (Blokir Esc/F11, Back & Tutup Tab)' },
  { key: 'enable_anti_split_screen', short: 'Anti Split-Screen', label: 'Anti Split-Screen & Floating Window' },
  { key: 'enable_anti_notification_bubble', short: 'Anti Notifikasi & Bubble Chat', label: 'Anti Notifikasi, Bubble Chat & Layar Mengambang (PiP/Overlay)' },
  { key: 'enable_anti_screenshot', short: 'Anti Screenshot/Print', label: 'Anti Screenshot, Print & Save Page' },
  { key: 'enable_anti_copy_paste', short: 'Anti Copy-Paste', label: 'Anti Copy, Cut, Paste & Drag' },
  { key: 'enable_anti_multi_tab', short: 'Anti Multi-Tab', label: 'Anti Multi-Tab Browser' },
  { key: 'enable_anti_devtools', short: 'Anti DevTools', label: 'Anti Inspect / Developer Tools' },
  { key: 'enable_watermark', short: 'Watermark', label: 'Watermark Identitas Dinamis' },
  { key: 'enable_sound_alerts', short: 'Alarm Suara', label: 'Notifikasi Suara & Alarm Pelanggaran' },
];

const EXAM_MODE_OPTIONS = [
  {
    id: 'scheduled',
    label: 'Terjadwal',
    title: 'Terjadwal Otomatis',
    desc: 'Aktif otomatis tepat saat jam mulai jadwal (WIB) tiba dan nonaktif otomatis saat jam selesai.',
  },
  {
    id: 'active',
    label: 'Aktif',
    title: 'Aktif Sekarang',
    desc: 'Ujian langsung terbuka dan dapat dikerjakan siswa sekarang tanpa menunggu jam mulai.',
  },
  {
    id: 'inactive',
    label: 'Nonaktif',
    title: 'Nonaktif (Ditutup)',
    desc: 'Ujian ditutup sementara dan tidak muncul pada halaman siswa.',
  },
];

const VIOLATION_ACTION_LABELS = {
  lock_and_logout: 'Kunci Akun & Arahkan Login',
  reset_and_logout: 'Reset Soal & Arahkan Login',
  auto_lock: 'Kunci Layar Saja',
  warn_and_flag: 'Peringatan & Tandai Berisiko',
};

export default function AdminExamsTab({ exams, classes, teachers, subjects, onRefresh }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const today = new Date().toISOString().slice(0, 10);
  const emptyForm = {
    exam_code: '',
    title: '',
    subject_id: subjects[0]?.id ? String(subjects[0].id) : '',
    teacher_id: teachers[0]?.id ? String(teachers[0].id) : '',
    exam_date: today,
    start_time: '07:30',
    end_time: '12:00',
    duration_minutes: 90,
    google_form_url: '',
    exam_mode: 'scheduled',
    is_active: true,
    auto_start_schedule: true,
    max_violations: 3,
    auto_finish_on_timeout: true,
    require_fullscreen: true,
    security_config: { ...DEFAULT_EXAM_SECURITY },
    instructions: '',
    class_ids: classes.map((c) => c.id),
  };

  const [form, setForm] = useState(emptyForm);

  function openCreate() {
    setEditing(null);
    setForm({
      ...emptyForm,
      exam_code: `UJN-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      subject_id: subjects[0]?.id ? String(subjects[0].id) : '',
      teacher_id: teachers[0]?.id ? String(teachers[0].id) : '',
      security_config: { ...DEFAULT_EXAM_SECURITY },
      class_ids: classes[0]?.id ? [classes[0].id] : [],
    });
    setModalOpen(true);
  }

  function openEdit(ex) {
    setEditing(ex);
    setForm({
      exam_code: ex.exam_code,
      title: ex.title,
      subject_id: String(ex.subject_id),
      teacher_id: String(ex.teacher_id),
      exam_date: ex.exam_date,
      start_time: ex.start_time,
      end_time: ex.end_time,
      duration_minutes: ex.duration_minutes,
      google_form_url: ex.google_form_url,
      exam_mode: ex.exam_mode || (ex.auto_start_schedule ? 'scheduled' : ex.is_active ? 'active' : 'inactive'),
      is_active: Boolean(ex.is_active),
      auto_start_schedule: Boolean(ex.auto_start_schedule),
      max_violations: ex.max_violations,
      auto_finish_on_timeout: Boolean(ex.auto_finish_on_timeout),
      require_fullscreen: Boolean(ex.require_fullscreen),
      security_config: { ...DEFAULT_EXAM_SECURITY, ...(ex.security_config || {}) },
      instructions: ex.instructions || '',
      class_ids: (ex.classes || []).map((c) => c.id),
    });
    setModalOpen(true);
  }

  function updateSec(key, value) {
    setForm((prev) => ({
      ...prev,
      security_config: {
        ...(prev.security_config || DEFAULT_EXAM_SECURITY),
        [key]: value,
      },
    }));
  }

  function applySecurityPreset(mode) {
    if (mode === 'strict') {
      setForm((prev) => ({
        ...prev,
        require_fullscreen: true,
        security_config: {
          ...prev.security_config,
          enable_fullscreen_lock: true,
          enable_anti_split_screen: true,
          enable_anti_notification_bubble: true,
          enable_anti_screenshot: true,
          enable_anti_copy_paste: true,
          enable_anti_multi_tab: true,
          enable_anti_devtools: true,
          enable_watermark: true,
          enable_sound_alerts: true,
          violation_limit_action: 'lock_and_logout',
        },
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        require_fullscreen: true,
        security_config: {
          ...prev.security_config,
          enable_fullscreen_lock: true,
          enable_anti_split_screen: true,
          enable_anti_notification_bubble: true,
          enable_anti_screenshot: false,
          enable_anti_copy_paste: false,
          enable_anti_multi_tab: true,
          enable_anti_devtools: false,
          enable_watermark: false,
          enable_sound_alerts: true,
          violation_limit_action: 'warn_and_flag',
        },
      }));
    }
  }

  function toggleClass(cid) {
    setForm((prev) => {
      const exists = prev.class_ids.includes(cid);
      return {
        ...prev,
        class_ids: exists ? prev.class_ids.filter((id) => id !== cid) : [...prev.class_ids, cid],
      };
    });
  }

  async function handleSave(e) {
    e.preventDefault();
    setFeedback(null);
    if (!form.class_ids.length) {
      setFeedback({ type: 'err', text: 'Pilih minimal satu kelas peserta ujian.' });
      return;
    }
    try {
      const payload = {
        ...form,
        exam_mode: form.exam_mode || 'scheduled',
        auto_start_schedule: form.exam_mode === 'scheduled',
        is_active: form.exam_mode === 'active',
        subject_id: Number(form.subject_id),
        teacher_id: Number(form.teacher_id),
        duration_minutes: Number(form.duration_minutes),
        max_violations: Number(form.max_violations),
      };
      if (editing) {
        await apiRequest(`/api/admin/exams/${editing.id}`, { method: 'PUT', tokenType: 'admin', body: payload });
        setFeedback({ type: 'ok', text: 'Jadwal ujian berhasil diperbarui.' });
      } else {
        await apiRequest('/api/admin/exams', { method: 'POST', tokenType: 'admin', body: payload });
        setFeedback({ type: 'ok', text: 'Ujian baru berhasil dibuat dan URL embed Google Forms divalidasi.' });
      }
      setModalOpen(false);
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleChangeMode(ex, mode) {
    setFeedback(null);
    try {
      const res = await apiRequest(`/api/admin/exams/${ex.id}/mode`, {
        method: 'PATCH',
        tokenType: 'admin',
        body: { mode },
      });
      setFeedback({ type: 'ok', text: res.message || 'Status ujian berhasil diubah.' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleToggle(ex) {
    try {
      await apiRequest(`/api/admin/exams/${ex.id}/toggle`, { method: 'PATCH', tokenType: 'admin' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleDelete(ex) {
    if (!window.confirm(`Hapus ujian "${ex.title}" beserta seluruh riwayat sesinya?`)) return;
    try {
      await apiRequest(`/api/admin/exams/${ex.id}`, { method: 'DELETE', tokenType: 'admin' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white">Manajemen Ujian &amp; Integrasi Google Forms</h2>
          <p className="text-xs text-slate-400">
            Atur jadwal, kelas peserta, durasi, batas pelanggaran, dan URL embed Google Forms.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Ujian Baru</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
          }`}
        >
          {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {exams.map((ex) => (
          <div key={ex.id} className="glass-card rounded-2xl p-5 space-y-4 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono-timer text-[11px] font-bold border border-cyan-500/30">
                      {ex.exam_code}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                        ex.is_active
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-slate-700/40 text-slate-400 border-slate-600/40'
                      }`}
                    >
                      {ex.is_active ? 'Aktif' : 'Tidak Aktif'}
                    </span>
                    {ex.auto_start_schedule && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          ex.schedule_status === 'upcoming'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                            : ex.schedule_status === 'live'
                            ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                            : 'bg-slate-700/40 text-slate-400 border-slate-600/40'
                        }`}
                      >
                        {ex.schedule_status === 'upcoming'
                          ? 'Auto-Mulai: Menunggu Jadwal'
                          : ex.schedule_status === 'live'
                          ? 'Auto-Mulai: Sedang Berlangsung'
                          : 'Auto-Mulai: Jadwal Berakhir'}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-extrabold text-white">{ex.title}</h3>
                  <p className="text-xs text-slate-400">
                    {ex.subject_name} &bull; Guru: <strong className="text-slate-200">{ex.teacher_name}</strong>
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(ex)}
                    title="Edit ujian"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(ex)}
                    title="Hapus ujian"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* 1-Click Mode Switcher: Terjadwal | Aktif | Nonaktif */}
              <div className="p-2 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-400 pl-1">Mode Mulai Ujian:</span>
                <div className="inline-flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
                  {EXAM_MODE_OPTIONS.map((opt) => {
                    const currentMode =
                      ex.exam_mode || (ex.auto_start_schedule ? 'scheduled' : ex.is_active ? 'active' : 'inactive');
                    const selected = currentMode === opt.id;
                    const activeCls =
                      opt.id === 'scheduled'
                        ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60'
                        : opt.id === 'active'
                        ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60'
                        : 'bg-rose-500/25 text-rose-200 border-rose-400/60';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => !selected && handleChangeMode(ex, opt.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold border transition cursor-pointer ${
                          selected ? activeCls : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                  <span className="text-slate-500 flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-cyan-400" /> Tanggal
                  </span>
                  <span className="text-slate-200 font-semibold block mt-0.5 truncate">
                    {formatDateID(ex.exam_date)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                  <span className="text-slate-500 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-cyan-400" /> Waktu / Durasi
                  </span>
                  <span className="text-slate-200 font-mono-timer font-semibold block mt-0.5">
                    {ex.start_time}–{ex.end_time} ({ex.duration_minutes}m)
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                  <span className="text-slate-500 flex items-center gap-1">
                    <ShieldAlert className="w-3 h-3 text-amber-400" /> Batas Pelanggaran
                  </span>
                  <span className="text-amber-300 font-semibold block mt-0.5">
                    Maks. {ex.max_violations}x {ex.require_fullscreen ? '(FS)' : ''}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 mr-1">Kelas Peserta:</span>
                {(ex.classes || []).map((c) => (
                  <span
                    key={c.id}
                    className="px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-blue-300 text-[11px] font-semibold"
                  >
                    {c.name}
                  </span>
                ))}
              </div>

              {/* Active Per-Exam Security Badges */}
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span className="font-bold text-emerald-300 inline-flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" /> Keamanan Aktif Ujian Ini
                  </span>
                  <span className="text-amber-300 font-semibold">
                    {VIOLATION_ACTION_LABELS[ex.security_config?.violation_limit_action || 'lock_and_logout']}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {ex.require_fullscreen && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-[10px] font-medium">
                      Wajib Fullscreen
                    </span>
                  )}
                  {SECURITY_TOGGLE_ITEMS.filter((item) => ex.security_config?.[item.key] !== false).map((item) => (
                    <span
                      key={item.key}
                      className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200 text-[10px] font-medium"
                    >
                      {item.short}
                    </span>
                  ))}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0 text-slate-400">
                  <Link2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span className="truncate font-mono-timer">{ex.embed_url}</span>
                </div>
                <a
                  href={ex.embed_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-400 hover:text-cyan-300 shrink-0 inline-flex items-center gap-1 font-semibold"
                >
                  <span>Pratinjau</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                Sedang ujian: <strong className="text-cyan-300">{ex.session_stats?.ongoing || 0}</strong> &bull; Selesai:{' '}
                <strong className="text-emerald-300">{ex.session_stats?.finished || 0}</strong> &bull; Berisiko:{' '}
                <strong className="text-rose-300">{ex.session_stats?.flagged || 0}</strong>
              </span>
            </div>
          </div>
        ))}
      </div>

      {modalOpen && (
        <Modal
          title={editing ? 'Edit Jadwal Ujian' : 'Buat Ujian Google Forms Baru'}
          onClose={() => setModalOpen(false)}
          maxWidth="max-w-2xl"
        >
          <form onSubmit={handleSave} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Kode Ujian *</label>
                <input
                  type="text"
                  required
                  value={form.exam_code}
                  onChange={(e) => setForm({ ...form, exam_code: e.target.value })}
                  placeholder="PAS-MTK-2026"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm font-mono-timer uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-300 mb-1">Nama Ujian *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Penilaian Akhir Semester — Matematika"
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Mata Pelajaran *</label>
                <select
                  required
                  value={form.subject_id}
                  onChange={(e) => setForm({ ...form, subject_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                >
                  <option value="">Pilih Mata Pelajaran</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Guru Pengampu *</label>
                <select
                  required
                  value={form.teacher_id}
                  onChange={(e) => setForm({ ...form, teacher_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                >
                  <option value="">Pilih Guru</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Tanggal *</label>
                <input
                  type="date"
                  required
                  value={form.exam_date}
                  onChange={(e) => setForm({ ...form, exam_date: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Waktu Mulai *</label>
                <input
                  type="time"
                  required
                  value={form.start_time}
                  onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Waktu Selesai *</label>
                <input
                  type="time"
                  required
                  value={form.end_time}
                  onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Durasi (Menit) *</label>
                <input
                  type="number"
                  min={5}
                  max={360}
                  required
                  value={form.duration_minutes}
                  onChange={(e) => setForm({ ...form, duration_minutes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                URL Google Forms (otomatis dikonversi ke ?embedded=true) *
              </label>
              <input
                type="text"
                required
                value={form.google_form_url}
                onChange={(e) => setForm({ ...form, google_form_url: e.target.value })}
                placeholder="https://docs.google.com/forms/d/e/FORM_ID/viewform?embedded=true"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs sm:text-sm font-mono-timer"
              />
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                Tips: Tempel URL lengkap <code>docs.google.com/forms/d/e/.../viewform</code> (bukan tautan pendek{' '}
                <code>forms.gle</code>) atau langsung tempel kode sematan <code>&lt;iframe src=&quot;...&quot;&gt;</code>{' '}
                dari Google Forms. Agar Google Forms selalu tampil lancar di semua HP/Laptop siswa, disarankan menonaktifkan
                opsi <em>Batasi ke 1 tanggapan</em> atau <em>Upload File</em> di setelan Google Forms (identitas &amp; 1x
                pengerjaan sudah dikunci otomatis oleh Portal Ujian ini).
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Pilih Kelas Peserta *</label>
              <div className="flex flex-wrap gap-2 p-3 rounded-xl bg-slate-900 border border-slate-800">
                {classes.map((c) => {
                  const checked = form.class_ids.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleClass(c.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                        checked
                          ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                          : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3-Mode Exam Start Selector: Terjadwal | Aktif | Nonaktif */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-200">
                Pengaturan Status &amp; Cara Memulai Ujian *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {EXAM_MODE_OPTIONS.map((opt) => {
                  const selected = (form.exam_mode || 'scheduled') === opt.id;
                  const ringCls =
                    opt.id === 'scheduled'
                      ? 'bg-cyan-500/15 border-cyan-400 text-cyan-100'
                      : opt.id === 'active'
                      ? 'bg-emerald-500/15 border-emerald-400 text-emerald-100'
                      : 'bg-rose-500/15 border-rose-400 text-rose-100';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          exam_mode: opt.id,
                          auto_start_schedule: opt.id === 'scheduled',
                          is_active: opt.id === 'active',
                        }))
                      }
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        selected
                          ? ringCls
                          : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                      }`}
                    >
                      <p className="text-xs font-extrabold">{opt.title}</p>
                      <p className="text-[11px] opacity-85 mt-1 leading-snug">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Per-Exam Granular Security Settings Panel */}
            <div className="p-4 rounded-2xl bg-slate-900/80 border border-emerald-500/30 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Pengaturan Keamanan Khusus Ujian Ini</span>
                </h4>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => applySecurityPreset('strict')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 text-[10px] font-bold cursor-pointer"
                  >
                    Aktifkan Semua (Ketat)
                  </button>
                  <button
                    type="button"
                    onClick={() => applySecurityPreset('standard')}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-[10px] font-semibold cursor-pointer"
                  >
                    Mode Standar
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.require_fullscreen}
                    onChange={(e) => setForm({ ...form, require_fullscreen: e.target.checked })}
                    className="accent-emerald-500 w-3.5 h-3.5"
                  />
                  <span>Wajib Layar Penuh (Fullscreen)</span>
                </label>

                {SECURITY_TOGGLE_ITEMS.map((item) => {
                  const checked = Boolean(form.security_config?.[item.key]);
                  return (
                    <label
                      key={item.key}
                      className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition ${
                        checked
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-white'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => updateSec(item.key, e.target.checked)}
                        className="accent-emerald-500 w-3.5 h-3.5 shrink-0"
                      />
                      <span className="leading-snug">{item.label}</span>
                    </label>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Batas Pelanggaran</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={form.max_violations}
                    onChange={(e) => setForm({ ...form, max_violations: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Tindakan Pelanggaran Maksimal
                  </label>
                  <select
                    value={form.security_config?.violation_limit_action || 'lock_and_logout'}
                    onChange={(e) => updateSec('violation_limit_action', e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  >
                    <option value="lock_and_logout">Kunci Akun &amp; Arahkan Login (Wajib Reset Admin)</option>
                    <option value="reset_and_logout">Reset Soal &amp; Arahkan Login</option>
                    <option value="auto_lock">Kunci Layar Ujian Saja</option>
                    <option value="warn_and_flag">Peringatan + Tandai Berisiko</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Mode Penyelesaian</label>
                  <select
                    value={form.security_config?.verification_mode || 'direct_app'}
                    onChange={(e) => updateSec('verification_mode', e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  >
                    <option value="direct_app">Langsung di Aplikasi (Tanpa Apps Script)</option>
                    <option value="apps_script_required">Wajib Verifikasi Sheets (Apps Script)</option>
                  </select>
                </div>
              </div>

            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Petunjuk Khusus (Opsional)</label>
              <textarea
                rows={2}
                value={form.instructions}
                onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                placeholder="Instruksi tambahan yang tampil sebelum siswa menekan MULAI UJIAN..."
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs sm:text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer">
                Simpan Ujian
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
