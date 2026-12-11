import React, { useState } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  User,
  Hash,
  LogIn,
  AlertCircle,
  Lock,
  Smartphone,
  Laptop,
  Sparkles,
} from 'lucide-react';
import { apiRequest, collectDeviceInfo, getDeviceFingerprint } from '../lib/api';

const DEMO_STUDENTS = [
  { full_name: 'Ahmad Zaki Pratama', nisn: '0081234501', cls: 'XII MIPA 1' },
  { full_name: 'Aisyah Putri Ramadhani', nisn: '0081234502', cls: 'XII MIPA 1' },
  { full_name: 'Fajar Nugroho', nisn: '0081234505', cls: 'XII IPS 1' },
];

export default function StudentLogin({ config, notice, onDismissNotice, onLoginSuccess, onOpenAdmin }) {
  const [fullName, setFullName] = useState('');
  const [nisn, setNisn] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showDemo, setShowDemo] = useState(false);

  const device = collectDeviceInfo();

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/api/student/login', {
        method: 'POST',
        body: {
          full_name: fullName.trim(),
          nisn: nisn.trim(),
          device_fingerprint: getDeviceFingerprint(),
          device_info: device,
        },
      });
      onLoginSuccess(data);
    } catch (err) {
      setError(err.message || 'Gagal masuk. Periksa kembali Nama Lengkap dan NISN Anda.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-cyber-grid flex flex-col justify-between px-4 py-6 sm:py-10">
      {/* Top Bar */}
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <img
            src={config?.app_logo || '/logo-sma-ku.svg'}
            alt="Logo Portal"
            className="w-10 h-10 object-contain rounded-xl drop-shadow-lg"
          />
          <div>
            <p className="text-[11px] uppercase tracking-[0.2em] text-cyan-400 font-semibold">
              {config?.app_name || 'PORTAL UJIAN ONLINE'}
            </p>
            <h1 className="text-sm sm:text-base font-bold text-white tracking-tight">
              {config?.school_name || 'SMA KHAIRUL ULUM'}
            </h1>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAdmin}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-900/70 hover:bg-slate-800/90 border border-slate-700/70 transition cursor-pointer"
        >
          <Lock className="w-3.5 h-3.5 text-cyan-400" />
          <span>Panel Admin</span>
        </button>
      </header>

      {/* Main Card */}
      <main className="max-w-5xl w-full mx-auto my-8 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
        {/* Left Hero Column */}
        <section className="lg:col-span-6 space-y-5 text-center lg:text-left">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-semibold">
            <ShieldCheck className="w-4 h-4" />
            <span>Sistem Ujian Berbasis Web &bull; Strict Exam Mode</span>
          </div>

          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-white leading-tight tracking-tight">
            {config?.app_name || 'Portal Ujian Online'}{' '}
            <span className="bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 bg-clip-text text-transparent">
              {config?.school_name || 'SMA KHAIRUL ULUM'}
            </span>
          </h2>

          <p className="text-slate-300 text-sm sm:text-base leading-relaxed max-w-xl mx-auto lg:mx-0">
            Platform ujian digital yang aman, terverifikasi otomatis dengan Google Forms &amp; Google Sheets,
            dilengkapi pengawasan sesi real-time, timer tersinkronisasi server, dan pemulihan sesi otomatis.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 max-w-lg mx-auto lg:mx-0">
            <div className="glass-card rounded-xl p-3 text-left">
              <p className="text-[11px] text-slate-400">Keamanan Sesi</p>
              <p className="text-xs sm:text-sm font-semibold text-white mt-0.5">1 Akun = 1 Perangkat</p>
            </div>
            <div className="glass-card rounded-xl p-3 text-left">
              <p className="text-[11px] text-slate-400">Pengawasan</p>
              <p className="text-xs sm:text-sm font-semibold text-white mt-0.5">Fullscreen &amp; Anti-Tab</p>
            </div>
            <div className="glass-card rounded-xl p-3 text-left col-span-2 sm:col-span-1">
              <p className="text-[11px] text-slate-400">Verifikasi</p>
              <p className="text-xs sm:text-sm font-semibold text-white mt-0.5">Google Sheets API</p>
            </div>
          </div>
        </section>

        {/* Right Login Form */}
        <section className="lg:col-span-6">
          <div className="glass-panel rounded-3xl p-6 sm:p-8 shadow-2xl shadow-cyan-950/30 relative overflow-hidden">
            <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-400 via-blue-500 to-indigo-500" />

            <div className="flex items-center justify-between gap-3 mb-6">
              <div>
                <h3 className="text-xl font-bold text-white">Login Peserta Ujian</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Masukkan Nama Lengkap dan NISN sesuai data resmi sekolah.
                </p>
              </div>
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-500/20 to-blue-600/20 border border-cyan-500/30 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-6 h-6 text-cyan-400" />
              </div>
            </div>

            {notice && (() => {
              const isSuccess = typeof notice === 'object' && notice?.tone === 'success';
              const noticeTitle =
                typeof notice === 'object'
                  ? notice.title || (isSuccess ? 'Ujian Selesai & Terkirim' : 'Akun Terkunci & Sesi Direset')
                  : 'Akun Terkunci & Sesi Direset';
              const noticeText = typeof notice === 'object' ? notice.message : notice;
              return (
                <div
                  role="alert"
                  className={`mb-5 flex items-start gap-2.5 p-3.5 rounded-xl text-xs sm:text-sm leading-relaxed border ${
                    isSuccess
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-100'
                      : 'bg-rose-500/15 border-rose-500/50 text-rose-100'
                  }`}
                >
                  {isSuccess ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <Lock className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <div className="flex-1 space-y-1">
                    <p className={`font-bold ${isSuccess ? 'text-emerald-300' : 'text-rose-300'}`}>{noticeTitle}</p>
                    <p>{noticeText}</p>
                  </div>
                  {onDismissNotice && (
                    <button
                      type="button"
                      onClick={onDismissNotice}
                      className={`text-xs font-bold cursor-pointer ${
                        isSuccess ? 'text-emerald-300 hover:text-white' : 'text-rose-300 hover:text-white'
                      }`}
                    >
                      &times;
                    </button>
                  )}
                </div>
              );
            })()}

            {error && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs sm:text-sm leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="student-fullname" className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Nama Lengkap Siswa
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="student-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Contoh: Ahmad Zaki Pratama"
                    autoComplete="name"
                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-900/90 border border-slate-700/80 text-white placeholder:text-slate-500 text-sm focus:outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/25 transition"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="student-nisn" className="block text-xs font-semibold text-slate-300 mb-1.5">
                  NISN (Nomor Induk Siswa Nasional)
                </label>
                <div className="relative">
                  <Hash className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="student-nisn"
                    type="text"
                    inputMode="numeric"
                    required
                    value={nisn}
                    onChange={(e) => setNisn(e.target.value)}
                    placeholder="Contoh: 0081234501"
                    autoComplete="off"
                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-900/90 border border-slate-700/80 text-white placeholder:text-slate-500 text-sm font-mono-timer focus:outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-500/25 transition"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-sm shadow-lg shadow-cyan-500/25 flex items-center justify-center gap-2 transition disabled:opacity-60 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>{loading ? 'Memverifikasi Identitas...' : 'Masuk ke Portal Ujian'}</span>
              </button>
            </form>

            {/* Device info footer */}
            <div className="mt-5 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5">
                {device.touchPoints > 0 ? (
                  <Smartphone className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <Laptop className="w-3.5 h-3.5 text-cyan-400" />
                )}
                <span>
                  Perangkat: <strong className="text-slate-300">{device.os}</strong> &bull; {device.browser}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowDemo((v) => !v)}
                className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                <span>{showDemo ? 'Tutup Akun Contoh' : 'Lihat Akun Contoh'}</span>
              </button>
            </div>

            {showDemo && (
              <div className="mt-3 p-3 rounded-xl bg-slate-900/90 border border-slate-700/70 space-y-2">
                <p className="text-[11px] text-slate-400 font-medium">
                  Klik salah satu siswa terdaftar untuk mengisi otomatis:
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {DEMO_STUDENTS.map((s) => (
                    <button
                      key={s.nisn}
                      type="button"
                      onClick={() => {
                        setFullName(s.full_name);
                        setNisn(s.nisn);
                        setError('');
                      }}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-800 text-left text-xs transition cursor-pointer"
                    >
                      <span className="font-semibold text-white">{s.full_name}</span>
                      <span className="font-mono-timer text-cyan-300">
                        {s.nisn} ({s.cls})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="max-w-5xl w-full mx-auto text-center text-xs text-slate-500">
        &copy; {new Date().getFullYear()} {config?.school_name || 'SMA KHAIRUL ULUM'} &mdash; Sistem Ujian Online Berbasis Web.
        Kompatibel Android, iPhone, Tablet, Laptop &amp; Desktop.
      </footer>
    </div>
  );
}
