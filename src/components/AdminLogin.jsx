import React, { useState } from 'react';
import { Lock, User, KeyRound, ArrowLeft, AlertCircle, Shield } from 'lucide-react';
import { apiRequest, setAdminToken } from '../lib/api';

export default function AdminLogin({ config, onSuccess, onBackToStudent }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/api/admin/login', {
        method: 'POST',
        body: { username: username.trim(), password },
      });
      setAdminToken(data.token);
      onSuccess(data.admin);
    } catch (err) {
      setError(err.message || 'Gagal masuk ke dashboard admin.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-cyber-grid flex items-center justify-center p-4">
      <div className="max-w-md w-full space-y-4">
        <button
          type="button"
          onClick={onBackToStudent}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-cyan-300 transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Login Siswa</span>
        </button>

        <div className="glass-panel rounded-3xl p-6 sm:p-8 shadow-2xl relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 via-cyan-400 to-blue-500" />

          <div className="flex items-center gap-3 mb-6">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-400/40 flex items-center justify-center overflow-hidden p-1.5 shrink-0">
              <img
                src={config?.app_logo || '/logo-sma-ku.svg'}
                alt="Logo Portal"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-[0.18em] text-cyan-400 font-bold truncate">
                {config?.app_name || 'PORTAL UJIAN ONLINE'} &bull; ADMIN
              </p>
              <h1 className="text-lg font-extrabold text-white truncate">{config?.school_name || 'SMA KHAIRUL ULUM'}</h1>
            </div>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Username Admin</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-900/90 border border-slate-700 text-white text-sm focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Kata Sandi</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-900/90 border border-slate-700 text-white text-sm focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-500 hover:from-indigo-500 hover:to-cyan-400 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg transition disabled:opacity-60 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span>{loading ? 'Memeriksa Kredensial...' : 'Masuk Dashboard Admin'}</span>
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-800 text-[11px] text-slate-400 flex items-center justify-between">
            <span>Default dev: <code className="text-cyan-300">admin / admin123</code></span>
            <button
              type="button"
              onClick={() => {
                setUsername('admin');
                setPassword('admin123');
              }}
              className="text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer"
            >
              Isi Otomatis
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
