import React, { useEffect, useState, useRef } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Calendar,
  Clock,
  BookOpen,
  UserCheck,
  Maximize2,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  Play,
  FileCheck2,
  Info,
} from 'lucide-react';
import {
  apiRequest,
  collectDeviceInfo,
  EXAM_STATUS_META,
  formatDateID,
  formatTimer,
  getDeviceFingerprint,
} from '../lib/api';
import {
  enterFullscreen,
  isFullscreenSupported,
  isIOSDevice,
  isStandalonePWA,
  needsMobileStrictFallback,
} from '../lib/fullscreen';
import { playAlertSound, unlockMobileAudio } from '../lib/examSecurity';

export default function StudentConfirm({ config, student, exams, rules, onStartSuccess, onLogout }) {
  const [examList, setExamList] = useState(exams || []);
  const [selectedExamId, setSelectedExamId] = useState(() => {
    const firstOpen = (exams || []).find((e) => !['selesai', 'waktu_habis', 'dibatalkan_admin'].includes(e.session_status));
    return firstOpen?.id || exams?.[0]?.id || null;
  });
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [autoOpenBanner, setAutoOpenBanner] = useState('');
  const [tickNow, setTickNow] = useState(() => Date.now());
  const autoStartedExamRef = useRef(new Set());

  useEffect(() => {
    setExamList(exams || []);
  }, [exams]);

  const selectedExam = examList.find((e) => e.id === selectedExamId) || null;
  const fsSupported = isFullscreenSupported();
  const isIOS = isIOSDevice();
  const iosFallback = needsMobileStrictFallback();
  const standalone = isStandalonePWA();

  // Compute real-time countdown for upcoming auto-scheduled exams
  const getCountdownSeconds = (ex) => {
    if (!ex || !ex.auto_start_schedule || ex.schedule_status !== 'upcoming' || !ex.start_iso) return 0;
    return Math.max(0, Math.ceil((new Date(ex.start_iso).getTime() - tickNow) / 1000));
  };

  const selectedCountdown = getCountdownSeconds(selectedExam);
  const isWaitingSchedule = Boolean(
    selectedExam?.auto_start_schedule && selectedExam?.schedule_status === 'upcoming' && selectedCountdown > 0
  );

  // Live 1s ticker when any exam is waiting for scheduled auto-start
  useEffect(() => {
    const hasUpcoming = examList.some((e) => e.auto_start_schedule && e.schedule_status === 'upcoming');
    if (!hasUpcoming) return;
    const t = setInterval(() => {
      const now = Date.now();
      setTickNow(now);

      // Check if any upcoming exam just reached its scheduled start_iso
      const newlyReady = examList.find(
        (e) =>
          e.auto_start_schedule &&
          e.schedule_status === 'upcoming' &&
          e.start_iso &&
          new Date(e.start_iso).getTime() <= now &&
          !autoStartedExamRef.current.has(e.id)
      );
      if (newlyReady && student?.id) {
        autoStartedExamRef.current.add(newlyReady.id);
        apiRequest(`/api/student/exams?student_id=${student.id}&nisn=${encodeURIComponent(student.nisn)}`)
          .then((res) => {
            if (Array.isArray(res.exams)) setExamList(res.exams);
            playAlertSound('notice');
            setAutoOpenBanner(
              `Jadwal ujian "${newlyReady.title}" telah dimulai otomatis! Silakan klik MULAI UJIAN sekarang.`
            );
          })
          .catch(() => {});
      }
    }, 1000);
    return () => clearInterval(t);
  }, [examList, student?.id, student?.nisn]);

  // If student already accepted rules and selected exam just became LIVE without requiring desktop fullscreen tap
  // (e.g. require_fullscreen = false OR iPhone Strict Mode), automatically launch the exam!
  useEffect(() => {
    if (
      selectedExam &&
      selectedExam.auto_start_schedule &&
      selectedExam.schedule_status === 'live' &&
      autoStartedExamRef.current.has(selectedExam.id) &&
      rulesAccepted &&
      !loading &&
      (!selectedExam.require_fullscreen || iosFallback)
    ) {
      handleStartExam();
    }
  }, [selectedExam?.schedule_status, selectedExam?.id, rulesAccepted]);

  const initials = (student?.full_name || 'S')
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  async function handleStartExam() {
    setError('');
    if (!selectedExam) {
      setError('Pilih mata pelajaran ujian terlebih dahulu.');
      return;
    }
    if (!rulesAccepted) {
      setError('Anda wajib menyetujui tata tertib dan pernyataan kesediaan mengikuti ujian.');
      return;
    }

    // Unlock Web Audio API inside user tap gesture so alarm sounds work on iPhone Safari & Android Chrome
    unlockMobileAudio();

    // Strict Exam Mode:
    // - Android / Desktop / iPad Fullscreen: enter native Fullscreen + Keyboard Lock directly in tap gesture
    // - iPhone (iOS WebKit disables document.requestFullscreen): activate iOS Immersive Strict Mode cleanly!
    let fsActive = false;
    let mobileStrictMode = false;

    if (selectedExam.require_fullscreen) {
      if (iosFallback) {
        mobileStrictMode = true;
        try {
          window.scrollTo(0, 1);
        } catch {}
      } else if (!fsSupported) {
        setError(
          'Browser pada perangkat Anda tidak mendukung Fullscreen API. Untuk memulai ujian dalam Strict Exam Mode, gunakan Google Chrome, Microsoft Edge, atau Safari iOS terbaru.'
        );
        return;
      } else {
        fsActive = await enterFullscreen(document.documentElement);
        if (!fsActive) {
          setError(
            'Izin Mode Layar Penuh (Fullscreen) ditolak atau gagal diaktifkan. Ujian tidak dapat dimulai sebelum Fullscreen aktif. Klik MULAI UJIAN kembali dan izinkan layar penuh.'
          );
          return;
        }
      }
    }

    setLoading(true);
    try {
      const res = await apiRequest('/api/student/exam/start', {
        method: 'POST',
        body: {
          student_id: student.id,
          nisn: student.nisn,
          exam_id: selectedExam.id,
          rules_accepted: true,
          fullscreen_active: fsActive,
          mobile_strict_mode: mobileStrictMode,
          device_fingerprint: getDeviceFingerprint(),
          device_info: collectDeviceInfo(),
        },
      });
      onStartSuccess(res);
    } catch (err) {
      setError(err.message || 'Gagal memulai sesi ujian.');
    } finally {
      setLoading(false);
    }
  }

  const displayRules = Array.isArray(rules) && rules.length > 0 ? rules : config?.exam_rules || [];

  return (
    <div className="min-h-screen bg-cyber-grid px-4 py-6 sm:py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <header className="glass-panel rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src={config?.app_logo || '/logo-sma-ku.svg'}
              alt="Logo"
              className="w-10 h-10 object-contain rounded-xl"
            />
            <div>
              <p className="text-[11px] uppercase tracking-[0.18em] text-cyan-400 font-semibold">
                {config?.app_name || 'PORTAL UJIAN ONLINE'}
              </p>
              <h1 className="text-base font-bold text-white">{config?.school_name || 'SMA KHAIRUL ULUM'}</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar Akun</span>
          </button>
        </header>

        {/* iPhone / Browser Fullscreen Compatibility Notice */}
        {iosFallback ? (
          <div className="p-4 rounded-2xl bg-cyan-500/15 border border-cyan-500/40 text-cyan-100 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm space-y-1">
              <p className="font-bold text-cyan-300">Mode Ketat iPhone (iOS) Aktif &amp; Kompatibel</p>
              <p className="text-slate-200 leading-relaxed">
                Anda menggunakan perangkat <strong>iPhone/iOS</strong>. Seluruh keamanan ujian (deteksi pindah tab/aplikasi,
                Home/App Switcher, anti multi-tab, watermark identitas, alarm suara, dan penguncian akun) berjalan penuh.
                {!standalone && (
                  <>
                    {' '}
                    <strong>Tips:</strong> Untuk tampilan layar penuh tanpa bilah Safari, ketuk ikon{' '}
                    <em>Bagikan (Share) &rarr; Tambah ke Layar Utama (Add to Home Screen)</em>.
                  </>
                )}
              </p>
            </div>
          </div>
        ) : (
          !fsSupported && (
            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-200 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm space-y-1">
                <p className="font-bold text-amber-300">Pemberitahuan Kompatibilitas Fullscreen Browser</p>
                <p>
                  Browser Anda saat ini tidak mendukung Fullscreen API. Silakan gunakan Google Chrome, Microsoft Edge,
                  atau Safari iOS versi terbaru.
                </p>
              </div>
            </div>
          )
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Identity Card + Exam Picker */}
          <div className="lg:col-span-5 space-y-5">
            {/* Student Identity Confirmation Card */}
            <section className="glass-panel rounded-2xl p-5 sm:p-6">
              <div className="flex items-center gap-2 text-xs font-semibold text-cyan-400 uppercase tracking-wider mb-4">
                <UserCheck className="w-4 h-4" />
                <span>Konfirmasi Identitas Peserta</span>
              </div>

              <div className="flex items-center gap-4">
                {student?.photo_url ? (
                  <img
                    src={student.photo_url}
                    alt={student.full_name}
                    className="w-16 h-16 rounded-2xl object-cover border-2 border-cyan-400/50 shadow-lg"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center text-white text-xl font-extrabold shadow-lg shadow-cyan-500/20 shrink-0">
                    {initials}
                  </div>
                )}

                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-white truncate">{student?.full_name}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    NISN: <span className="font-mono-timer text-cyan-300 font-semibold">{student?.nisn}</span>
                  </p>
                  <span className="inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                    Kelas {student?.class_name}
                  </span>
                </div>
              </div>
            </section>

            {/* Available Exams List */}
            <section className="glass-panel rounded-2xl p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-cyan-400" />
                  <span>Daftar Ujian ({examList.length})</span>
                </h3>
              </div>

              {examList.length === 0 ? (
                <div className="p-5 rounded-xl bg-slate-900/70 border border-slate-800 text-center text-xs text-slate-400">
                  Belum ada jadwal ujian aktif untuk kelas <strong>{student?.class_name}</strong> saat ini.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {examList.map((ex) => {
                    const active = ex.id === selectedExamId;
                    const st = ex.session_status ? EXAM_STATUS_META[ex.session_status] : null;
                    const cd = getCountdownSeconds(ex);
                    return (
                      <button
                        key={ex.id}
                        type="button"
                        onClick={() => {
                          setSelectedExamId(ex.id);
                          setError('');
                        }}
                        className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer ${
                          active
                            ? 'bg-cyan-500/15 border-cyan-400/60 shadow-lg shadow-cyan-950/30'
                            : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold text-white leading-snug">{ex.title}</p>
                          {st ? (
                            <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.cls}`}>
                              {st.label}
                            </span>
                          ) : cd > 0 ? (
                            <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-500/20 text-amber-300 border-amber-500/40 font-mono-timer">
                              Mulai {formatTimer(cd)}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                          {ex.subject_name} &bull; {ex.teacher_name}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px] text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-cyan-400" />
                            {ex.duration_minutes} menit
                          </span>
                          <span className="font-mono-timer text-cyan-300">{ex.exam_code}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Selected Exam Info + Rules + MULAI UJIAN */}
          <div className="lg:col-span-7 space-y-5">
            {selectedExam ? (
              <section className="glass-panel rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="border-b border-slate-800 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-mono-timer text-xs font-bold">
                      KODE: {selectedExam.exam_code}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                      <Maximize2 className="w-3.5 h-3.5 text-cyan-400" />
                      {selectedExam.require_fullscreen ? 'Wajib Mode Layar Penuh' : 'Mode Fleksibel'}
                    </span>
                  </div>
                  <h2 className="text-xl font-extrabold text-white">{selectedExam.title}</h2>
                  <p className="text-sm text-slate-400 mt-1">
                    {selectedExam.subject_name} &mdash; Pengampu: <strong className="text-slate-200">{selectedExam.teacher_name}</strong>
                  </p>
                </div>

                {/* Exam Schedule Details */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                    <p className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-cyan-400" /> Tanggal
                    </p>
                    <p className="text-xs font-semibold text-white mt-1">{formatDateID(selectedExam.exam_date)}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                    <p className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Clock className="w-3 h-3 text-cyan-400" /> Jam Ujian
                    </p>
                    <p className="text-xs font-semibold text-white mt-1 font-mono-timer">
                      {selectedExam.start_time} – {selectedExam.end_time}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                    <p className="text-[11px] text-slate-400">Durasi</p>
                    <p className="text-xs font-semibold text-white mt-1">{selectedExam.duration_minutes} Menit</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800">
                    <p className="text-[11px] text-slate-400">Batas Pelanggaran</p>
                    <p className="text-xs font-semibold text-amber-300 mt-1">Maks. {selectedExam.max_violations}x</p>
                  </div>
                </div>

                {selectedExam.instructions && (
                  <div className="p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs text-blue-200 flex items-start gap-2.5">
                    <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                    <p>{selectedExam.instructions}</p>
                  </div>
                )}

                {/* Built-in Active Security Badges (Dynamic per Exam!) */}
                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                  <p className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Keamanan Aktif pada Ujian Ini</span>
                  </p>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {[
                      selectedExam.require_fullscreen &&
                        (selectedExam.security_config?.enable_fullscreen_lock !== false
                          ? 'Kunci Layar Penuh (Blokir Esc/F11 & Back)'
                          : 'Wajib Layar Penuh'),
                      selectedExam.security_config?.enable_anti_split_screen !== false && 'Anti Split-Screen',
                      selectedExam.security_config?.enable_anti_notification_bubble !== false &&
                        'Anti Notifikasi, Bubble Chat & Layar Mengambang',
                      'Anti Pindah Tab & Aplikasi',
                      selectedExam.security_config?.enable_anti_multi_tab !== false && 'Anti Multi-Tab',
                      selectedExam.security_config?.enable_anti_screenshot !== false && 'Anti Screenshot & Print',
                      selectedExam.security_config?.enable_anti_copy_paste !== false && 'Anti Copy-Paste',
                      selectedExam.security_config?.enable_anti_devtools !== false && 'Anti DevTools',
                      selectedExam.security_config?.enable_watermark !== false && 'Watermark Identitas',
                      selectedExam.security_config?.enable_sound_alerts !== false && 'Alarm & Notifikasi Real-time',
                    ]
                      .filter(Boolean)
                      .map((badge) => (
                        <span
                          key={badge}
                          className="px-2 py-0.5 rounded-full bg-slate-900/80 border border-emerald-500/30 text-slate-200 font-medium"
                        >
                          &#10003; {badge}
                        </span>
                      ))}
                  </div>
                  {selectedExam.security_config?.enable_anti_notification_bubble !== false && (
                    <p className="text-[11px] text-amber-200 bg-amber-500/15 border border-amber-500/35 rounded-lg p-2.5 leading-relaxed">
                      <strong>Perhatian Sebelum Mulai:</strong> Aktifkan <strong>Mode Jangan Ganggu (DND)</strong> serta
                      tutup seluruh <strong>Bubble Chat</strong> (WhatsApp/Telegram/Messenger) dan{' '}
                      <strong>Aplikasi Mengambang</strong>. Notifikasi yang muncul/dibuka, bubble chat, atau layar
                      mengambang akan otomatis dibaca sebagai <strong>PELANGGARAN</strong>.
                    </p>
                  )}
                </div>

                {/* Pre-Exam Google Account Login Helper (prevents needing to leave fullscreen for Google Forms Sign-In) */}
                {/docs\.google\.com|forms\.gle/i.test(String(selectedExam.embed_url || selectedExam.google_form_url || '')) && (
                  <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/35 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-sky-100 space-y-0.5 flex-1 min-w-[220px]">
                      <p className="font-bold text-sky-300">Persiapan Login Akun Google (Google Forms)</p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        Jika formulir ujian mewajibkan login email Google, silakan login akun Google Anda terlebih dahulu
                        sebelum menekan <strong>MULAI UJIAN</strong> (atau klik tombol <strong>Login Google</strong> di
                        dalam ruang ujian) agar tidak terbaca pelanggaran.
                      </p>
                    </div>
                    <a
                      href="https://accounts.google.com/ServiceLogin?continue=https://docs.google.com/forms/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold shrink-0 transition"
                    >
                      Login Akun Google Dulu
                    </a>
                  </div>
                )}

                {/* Rules & Integrity Agreement */}
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-400" />
                    <span>Tata Tertib &amp; Strict Exam Mode</span>
                  </h3>

                  <ol className="space-y-2 text-xs sm:text-sm text-slate-300 bg-slate-900/70 border border-slate-800 rounded-xl p-4 list-decimal list-inside">
                    {displayRules.map((rule, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {rule}
                      </li>
                    ))}
                  </ol>

                  <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900/80 border border-slate-700/80 hover:border-cyan-500/50 transition cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rulesAccepted}
                      onChange={(e) => {
                        setRulesAccepted(e.target.checked);
                        if (e.target.checked) setError('');
                      }}
                      className="mt-0.5 w-4 h-4 rounded accent-cyan-500 cursor-pointer"
                    />
                    <span className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                      Saya <strong>{student?.full_name}</strong> (NISN <span className="font-mono-timer">{student?.nisn}</span>)
                      menyatakan identitas saya benar, telah membaca seluruh tata tertib, dan bersedia mengikuti ujian
                      secara jujur dalam <strong>Strict Exam Mode</strong>.
                    </span>
                  </label>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs sm:text-sm flex items-start gap-2.5"
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                {autoOpenBanner && (
                  <div className="p-3.5 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-xs sm:text-sm font-semibold flex items-center gap-2.5 animate-pulse">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                    <span>{autoOpenBanner}</span>
                  </div>
                )}

                {/* Action Button */}
                {selectedExam.session_status === 'selesai' ? (
                  <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 flex items-center gap-3">
                    <FileCheck2 className="w-6 h-6 text-emerald-400 shrink-0" />
                    <div className="text-xs sm:text-sm">
                      <p className="font-bold text-emerald-300">Ujian Sudah Selesai &amp; Terverifikasi</p>
                      <p>Pengiriman Google Forms Anda untuk ujian ini telah tercatat di server.</p>
                    </div>
                  </div>
                ) : selectedExam.session_status === 'waktu_habis' || selectedExam.session_status === 'dibatalkan_admin' ? (
                  <div className="p-4 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs sm:text-sm">
                    Sesi ujian ini berstatus <strong>{EXAM_STATUS_META[selectedExam.session_status]?.label}</strong>.
                    Hubungi pengawas/admin apabila diperlukan pemeriksaan lebih lanjut.
                  </div>
                ) : isWaitingSchedule ? (
                  <div className="p-5 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-center space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      Menunggu Jadwal Ujian Dimulai Otomatis
                    </p>
                    <p className="text-3xl font-extrabold text-white font-mono-timer tracking-wider">
                      {formatTimer(selectedCountdown)}
                    </p>
                    <p className="text-xs text-amber-100/90">
                      Ujian terjadwal pada pukul <strong className="font-mono-timer">{selectedExam.start_time} WIB</strong>.
                      Centang persetujuan tata tertib di atas — ujian akan terbuka otomatis tepat saat hitung mundur mencapai
                      00:00:00.
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleStartExam}
                    className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:via-blue-500 hover:to-indigo-500 text-white font-extrabold text-sm sm:text-base tracking-wide shadow-xl shadow-cyan-500/25 flex items-center justify-center gap-2.5 transition disabled:opacity-60 cursor-pointer"
                  >
                    {selectedExam.session_status === 'sedang_berlangsung' ? (
                      <>
                        <CheckCircle2 className="w-5 h-5" />
                        <span>{loading ? 'Memulihkan Sesi...' : 'LANJUTKAN UJIAN (PULIHKAN SESI)'}</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-5 h-5 fill-current" />
                        <span>{loading ? 'Mengaktifkan Strict Exam Mode...' : 'MULAI UJIAN'}</span>
                      </>
                    )}
                  </button>
                )}

                <p className="text-[11px] text-slate-500 text-center flex items-center justify-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-500" />
                  Menekan tombol MULAI UJIAN akan meminta browser masuk ke Mode Layar Penuh otomatis.
                </p>
              </section>
            ) : (
              <div className="glass-panel rounded-2xl p-10 text-center text-slate-400 text-sm">
                Pilih salah satu ujian di sebelah kiri untuk melihat detail dan tata tertib ujian.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
