import React, { useEffect, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Shield,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  UserCog,
} from 'lucide-react';
import { apiRequest, formatDateTimeID } from '../../lib/api';
import { Modal } from './AdminCrudTabs';

const ROLE_META = {
  superadmin: { label: 'Super Admin', cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40' },
  admin: { label: 'Admin', cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40' },
  proktor: { label: 'Proktor', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
};

export default function AdminUsersTab({ currentAdmin }) {
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ username: '', full_name: '', role: 'admin', password: '' });
  const [feedback, setFeedback] = useState(null);

  // Own password change state
  const [pwdForm, setPwdForm] = useState({ current_password: '', new_password: '', confirm_password: '' });
  const [pwdFeedback, setPwdFeedback] = useState(null);

  const canManage = ['superadmin', 'admin'].includes(currentAdmin?.role);

  async function load() {
    setLoading(true);
    try {
      const res = await apiRequest('/api/admin/admins', { tokenType: 'admin' });
      setAdmins(res.admins || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openCreate() {
    setEditing(null);
    setForm({ username: '', full_name: '', role: 'admin', password: '' });
    setModalOpen(true);
  }

  function openEdit(a) {
    setEditing(a);
    setForm({ username: a.username, full_name: a.full_name, role: a.role, password: '' });
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    setFeedback(null);
    try {
      if (editing) {
        const body = {
          username: form.username,
          full_name: form.full_name,
          role: form.role,
          ...(form.password ? { password: form.password } : {}),
        };
        await apiRequest(`/api/admin/admins/${editing.id}`, {
          method: 'PUT',
          tokenType: 'admin',
          body,
        });
        setFeedback({ type: 'ok', text: `Akun "${form.username}" berhasil diperbarui.` });
      } else {
        await apiRequest('/api/admin/admins', {
          method: 'POST',
          tokenType: 'admin',
          body: form,
        });
        setFeedback({ type: 'ok', text: `Admin baru "${form.username}" berhasil ditambahkan.` });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleDelete(a) {
    if (!window.confirm(`Hapus akun administrator "${a.full_name}" (${a.username})?`)) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/admins/${a.id}`, { method: 'DELETE', tokenType: 'admin' });
      setFeedback({ type: 'ok', text: `Akun "${a.username}" berhasil dihapus.` });
      await load();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleChangeOwnPassword(e) {
    e.preventDefault();
    setPwdFeedback(null);
    if (pwdForm.new_password !== pwdForm.confirm_password) {
      setPwdFeedback({ type: 'err', text: 'Konfirmasi kata sandi baru tidak cocok.' });
      return;
    }
    try {
      const res = await apiRequest('/api/admin/profile/password', {
        method: 'POST',
        tokenType: 'admin',
        body: {
          current_password: pwdForm.current_password,
          new_password: pwdForm.new_password,
        },
      });
      setPwdFeedback({ type: 'ok', text: res.message || 'Kata sandi berhasil diperbarui.' });
      setPwdForm({ current_password: '', new_password: '', confirm_password: '' });
    } catch (err) {
      setPwdFeedback({ type: 'err', text: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white">Manajemen Multi-Admin &amp; Proktor</h2>
          <p className="text-xs text-slate-400">
            Kelola beberapa akun administrator dan proktor ruangan dengan pembagian peran akses.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Admin / Proktor</span>
          </button>
        )}
      </div>

      {!canManage && (
        <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
          <Shield className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            Anda login dengan peran <strong>Proktor</strong>. Anda dapat melihat daftar akun dan mengubah kata sandi Anda
            sendiri; penambahan/penghapusan akun hanya dapat dilakukan oleh Super Admin / Admin.
          </span>
        </div>
      )}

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

      {/* Role Legend */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="glass-card rounded-2xl p-3.5">
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ROLE_META.superadmin.cls}`}>
            Super Admin
          </span>
          <p className="text-slate-400 mt-1.5">Akses penuh seluruh pengaturan, keamanan, logo, ujian, dan kelola semua akun admin.</p>
        </div>
        <div className="glass-card rounded-2xl p-3.5">
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ROLE_META.admin.cls}`}>
            Admin
          </span>
          <p className="text-slate-400 mt-1.5">Kelola siswa, kelas, guru, mapel, jadwal ujian, pengaturan, dan tambah akun Admin/Proktor.</p>
        </div>
        <div className="glass-card rounded-2xl p-3.5">
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ROLE_META.proktor.cls}`}>
            Proktor
          </span>
          <p className="text-slate-400 mt-1.5">Pengawas ruangan ujian: pantau peserta real-time, kirim peringatan, dan kelola sesi ujian.</p>
        </div>
      </div>

      {/* Admin Accounts Table */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-900/90 text-slate-400 text-[11px] uppercase border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Username</th>
                <th className="px-4 py-3">Nama Lengkap</th>
                <th className="px-4 py-3">Peran</th>
                <th className="px-4 py-3">Sesi Aktif</th>
                <th className="px-4 py-3">Dibuat</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Memuat daftar administrator...
                  </td>
                </tr>
              ) : (
                admins.map((a) => {
                  const roleInfo = ROLE_META[a.role] || ROLE_META.admin;
                  const isSelf = a.id === currentAdmin?.id;
                  const canEditTarget = canManage && (a.role !== 'superadmin' || currentAdmin?.role === 'superadmin');
                  return (
                    <tr key={a.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono-timer font-bold text-cyan-300">
                        {a.username}
                        {isSelf && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-sans font-bold">
                            Anda
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold text-white">{a.full_name}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${roleInfo.cls}`}>
                          {roleInfo.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-300 font-mono-timer">{a.active_sessions || 0}</td>
                      <td className="px-4 py-3 text-slate-400 text-xs">{formatDateTimeID(a.created_at)}</td>
                      <td className="px-4 py-3 text-right space-x-1.5">
                        {canEditTarget && (
                          <button
                            type="button"
                            onClick={() => openEdit(a)}
                            title="Edit akun / reset password"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canEditTarget && !isSelf && (
                          <button
                            type="button"
                            onClick={() => handleDelete(a)}
                            title="Hapus akun admin"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Change Own Password Card */}
      <form onSubmit={handleChangeOwnPassword} className="glass-card rounded-2xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-cyan-400" />
          <span>Ubah Kata Sandi Akun Saya ({currentAdmin?.username})</span>
        </h3>

        {pwdFeedback && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
              pwdFeedback.type === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
            }`}
          >
            {pwdFeedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            <span>{pwdFeedback.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">Kata Sandi Saat Ini</label>
            <input
              type="password"
              required
              value={pwdForm.current_password}
              onChange={(e) => setPwdForm({ ...pwdForm, current_password: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">Kata Sandi Baru (Min. 6)</label>
            <input
              type="password"
              required
              minLength={6}
              value={pwdForm.new_password}
              onChange={(e) => setPwdForm({ ...pwdForm, new_password: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">Konfirmasi Kata Sandi Baru</label>
            <input
              type="password"
              required
              minLength={6}
              value={pwdForm.confirm_password}
              onChange={(e) => setPwdForm({ ...pwdForm, confirm_password: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
            />
          </div>
        </div>

        <button
          type="submit"
          className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <UserCog className="w-4 h-4" />
          <span>Perbarui Kata Sandi Saya</span>
        </button>
      </form>

      {/* Create/Edit Admin Modal */}
      {modalOpen && (
        <Modal title={editing ? `Edit Admin — ${editing.username}` : 'Tambah Admin / Proktor Baru'} onClose={() => setModalOpen(false)}>
          <form onSubmit={handleSave} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Username *</label>
              <input
                type="text"
                required
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '') })}
                placeholder="misal: proktor_ruang2"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm font-mono-timer"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Nama Lengkap *</label>
              <input
                type="text"
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                placeholder="Nama Admin / Proktor"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Peran Akses *</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              >
                {currentAdmin?.role === 'superadmin' && <option value="superadmin">Super Admin (Akses Penuh)</option>}
                <option value="admin">Admin (Kelola Data &amp; Ujian)</option>
                <option value="proktor">Proktor (Pengawas Ruangan)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                {editing ? 'Kata Sandi Baru (Kosongkan jika tidak diubah)' : 'Kata Sandi (Min. 6 karakter) *'}
              </label>
              <input
                type="password"
                required={!editing}
                minLength={editing && !form.password ? undefined : 6}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={editing ? 'Kosongkan untuk mempertahankan sandi lama' : 'Minimal 6 karakter'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
              >
                Simpan Akun
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
