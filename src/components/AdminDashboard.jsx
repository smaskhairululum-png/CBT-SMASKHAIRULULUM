import React, { useEffect, useState, useCallback } from 'react';
import {
  LayoutDashboard,
  Users,
  School,
  GraduationCap,
  BookOpen,
  FileSpreadsheet,
  Activity,
  Settings,
  LogOut,
  Menu,
  X,
  Bell,
  ShieldAlert,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Radio,
  Volume2,
  VolumeX,
  BellRing,
  UserCog,
} from 'lucide-react';
import {
  apiRequest,
  EXAM_STATUS_META,
  formatDateTimeID,
  getAdminToken,
  getViolationExplanation,
  setAdminToken,
  VIOLATION_TYPE_LABELS,
} from '../lib/api';
import {
  isNotificationSupported,
  playAlertSound,
  requestNotificationPermission,
  showBrowserNotification,
} from '../lib/examSecurity';
import { ClassesTab, StudentsTab, SubjectsTab, TeachersTab } from './admin/AdminCrudTabs';
import AdminExamsTab from './admin/AdminExamsTab';
import { MonitoringTab, SettingsTab } from './admin/AdminMonitoringSettings';
import AdminUsersTab from './admin/AdminUsersTab';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'students', label: 'Manajemen Siswa', icon: Users },
  { id: 'classes', label: 'Manajemen Kelas', icon: School },
  { id: 'teachers', label: 'Manajemen Guru', icon: GraduationCap },
  { id: 'subjects', label: 'Mata Pelajaran', icon: BookOpen },
  { id: 'exams', label: 'Manajemen Ujian', icon: FileSpreadsheet },
  { id: 'monitoring', label: 'Monitoring & Log', icon: Activity },
  { id: 'admins', label: 'Manajemen Admin', icon: UserCog },
  { id: 'settings', label: 'Portal, Logo & Keamanan', icon: Settings },
];

export default function AdminDashboard({ config, admin, onConfigUpdated, onLogout }) {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dashboard, setDashboard] = useState(null);
  const [classes, setClasses] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [exams, setExams] = useState([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [alarmSound, setAlarmSound] = useState(true);
  const [notifPerm, setNotifPerm] = useState(() =>
    isNotificationSupported() ? Notification.permission : 'unsupported'
  );

  const pushToast = useCallback((toast) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [{ id, ...toast }, ...prev].slice(0, 4));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 7000);
  }, []);

  const loadCoreData = useCallback(async () => {
    try {
      const [dRes, cRes, tRes, sRes, eRes] = await Promise.all([
        apiRequest('/api/admin/dashboard', { tokenType: 'admin' }),
        apiRequest('/api/admin/classes', { tokenType: 'admin' }),
        apiRequest('/api/admin/teachers', { tokenType: 'admin' }),
        apiRequest('/api/admin/subjects', { tokenType: 'admin' }),
        apiRequest('/api/admin/exams', { tokenType: 'admin' }),
      ]);
      setDashboard(dRes);
      setClasses(cRes.classes || []);
      setTeachers(tRes.teachers || []);
      setSubjects(sRes.subjects || []);
      setExams(eRes.exams || []);
    } catch (err) {
      if (err.status === 401) {
        setAdminToken('');
        onLogout();
      }
    }
  }, [onLogout]);

  useEffect(() => {
    loadCoreData();
  }, [loadCoreData]);

  // Real-time SSE connection for instant violation alerts & submission verifications
  useEffect(() => {
    const token = getAdminToken();
    if (!token) return;
    const es = new EventSource(`/api/admin/events?token=${encodeURIComponent(token)}`);

    es.addEventListener('connected', () => setSseConnected(true));
    es.onerror = () => setSseConnected(false);

    const refreshAll = () => {
      loadCoreData();
      setRefreshSignal((n) => n + 1);
    };

    es.addEventListener('violation_alert', (e) => {
      try {
        const d = JSON.parse(e.data);
        const title = d.is_account_locked
          ? `AKUN TERKUNCI (MAX PELANGGARAN): ${d.student_name}`
          : d.is_reset
          ? `SOAL DIRESET (MAX PELANGGARAN): ${d.student_name}`
          : d.severity === 'peringatan_serius'
          ? `PELANGGARAN SERIUS: ${d.student_name}`
          : `Pelanggaran: ${d.student_name}`;
        const body = `${VIOLATION_TYPE_LABELS[d.violation_type] || d.violation_type} (ke-${d.violation_count || '?'})`;
        pushToast({
          type: d.severity === 'peringatan_serius' ? 'danger' : 'warn',
          title,
          body,
        });
        if (alarmSound) playAlertSound(d.severity === 'peringatan_serius' ? 'danger' : 'warning');
        showBrowserNotification(title, body, `violation-${d.session_id}`);
      } catch {}
      refreshAll();
    });

    es.addEventListener('session_finished', (e) => {
      try {
        const d = JSON.parse(e.data);
        const title = `Ujian Selesai: ${d.student_name}`;
        const body = `${d.exam_code || ''} diselesaikan langsung melalui portal.`;
        pushToast({ type: 'ok', title, body });
        if (alarmSound) playAlertSound('success');
        showBrowserNotification(title, body, `finish-${d.session_id}`);
      } catch {}
      refreshAll();
    });

    es.addEventListener('submission_verified', (e) => {
      try {
        const d = JSON.parse(e.data);
        pushToast({
          type: 'ok',
          title: `Verifikasi Sheets: ${d.student_name}`,
          body: `Ujian ${d.exam_code || ''} terverifikasi (${d.submission_status}).`,
        });
        if (alarmSound) playAlertSound('success');
      } catch {}
      refreshAll();
    });

    es.addEventListener('exam_auto_started', (e) => {
      try {
        const d = JSON.parse(e.data);
        pushToast({
          type: 'ok',
          title: `Ujian Dimulai Otomatis: ${d.exam_code}`,
          body: `${d.title} kini aktif sesuai jadwal.`,
        });
        if (alarmSound) playAlertSound('notice');
      } catch {}
      refreshAll();
    });

    es.addEventListener('exam_auto_ended', refreshAll);
    es.addEventListener('session_started', refreshAll);
    es.addEventListener('session_updated', refreshAll);

    return () => es.close();
  }, [loadCoreData, pushToast, alarmSound]);

  async function handleLogout() {
    try {
      await apiRequest('/api/admin/logout', { method: 'POST', tokenType: 'admin' });
    } catch {}
    setAdminToken('');
    onLogout();
  }

  const stats = dashboard?.stats || {};

  return (
    <div className="min-h-screen bg-cyber-grid flex text-slate-100">
      {/* Desktop Sidebar & Mobile Drawer */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-950/95 backdrop-blur-xl border-r border-slate-800/90 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={config?.app_logo || '/logo-sma-ku.svg'}
              alt="Logo"
              className="w-9 h-9 object-contain rounded-lg shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-[0.16em] text-cyan-400 font-bold truncate">
                {config?.app_name || 'PORTAL UJIAN ONLINE'}
              </p>
              <h1 className="text-sm font-extrabold text-white truncate">
                {config?.school_name || 'SMA KHAIRUL ULUM'}
              </h1>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg bg-slate-800 text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-cyan-500/20 to-blue-600/20 text-cyan-200 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-white hover:bg-slate-900/80 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`} />
                <span className="truncate">{item.label}</span>
                {item.id === 'monitoring' && stats.flagged_risk_count > 0 && (
                  <span className="ml-auto px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                    {stats.flagged_risk_count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800 space-y-2">
          <div className="px-3 py-2 rounded-xl bg-slate-900/90 border border-slate-800">
            <div className="flex items-center justify-between gap-1.5">
              <p className="text-xs font-bold text-white truncate">{admin?.full_name || 'Administrator'}</p>
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                {admin?.role || 'admin'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
              <Radio className={`w-3 h-3 ${sseConnected ? 'text-emerald-400 animate-pulse' : 'text-slate-500'}`} />
              <span>{sseConnected ? 'Live Monitoring Aktif' : 'Menghubungkan...'}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-900 hover:bg-rose-950/60 text-slate-300 hover:text-rose-200 border border-slate-800 text-xs font-semibold transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar Admin</span>
          </button>
        </div>
      </aside>

      {/* Mobile Overlay */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/70 lg:hidden"
        />
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Mobile/Desktop Bar */}
        <header className="sticky top-0 z-20 bg-slate-950/85 backdrop-blur-md border-b border-slate-800/80 px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h2 className="text-sm sm:text-base font-bold text-white">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Dashboard'}
            </h2>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {stats.ongoing_students > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-semibold">
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
                {stats.ongoing_students} Sedang Ujian
              </span>
            )}
            {notifPerm !== 'unsupported' && notifPerm !== 'granted' && (
              <button
                type="button"
                onClick={async () => {
                  const p = await requestNotificationPermission();
                  setNotifPerm(p);
                  if (p === 'granted') {
                    playAlertSound('notice');
                    showBrowserNotification('Notifikasi Pengawas Aktif', 'Anda akan menerima notifikasi pelanggaran secara real-time.');
                  }
                }}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-semibold cursor-pointer"
                title="Aktifkan notifikasi desktop browser untuk pelanggaran siswa"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Aktifkan Notifikasi</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !alarmSound;
                setAlarmSound(next);
                if (next) playAlertSound('notice');
              }}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
              title={alarmSound ? 'Suara alarm pelanggaran AKTIF' : 'Suara alarm pelanggaran NONAKTIF'}
            >
              {alarmSound ? <Volume2 className="w-4 h-4 text-cyan-400" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('monitoring')}
              className="relative p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
              title="Lihat notifikasi pelanggaran"
            >
              <Bell className="w-4 h-4" />
              {stats.total_violations > 0 && (
                <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                  {stats.total_violations}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Live Toast Stack */}
        {toasts.length > 0 && (
          <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-[90vw]">
            {toasts.map((t) => (
              <div
                key={t.id}
                className={`p-3.5 rounded-2xl shadow-2xl border backdrop-blur-xl text-xs flex items-start gap-2.5 ${
                  t.type === 'danger'
                    ? 'bg-rose-950/95 border-rose-500 text-rose-100'
                    : t.type === 'warn'
                    ? 'bg-amber-950/95 border-amber-500 text-amber-100'
                    : 'bg-emerald-950/95 border-emerald-500 text-emerald-100'
                }`}
              >
                {t.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-bold">{t.title}</p>
                  <p className="opacity-90 mt-0.5">{t.body}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Active Tab View */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <OverviewTab
              stats={stats}
              liveSessions={dashboard?.live_sessions || []}
              recentViolations={dashboard?.recent_violations || []}
              onGoMonitoring={() => setActiveTab('monitoring')}
            />
          )}
          {activeTab === 'students' && <StudentsTab classes={classes} onDataChanged={loadCoreData} />}
          {activeTab === 'classes' && <ClassesTab classes={classes} onRefresh={loadCoreData} />}
          {activeTab === 'teachers' && <TeachersTab teachers={teachers} onRefresh={loadCoreData} />}
          {activeTab === 'subjects' && <SubjectsTab subjects={subjects} onRefresh={loadCoreData} />}
          {activeTab === 'exams' && (
            <AdminExamsTab
              exams={exams}
              classes={classes}
              teachers={teachers}
              subjects={subjects}
              onRefresh={loadCoreData}
            />
          )}
          {activeTab === 'monitoring' && <MonitoringTab exams={exams} refreshSignal={refreshSignal} />}
          {activeTab === 'admins' && <AdminUsersTab currentAdmin={admin} />}
          {activeTab === 'settings' && <SettingsTab onConfigUpdated={onConfigUpdated} />}
        </main>
      </div>
    </div>
  );
}

function OverviewTab({ stats, liveSessions, recentViolations, onGoMonitoring }) {
  const metricCards = [
    { label: 'Seluruh Siswa', value: stats.total_students ?? 0, accent: 'from-cyan-500 to-blue-500' },
    { label: 'Jumlah Guru', value: stats.total_teachers ?? 0, accent: 'from-indigo-500 to-violet-500' },
    { label: 'Jumlah Kelas', value: stats.total_classes ?? 0, accent: 'from-sky-500 to-cyan-500' },
    { label: 'Jumlah Ujian', value: `${stats.active_exams ?? 0} / ${stats.total_exams ?? 0}`, accent: 'from-blue-500 to-indigo-500' },
    { label: 'Peserta Ujian', value: stats.total_participants ?? 0, accent: 'from-teal-500 to-emerald-500' },
    { label: 'Sedang Ujian', value: stats.ongoing_students ?? 0, accent: 'from-cyan-400 to-sky-500' },
    { label: 'Sudah Selesai', value: stats.finished_students ?? 0, accent: 'from-emerald-500 to-green-500' },
    { label: 'Belum Mengerjakan', value: stats.not_started_students ?? 0, accent: 'from-slate-500 to-slate-400' },
    { label: 'Total Pelanggaran', value: stats.total_violations ?? 0, accent: 'from-rose-500 to-orange-500' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-extrabold text-white">Ringkasan Portal Ujian Online</h2>
        <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
          Statistik real-time pelaksanaan ujian berbasis web SMA KHAIRUL ULUM.
        </p>
      </div>

      {/* 9 Stat Cards matching Section 7A */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        {metricCards.map((m) => (
          <div key={m.label} className="glass-card rounded-2xl p-4 relative overflow-hidden">
            <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${m.accent}`} />
            <p className="text-[11px] font-medium text-slate-400">{m.label}</p>
            <p className="text-2xl sm:text-3xl font-extrabold text-white mt-1.5 font-mono-timer">{m.value}</p>
          </div>
        ))}
        <div className="glass-card rounded-2xl p-4 relative overflow-hidden border-amber-500/30">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-500 to-rose-500" />
          <p className="text-[11px] font-medium text-amber-300">Menunggu Verifikasi / Berisiko</p>
          <p className="text-2xl sm:text-3xl font-extrabold text-amber-300 mt-1.5 font-mono-timer">
            {stats.waiting_verification ?? 0} / {stats.flagged_risk_count ?? 0}
          </p>
        </div>
      </div>

      {/* Live Feed Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Live Sessions */}
        <section className="lg:col-span-7 glass-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-cyan-400" />
              <span>Aktivitas Sesi Peserta Terkini</span>
            </h3>
            <button
              type="button"
              onClick={onGoMonitoring}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer"
            >
              Kelola Semua &rarr;
            </button>
          </div>

          {liveSessions.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              Belum ada peserta yang memulai sesi ujian saat ini.
            </p>
          ) : (
            <div className="divide-y divide-slate-800/80 text-xs">
              {liveSessions.slice(0, 8).map((s) => {
                const st = EXAM_STATUS_META[s.status] || EXAM_STATUS_META.belum_dimulai;
                return (
                  <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">
                        {s.student_name}{' '}
                        <span className="font-normal text-slate-400">({s.class_name})</span>
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {s.exam_code} &bull; {s.subject_name}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {s.violation_count > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold">
                          {s.violation_count}x
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.cls}`}>
                        {st.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Violations */}
        <section className="lg:col-span-5 glass-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              <span>Notifikasi Pelanggaran Terbaru</span>
            </h3>
          </div>

          {recentViolations.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              Aman &mdash; belum ada pelanggaran yang tercatat.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {recentViolations.slice(0, 8).map((v) => (
                <div
                  key={v.id}
                  className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white truncate">{v.student_name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        v.severity === 'peringatan_serius'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {v.severity.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="font-semibold text-slate-200">{VIOLATION_TYPE_LABELS[v.violation_type] || v.violation_type}</p>
                  <p className="text-[11px] text-slate-400 leading-snug">
                    {getViolationExplanation(v.violation_type, v.details)}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {v.class_name} &bull; {formatDateTimeID(v.occurred_at)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
