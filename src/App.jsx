import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiRequest, getAdminToken, getStudentToken, setAdminToken, setStudentToken } from './lib/api';
import StudentLogin from './components/StudentLogin';
import StudentConfirm from './components/StudentConfirm';
import StrictExamRoom from './components/StrictExamRoom';
import AdminLogin from './components/AdminLogin';
import AdminDashboard from './components/AdminDashboard';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [config, setConfig] = useState(null);

  // Views: 'student_login' | 'student_confirm' | 'exam_room' | 'admin_login' | 'admin_dashboard'
  const [view, setView] = useState(() => (window.location.pathname.startsWith('/admin') ? 'admin_login' : 'student_login'));
  const [studentData, setStudentData] = useState(null);
  const [availableExams, setAvailableExams] = useState([]);
  const [examRules, setExamRules] = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [adminUser, setAdminUser] = useState(null);
  const [loginNotice, setLoginNotice] = useState('');

  async function refreshPortalConfig() {
    try {
      const cfg = await apiRequest('/api/student/config');
      setConfig(cfg);
      setExamRules(cfg.exam_rules || []);
    } catch {}
  }

  // Keep browser tab title & favicon synced with portal branding
  useEffect(() => {
    if (!config) return;
    const appName = config.app_name || 'PORTAL UJIAN ONLINE';
    const schoolName = config.school_name || 'SMA KHAIRUL ULUM';
    document.title = `${appName} — ${schoolName}`;
    if (config.app_logo) {
      const link = document.querySelector("link[rel~='icon']");
      if (link) link.setAttribute('href', config.app_logo);
    }
  }, [config]);

  useEffect(() => {
    async function bootstrap() {
      try {
        const cfg = await apiRequest('/api/student/config');
        setConfig(cfg);
        setExamRules(cfg.exam_rules || []);
      } catch {}

      // If URL is /admin or admin token exists
      if (window.location.pathname.startsWith('/admin')) {
        if (getAdminToken()) {
          try {
            const me = await apiRequest('/api/admin/me', { tokenType: 'admin' });
            setAdminUser(me.admin);
            setView('admin_dashboard');
            setBooting(false);
            return;
          } catch {
            setAdminToken('');
          }
        }
        setView('admin_login');
        setBooting(false);
        return;
      }

      // Automatic Session Recovery if student refreshed browser or reopened tab!
      if (getStudentToken()) {
        try {
          const res = await apiRequest('/api/student/session', { tokenType: 'student' });
          if (res.session?.status === 'selesai') {
            setStudentToken('');
            setLoginNotice({
              tone: 'success',
              title: 'Ujian Selesai & Jawaban Terkirim',
              message: `Jawaban Google Forms untuk ujian "${res.session.exam?.title || 'Ujian'}" telah berhasil dikirim dan tercatat di server.`,
            });
            setView('student_login');
            setBooting(false);
            return;
          }
          if (res.session && ['sedang_berlangsung', 'terkunci_pelanggaran', 'menunggu_verifikasi', 'menunggu_konfirmasi', 'waktu_habis', 'dibatalkan_admin'].includes(res.session.status)) {
            setActiveSession(res.session);
            setStudentData(res.session.student);
            setView('exam_room');
            setBooting(false);
            return;
          }
        } catch {
          setStudentToken('');
        }
      }

      setBooting(false);
    }

    bootstrap();
  }, []);

  function navigateAdmin() {
    window.history.pushState({}, '', '/admin');
    if (getAdminToken()) {
      apiRequest('/api/admin/me', { tokenType: 'admin' })
        .then((me) => {
          setAdminUser(me.admin);
          setView('admin_dashboard');
        })
        .catch(() => {
          setAdminToken('');
          setView('admin_login');
        });
    } else {
      setView('admin_login');
    }
  }

  function navigateStudentLogin(notice = '') {
    window.history.pushState({}, '', '/');
    setStudentToken('');
    setActiveSession(null);
    setStudentData(null);
    setAvailableExams([]);
    if (typeof notice === 'string') {
      setLoginNotice(notice ? { tone: 'danger', title: 'Akun Terkunci & Sesi Direset', message: notice } : '');
    } else if (notice && typeof notice === 'object') {
      setLoginNotice(notice);
    } else {
      setLoginNotice('');
    }
    setView('student_login');
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-cyber-grid flex flex-col items-center justify-center gap-3 text-slate-300">
        <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
        <p className="text-xs font-semibold tracking-wider uppercase text-cyan-300">
          Memuat Portal Ujian Online SMA KHAIRUL ULUM...
        </p>
      </div>
    );
  }

  if (view === 'admin_login') {
    return (
      <AdminLogin
        config={config}
        onSuccess={(adm) => {
          setAdminUser(adm);
          setView('admin_dashboard');
        }}
        onBackToStudent={navigateStudentLogin}
      />
    );
  }

  if (view === 'admin_dashboard') {
    return (
      <AdminDashboard
        config={config}
        admin={adminUser}
        onConfigUpdated={refreshPortalConfig}
        onLogout={() => {
          setAdminUser(null);
          setView('admin_login');
        }}
      />
    );
  }

  if (view === 'exam_room' && activeSession) {
    return (
      <StrictExamRoom
        config={config}
        initialSession={activeSession}
        onSessionUpdate={(updated) => setActiveSession(updated)}
        onForceResetLogout={(reasonMsg) => {
          navigateStudentLogin(reasonMsg);
        }}
        onExitToLogin={async (noticePayload = '') => {
          try {
            await apiRequest('/api/student/logout', { method: 'POST', tokenType: 'student' });
          } catch {}
          navigateStudentLogin(noticePayload);
        }}
      />
    );
  }

  if (view === 'student_confirm' && studentData) {
    return (
      <StudentConfirm
        config={config}
        student={studentData}
        exams={availableExams}
        rules={examRules}
        onStartSuccess={(res) => {
          setStudentToken(res.session_token);
          setActiveSession(res.session);
          setView('exam_room');
        }}
        onLogout={navigateStudentLogin}
      />
    );
  }

  return (
    <StudentLogin
      config={config}
      notice={loginNotice}
      onDismissNotice={() => setLoginNotice('')}
      onLoginSuccess={(data) => {
        setLoginNotice('');
        setStudentData(data.student);
        setAvailableExams(data.exams || []);
        if (data.rules) setExamRules(data.rules);

        if (data.recovered && data.session) {
          setStudentToken(data.session_token);
          setActiveSession(data.session);
          setView('exam_room');
        } else {
          setView('student_confirm');
        }
      }}
      onOpenAdmin={navigateAdmin}
    />
  );
}
