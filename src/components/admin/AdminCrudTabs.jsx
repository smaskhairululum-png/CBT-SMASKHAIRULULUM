import React, { useEffect, useState, useRef } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  Upload,
  Download,
  FileSpreadsheet,
  Users,
  X,
  Eye,
  CheckCircle2,
  AlertCircle,
  Unlock,
  Lock,
  Ban,
} from 'lucide-react';
import { apiRequest, getAdminToken } from '../../lib/api';

const BLOCK_REASON_PRESETS = [
  'Belum menyelesaikan administrasi sekolah',
  'Tidak diikutkan pada jadwal ujian ini',
  'Sedang izin / sakit / dispensasi',
  'Tidak memenuhi syarat kehadiran minimal',
];

// ==================== B. MANAJEMEN SISWA ====================
export function StudentsTab({ classes, onDataChanged }) {
  const [students, setStudents] = useState([]);
  const [query, setQuery] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    nisn: '',
    full_name: '',
    class_id: '',
    gender: 'L',
    photo_url: '',
    is_active: true,
    is_blocked_exam: false,
    block_reason: '',
  });
  const [feedback, setFeedback] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkBlocking, setBulkBlocking] = useState(false);
  const [blockModal, setBlockModal] = useState(null); // { mode: 'single' | 'bulk', student?, ids?, reason }
  const fileInputRef = useRef(null);

  async function load() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (classFilter) params.set('class_id', classFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const data = await apiRequest(`/api/admin/students?${params.toString()}`, { tokenType: 'admin' });
      const list = data.students || [];
      setStudents(list);
      const validSet = new Set(list.map((s) => s.id));
      setSelectedIds((prev) => prev.filter((id) => validSet.has(id)));
    } finally {
      setLoading(false);
    }
  }

  const allStudentsSelected = students.length > 0 && students.every((s) => selectedIds.includes(s.id));

  function toggleStudentSelect(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAllStudents() {
    if (allStudentsSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(students.map((s) => s.id));
    }
  }

  async function handleBulkDeleteStudents() {
    if (!selectedIds.length) return;
    if (
      !window.confirm(
        `Yakin ingin menghapus ${selectedIds.length} siswa terpilih secara massal? Seluruh sesi ujian dan log pelanggaran milik siswa tersebut juga akan terhapus.`
      )
    )
      return;
    setBulkDeleting(true);
    setFeedback(null);
    try {
      const res = await apiRequest('/api/admin/students/bulk-delete', {
        method: 'POST',
        tokenType: 'admin',
        body: { ids: selectedIds },
      });
      setSelectedIds([]);
      setFeedback({ type: 'ok', text: res.message || `${res.deleted} siswa terpilih berhasil dihapus.` });
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setBulkDeleting(false);
    }
  }

  useEffect(() => {
    load();
  }, [classFilter, statusFilter]);

  function openBlockModalSingle(s) {
    setBlockModal({
      mode: 'single',
      student: s,
      reason: s.block_reason || 'Tidak diikutkan pada jadwal ujian ini',
    });
  }

  function openBlockModalBulk() {
    if (!selectedIds.length) return;
    setBlockModal({
      mode: 'bulk',
      ids: [...selectedIds],
      reason: 'Tidak diikutkan pada jadwal ujian ini',
    });
  }

  async function handleConfirmBlock(e) {
    e.preventDefault();
    if (!blockModal) return;
    setBulkBlocking(true);
    setFeedback(null);
    try {
      const reason = String(blockModal.reason || '').trim() || 'Tidak diikutkan ujian oleh Admin/Panitia Ujian.';
      if (blockModal.mode === 'single') {
        const res = await apiRequest(`/api/admin/students/${blockModal.student.id}/toggle-block`, {
          method: 'POST',
          tokenType: 'admin',
          body: { blocked: true, reason },
        });
        setFeedback({ type: 'ok', text: res.message || 'Siswa berhasil diblokir dari ujian.' });
      } else {
        const res = await apiRequest('/api/admin/students/bulk-block', {
          method: 'POST',
          tokenType: 'admin',
          body: { ids: blockModal.ids, blocked: true, reason },
        });
        setSelectedIds([]);
        setFeedback({ type: 'ok', text: res.message || `${res.updated} siswa berhasil diblokir dari ujian.` });
      }
      setBlockModal(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setBulkBlocking(false);
    }
  }

  async function handleUnblockSingle(s) {
    if (!window.confirm(`Buka blokir ujian untuk "${s.full_name}" (${s.nisn}) agar bisa ikut ujian kembali?`)) return;
    setFeedback(null);
    try {
      const res = await apiRequest(`/api/admin/students/${s.id}/toggle-block`, {
        method: 'POST',
        tokenType: 'admin',
        body: { blocked: false },
      });
      setFeedback({ type: 'ok', text: res.message || 'Blokir siswa berhasil dibuka.' });
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleBulkUnblockStudents() {
    if (!selectedIds.length) return;
    if (!window.confirm(`Buka blokir ujian untuk ${selectedIds.length} siswa terpilih agar dapat mengikuti ujian?`)) return;
    setBulkBlocking(true);
    setFeedback(null);
    try {
      const res = await apiRequest('/api/admin/students/bulk-block', {
        method: 'POST',
        tokenType: 'admin',
        body: { ids: selectedIds, blocked: false },
      });
      setSelectedIds([]);
      setFeedback({ type: 'ok', text: res.message || `Blokir dibuka untuk ${res.updated} siswa.` });
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setBulkBlocking(false);
    }
  }

  function openCreate() {
    setEditing(null);
    setForm({
      nisn: '',
      full_name: '',
      class_id: classes[0]?.id ? String(classes[0].id) : '',
      gender: 'L',
      photo_url: '',
      is_active: true,
      is_blocked_exam: false,
      block_reason: '',
    });
    setModalOpen(true);
  }

  function openEdit(s) {
    setEditing(s);
    setForm({
      nisn: s.nisn,
      full_name: s.full_name,
      class_id: String(s.class_id),
      gender: s.gender || 'L',
      photo_url: s.photo_url || '',
      is_active: Boolean(s.is_active),
      is_blocked_exam: Boolean(s.is_blocked_exam),
      block_reason: s.block_reason || '',
    });
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    setFeedback(null);
    try {
      if (editing) {
        await apiRequest(`/api/admin/students/${editing.id}`, {
          method: 'PUT',
          tokenType: 'admin',
          body: { ...form, class_id: Number(form.class_id) },
        });
        setFeedback({ type: 'ok', text: 'Data siswa berhasil diperbarui.' });
      } else {
        await apiRequest('/api/admin/students', {
          method: 'POST',
          tokenType: 'admin',
          body: { ...form, class_id: Number(form.class_id) },
        });
        setFeedback({ type: 'ok', text: 'Siswa baru berhasil ditambahkan.' });
      }
      setModalOpen(false);
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleDelete(s) {
    if (!window.confirm(`Hapus siswa "${s.full_name}" (NISN: ${s.nisn})?`)) return;
    try {
      await apiRequest(`/api/admin/students/${s.id}`, { method: 'DELETE', tokenType: 'admin' });
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleResetLock(s) {
    if (
      !window.confirm(
        `Reset & buka kunci akun "${s.full_name}" (${s.nisn})? Soal ujian yang terkunci akan direset agar siswa dapat login dan mengerjakan ulang.`
      )
    )
      return;
    setFeedback(null);
    try {
      const res = await apiRequest(`/api/admin/students/${s.id}/reset-lock`, {
        method: 'POST',
        tokenType: 'admin',
      });
      setFeedback({ type: 'ok', text: res.message || 'Akun berhasil dibuka kuncinya & direset.' });
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    }
  }

  async function handleImportExcel(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await apiRequest('/api/admin/students/import', {
        method: 'POST',
        tokenType: 'admin',
        body: fd,
        isFormData: true,
      });
      setFeedback({
        type: 'ok',
        text: `Import Excel selesai: ${res.inserted} siswa ditambahkan, ${res.updated} diperbarui.${
          res.errors?.length ? ` (${res.errors.length} baris dilewati)` : ''
        }`,
      });
      await load();
      onDataChanged?.();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      e.target.value = '';
    }
  }

  function downloadFile(url) {
    const token = getAdminToken();
    const sep = url.includes('?') ? '&' : '?';
    window.open(`${url}${sep}token=${encodeURIComponent(token)}`, '_blank');
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white">Manajemen Siswa</h2>
          <p className="text-xs text-slate-400">Kelola data peserta ujian, import/export Excel, dan pengelompokan kelas.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleImportExcel}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => downloadFile('/api/admin/students/template')}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 border border-slate-700 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            <span>Template Excel</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 border border-emerald-500/40 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Excel</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadFile(`/api/admin/students/export${classFilter ? `?class_id=${classFilter}` : ''}`)
            }
            className="px-3 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 border border-blue-500/40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0 || bulkDeleting}
            onClick={handleBulkDeleteStudents}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition ${
              selectedIds.length > 0
                ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-500 shadow-lg cursor-pointer'
                : 'bg-slate-900/70 text-slate-500 border-slate-800 cursor-not-allowed'
            }`}
            title="Centang beberapa siswa pada tabel untuk menghapus banyak sekaligus"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Hapus Terpilih ({selectedIds.length})</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Siswa</span>
          </button>
        </div>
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

      {/* Search & Filter */}
      <div className="glass-card rounded-2xl p-3.5 flex flex-wrap items-center gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load();
          }}
          className="flex-1 min-w-[220px] relative"
        >
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari berdasarkan Nama Lengkap atau NISN..."
            className="w-full pl-9 pr-20 py-2 rounded-xl bg-slate-900/90 border border-slate-700 text-xs sm:text-sm text-white focus:outline-none focus:border-cyan-400"
          />
          <button
            type="submit"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
          >
            Cari
          </button>
        </form>

        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-slate-900/90 border border-slate-700 text-xs sm:text-sm text-white focus:outline-none focus:border-cyan-400"
        >
          <option value="">Semua Kelas</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.student_count} siswa)
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl bg-slate-900/90 border border-slate-700 text-xs sm:text-sm text-white focus:outline-none focus:border-cyan-400"
        >
          <option value="all">Semua Status</option>
          <option value="active">Aktif (Boleh Ujian)</option>
          <option value="blocked">Diblokir / Tidak Ikut Ujian</option>
          <option value="locked_violation">Terkunci Pelanggaran</option>
          <option value="inactive">Nonaktif</option>
        </select>
      </div>

      {/* Bulk Selection Action Bar */}
      {selectedIds.length > 0 && (
        <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-amber-100 font-semibold">
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/30 border border-amber-400/50 font-mono-timer font-bold">
              {selectedIds.length}
            </span>
            <span>siswa dipilih dari {students.length} data tampil</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!allStudentsSelected && (
              <button
                type="button"
                onClick={toggleSelectAllStudents}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Pilih Semua ({students.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
            >
              Batal Pilih
            </button>
            <button
              type="button"
              disabled={bulkBlocking}
              onClick={openBlockModalBulk}
              className="px-3.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-60"
              title="Kunci / blokir semua siswa terpilih agar tidak dapat mengikuti ujian"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Kunci Ujian ({selectedIds.length})</span>
            </button>
            <button
              type="button"
              disabled={bulkBlocking}
              onClick={handleBulkUnblockStudents}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-60"
              title="Buka kunci ujian untuk semua siswa terpilih"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Buka Kunci ({selectedIds.length})</span>
            </button>
            <button
              type="button"
              disabled={bulkDeleting}
              onClick={handleBulkDeleteStudents}
              className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg cursor-pointer disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{bulkDeleting ? 'Menghapus...' : `Hapus Terpilih (${selectedIds.length})`}</span>
            </button>
          </div>
        </div>
      )}

      {/* Table (Scrollable Multi-Select List) */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-900/60 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
          <span>
            Menampilkan <strong className="text-white">{students.length}</strong> siswa — centang kotak di sebelah kiri
            untuk <strong className="text-purple-300">blokir/buka blokir</strong> atau{' '}
            <strong className="text-rose-300">hapus banyak</strong> sekaligus.
          </span>
          {students.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAllStudents}
              className="text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer"
            >
              {allStudentsSelected ? 'Batal Pilih Semua' : 'Pilih Semua'}
            </button>
          )}
        </div>
        <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur text-slate-400 text-[11px] uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="px-3 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={allStudentsSelected}
                    onChange={toggleSelectAllStudents}
                    aria-label="Pilih semua siswa"
                    className="w-4 h-4 rounded accent-cyan-500 cursor-pointer"
                  />
                </th>
                <th className="px-4 py-3">NISN</th>
                <th className="px-4 py-3">Nama Lengkap</th>
                <th className="px-4 py-3">Kelas</th>
                <th className="px-4 py-3">L/P</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    Memuat data siswa...
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    Tidak ada data siswa yang cocok.
                  </td>
                </tr>
              ) : (
                students.map((s) => {
                  const isChecked = selectedIds.includes(s.id);
                  return (
                    <tr
                      key={s.id}
                      className={`hover:bg-slate-800/30 transition ${isChecked ? 'bg-cyan-500/10' : ''}`}
                    >
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleStudentSelect(s.id)}
                          aria-label={`Pilih ${s.full_name}`}
                          className="w-4 h-4 rounded accent-cyan-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3 font-mono-timer text-cyan-300 font-semibold">{s.nisn}</td>
                      <td className="px-4 py-3 font-semibold text-white">{s.full_name}</td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30">
                          {s.class_name}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{s.gender}</td>
                      <td className="px-4 py-3">
                        <div className="space-y-1">
                          {s.is_blocked_exam ? (
                            <>
                              <span
                                title={s.block_reason || 'Dikunci dari ujian oleh Admin'}
                                className="px-2 py-0.5 rounded-full text-[11px] font-bold border bg-purple-500/20 text-purple-200 border-purple-500/50 inline-flex items-center gap-1"
                              >
                                <Ban className="w-3 h-3" />
                                <span>DIKUNCI (TIDAK IKUT UJIAN)</span>
                              </span>
                              {s.block_reason && (
                                <p className="text-[10px] text-purple-300/90 max-w-[200px] truncate" title={s.block_reason}>
                                  {s.block_reason}
                                </p>
                              )}
                            </>
                          ) : s.is_locked_violation ? (
                            <span
                              title={s.lock_reason || 'Terkunci akibat pelanggaran maksimal'}
                              className="px-2 py-0.5 rounded-full text-[11px] font-bold border bg-rose-500/20 text-rose-300 border-rose-500/50"
                            >
                              TERKUNCI (PELANGGARAN)
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                s.is_active
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  : 'bg-slate-600/20 text-slate-400 border-slate-600/40'
                              }`}
                            >
                              {s.is_active ? 'Aktif' : 'Nonaktif'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        {s.is_blocked_exam ? (
                          <button
                            type="button"
                            onClick={() => handleUnblockSingle(s)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 text-emerald-200 border border-emerald-500/45 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            title="Buka kunci agar siswa bisa ikut ujian lagi"
                          >
                            <Unlock className="w-3 h-3" />
                            <span>Buka Kunci</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openBlockModalSingle(s)}
                            className="px-2.5 py-1 rounded-lg bg-purple-600/25 hover:bg-purple-600/40 text-purple-200 border border-purple-500/45 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            title="Kunci / blokir siswa agar tidak bisa mengikuti ujian"
                          >
                            <Lock className="w-3 h-3" />
                            <span>Kunci Ujian</span>
                          </button>
                        )}
                        {s.is_locked_violation && (
                          <button
                            type="button"
                            onClick={() => handleResetLock(s)}
                            className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/40 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            title="Reset soal & buka kunci akun siswa"
                          >
                            <Unlock className="w-3 h-3" />
                            <span>Reset Kunci</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                          title="Edit siswa"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-rose-400 cursor-pointer"
                          title="Hapus siswa"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit Modal */}
      {modalOpen && (
        <Modal title={editing ? 'Edit Data Siswa' : 'Tambah Siswa Baru'} onClose={() => setModalOpen(false)}>
          <form onSubmit={handleSave} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">NISN *</label>
              <input
                type="text"
                required
                value={form.nisn}
                onChange={(e) => setForm({ ...form, nisn: e.target.value })}
                placeholder="0081234599"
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
                placeholder="Nama lengkap sesuai rapor"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Kelas *</label>
                <select
                  required
                  value={form.class_id}
                  onChange={(e) => setForm({ ...form, class_id: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                >
                  <option value="">Pilih Kelas</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Jenis Kelamin</label>
                <select
                  value={form.gender}
                  onChange={(e) => setForm({ ...form, gender: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                >
                  <option value="L">Laki-laki (L)</option>
                  <option value="P">Perempuan (P)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">URL Foto Siswa (Opsional)</label>
              <input
                type="url"
                value={form.photo_url}
                onChange={(e) => setForm({ ...form, photo_url: e.target.value })}
                placeholder="https://..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                className="accent-cyan-500"
              />
              <span>Akun siswa aktif (diizinkan login ujian)</span>
            </label>
            <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/30 space-y-2.5">
              <label className="flex items-center gap-2 text-xs font-bold text-purple-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_blocked_exam}
                  onChange={(e) => setForm({ ...form, is_blocked_exam: e.target.checked })}
                  className="accent-purple-500"
                />
                <span>Blokir / Kunci Siswa dari Ujian (Tidak Diikutkan Ujian)</span>
              </label>
              {form.is_blocked_exam && (
                <div>
                  <label className="block text-[11px] text-purple-200/80 mb-1">Alasan Blokir (ditampilkan ke siswa saat login)</label>
                  <input
                    type="text"
                    value={form.block_reason}
                    onChange={(e) => setForm({ ...form, block_reason: e.target.value })}
                    placeholder="Contoh: Belum menyelesaikan administrasi / Tidak diikutkan ujian ini"
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-purple-500/40 text-white text-xs"
                  />
                </div>
              )}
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
                Simpan
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Block / Lock Student from Exam Modal */}
      {blockModal && (
        <Modal
          title={
            blockModal.mode === 'single'
              ? 'Blokir / Kunci Siswa dari Ujian'
              : `Blokir Massal (${blockModal.ids.length} Siswa)`
          }
          onClose={() => setBlockModal(null)}
        >
          <form onSubmit={handleConfirmBlock} className="space-y-4">
            <div className="p-3 rounded-xl bg-purple-500/15 border border-purple-500/40 text-xs text-purple-100 leading-relaxed">
              {blockModal.mode === 'single' ? (
                <>
                  Siswa <strong className="text-white">{blockModal.student.full_name}</strong> (
                  <span className="font-mono-timer">{blockModal.student.nisn}</span>) akan dikunci sehingga{' '}
                  <strong>tidak dapat login maupun mengikuti ujian</strong> sampai Anda menekan tombol{' '}
                  <strong>Buka Blokir</strong>. Jika siswa sedang berada di ruang ujian, sesinya akan otomatis dihentikan.
                </>
              ) : (
                <>
                  Sebanyak <strong className="text-white">{blockModal.ids.length} siswa terpilih</strong> akan diblokir /
                  dikunci sekaligus agar <strong>tidak dapat login maupun mengikuti ujian</strong> sampai blokir dibuka.
                </>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Alasan Blokir (akan tampil di layar login siswa)
              </label>
              <input
                type="text"
                required
                value={blockModal.reason}
                onChange={(e) => setBlockModal({ ...blockModal, reason: e.target.value })}
                placeholder="Tuliskan alasan pemblokiran..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {BLOCK_REASON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setBlockModal({ ...blockModal, reason: preset })}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-purple-600/30 text-slate-300 hover:text-purple-200 border border-slate-700 text-[11px] cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBlockModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={bulkBlocking}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {bulkBlocking
                    ? 'Memproses...'
                    : blockModal.mode === 'single'
                    ? 'Blokir & Kunci Siswa'
                    : `Blokir ${blockModal.ids.length} Siswa`}
                </span>
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ==================== C. MANAJEMEN KELAS ====================
export function ClassesTab({ classes, onRefresh }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: '', grade_level: 'X', homeroom_teacher: '', academic_year: '2026/2027' });
  const [viewingClass, setViewingClass] = useState(null);
  const [classStudents, setClassStudents] = useState([]);
  const [err, setErr] = useState('');

  async function handleSave(e) {
    e.preventDefault();
    setErr('');
    try {
      if (editing) {
        await apiRequest(`/api/admin/classes/${editing.id}`, { method: 'PUT', tokenType: 'admin', body: form });
      } else {
        await apiRequest('/api/admin/classes', { method: 'POST', tokenType: 'admin', body: form });
      }
      setModalOpen(false);
      onRefresh();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function handleDelete(c) {
    if (!window.confirm(`Hapus kelas "${c.name}"?`)) return;
    setErr('');
    try {
      await apiRequest(`/api/admin/classes/${c.id}`, { method: 'DELETE', tokenType: 'admin' });
      onRefresh();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function viewStudents(c) {
    const res = await apiRequest(`/api/admin/classes/${c.id}/students`, { tokenType: 'admin' });
    setViewingClass(res.class);
    setClassStudents(res.students || []);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white">Manajemen Kelas</h2>
          <p className="text-xs text-slate-400">Kelola rombongan belajar dan lihat daftar siswa di setiap kelas.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setForm({ name: '', grade_level: 'X', homeroom_teacher: '', academic_year: '2026/2027' });
            setModalOpen(true);
          }}
          className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah Kelas</span>
        </button>
      </div>

      {err && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">{err}</div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {classes.map((c) => (
          <div key={c.id} className="glass-card rounded-2xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px] font-bold">
                  Tingkat {c.grade_level} &bull; {c.academic_year}
                </span>
                <h3 className="text-lg font-extrabold text-white mt-1">{c.name}</h3>
                <p className="text-xs text-slate-400">Wali Kelas: {c.homeroom_teacher || '-'}</p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(c);
                    setForm({
                      name: c.name,
                      grade_level: c.grade_level,
                      homeroom_teacher: c.homeroom_teacher || '',
                      academic_year: c.academic_year || '2026/2027',
                    });
                    setModalOpen(true);
                  }}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(c)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
              <span className="text-xs text-slate-300 inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-cyan-400" />
                <strong>{c.student_count}</strong> Siswa Terdaftar
              </span>
              <button
                type="button"
                onClick={() => viewStudents(c)}
                className="text-xs text-cyan-400 hover:text-cyan-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Lihat Siswa</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      {modalOpen && (
        <Modal title={editing ? 'Edit Kelas' : 'Tambah Kelas Baru'} onClose={() => setModalOpen(false)}>
          <form onSubmit={handleSave} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Nama Kelas *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Contoh: XII MIPA 2"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Tingkat *</label>
                <select
                  value={form.grade_level}
                  onChange={(e) => setForm({ ...form, grade_level: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                >
                  <option value="X">Kelas X</option>
                  <option value="XI">Kelas XI</option>
                  <option value="XII">Kelas XII</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Tahun Ajaran</label>
                <input
                  type="text"
                  value={form.academic_year}
                  onChange={(e) => setForm({ ...form, academic_year: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Wali Kelas</label>
              <input
                type="text"
                value={form.homeroom_teacher}
                onChange={(e) => setForm({ ...form, homeroom_teacher: e.target.value })}
                placeholder="Nama wali kelas"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer">
                Simpan
              </button>
            </div>
          </form>
        </Modal>
      )}

      {viewingClass && (
        <Modal title={`Daftar Siswa — ${viewingClass.name}`} onClose={() => setViewingClass(null)}>
          {classStudents.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">Belum ada siswa terdaftar di kelas ini.</p>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-800 text-xs">
              {classStudents.map((st, idx) => (
                <div key={st.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-slate-500 mr-2">{idx + 1}.</span>
                    <span className="font-semibold text-white">{st.full_name}</span>
                  </div>
                  <span className="font-mono-timer text-cyan-300">{st.nisn}</span>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

// ==================== D. MANAJEMEN GURU ====================
export function TeachersTab({ teachers, onRefresh }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ nip: '', full_name: '', email: '', phone: '' });
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [err, setErr] = useState('');

  const filteredTeachers = teachers.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.full_name || '').toLowerCase().includes(q) ||
      String(t.nip || '').toLowerCase().includes(q) ||
      String(t.email || '').toLowerCase().includes(q)
    );
  });

  const allTeachersSelected =
    filteredTeachers.length > 0 && filteredTeachers.every((t) => selectedIds.includes(t.id));

  function toggleTeacherSelect(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAllTeachers() {
    if (allTeachersSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredTeachers.map((t) => t.id));
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setErr('');
    setFeedback(null);
    try {
      if (editing) {
        await apiRequest(`/api/admin/teachers/${editing.id}`, { method: 'PUT', tokenType: 'admin', body: form });
      } else {
        await apiRequest('/api/admin/teachers', { method: 'POST', tokenType: 'admin', body: form });
      }
      setModalOpen(false);
      onRefresh();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function handleDelete(t) {
    if (!window.confirm(`Hapus guru "${t.full_name}"?`)) return;
    setErr('');
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/teachers/${t.id}`, { method: 'DELETE', tokenType: 'admin' });
      setSelectedIds((prev) => prev.filter((id) => id !== t.id));
      onRefresh();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function handleBulkDeleteTeachers() {
    if (!selectedIds.length) return;
    if (
      !window.confirm(
        `Yakin ingin menghapus ${selectedIds.length} guru terpilih secara massal? (Guru yang masih terhubung dengan jadwal ujian akan dilewati otomatis.)`
      )
    )
      return;
    setBulkDeleting(true);
    setErr('');
    setFeedback(null);
    try {
      const res = await apiRequest('/api/admin/teachers/bulk-delete', {
        method: 'POST',
        tokenType: 'admin',
        body: { ids: selectedIds },
      });
      setSelectedIds([]);
      setFeedback({
        type: res.skipped > 0 ? 'warn' : 'ok',
        text: res.message || `${res.deleted} guru berhasil dihapus.`,
      });
      onRefresh();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBulkDeleting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white">Manajemen Guru</h2>
          <p className="text-xs text-slate-400">Kelola data guru pengampu mata pelajaran ujian (mendukung hapus banyak sekaligus).</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={selectedIds.length === 0 || bulkDeleting}
            onClick={handleBulkDeleteTeachers}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition ${
              selectedIds.length > 0
                ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-500 shadow-lg cursor-pointer'
                : 'bg-slate-900/70 text-slate-500 border-slate-800 cursor-not-allowed'
            }`}
            title="Centang beberapa guru pada tabel untuk menghapus banyak sekaligus"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Hapus Terpilih ({selectedIds.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({ nip: '', full_name: '', email: '', phone: '' });
              setModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Guru</span>
          </button>
        </div>
      </div>

      {err && <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">{err}</div>}
      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
          }`}
        >
          {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Search Teachers */}
      <div className="glass-card rounded-2xl p-3.5 relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-6 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari guru berdasarkan Nama Lengkap, NIP, atau Email..."
          className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-900/90 border border-slate-700 text-xs sm:text-sm text-white focus:outline-none focus:border-cyan-400"
        />
      </div>

      {/* Bulk Selection Action Bar for Teachers */}
      {selectedIds.length > 0 && (
        <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-rose-100 font-semibold">
            <span className="px-2.5 py-0.5 rounded-full bg-rose-500/30 border border-rose-400/50 font-mono-timer font-bold">
              {selectedIds.length}
            </span>
            <span>guru dipilih dari {filteredTeachers.length} data tampil</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!allTeachersSelected && (
              <button
                type="button"
                onClick={toggleSelectAllTeachers}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Pilih Semua ({filteredTeachers.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
            >
              Batal Pilih
            </button>
            <button
              type="button"
              disabled={bulkDeleting}
              onClick={handleBulkDeleteTeachers}
              className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg cursor-pointer disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{bulkDeleting ? 'Menghapus...' : `Hapus Terpilih (${selectedIds.length})`}</span>
            </button>
          </div>
        </div>
      )}

      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-900/60 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
          <span>
            Menampilkan <strong className="text-white">{filteredTeachers.length}</strong> guru — centang kotak di
            sebelah kiri untuk menghapus banyak sekaligus.
          </span>
          {filteredTeachers.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAllTeachers}
              className="text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer"
            >
              {allTeachersSelected ? 'Batal Pilih Semua' : 'Pilih Semua'}
            </button>
          )}
        </div>
        <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur text-slate-400 text-[11px] uppercase border-b border-slate-800">
              <tr>
                <th className="px-3 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={allTeachersSelected}
                    onChange={toggleSelectAllTeachers}
                    aria-label="Pilih semua guru"
                    className="w-4 h-4 rounded accent-cyan-500 cursor-pointer"
                  />
                </th>
                <th className="px-4 py-3">NIP</th>
                <th className="px-4 py-3">Nama Lengkap</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Telepon</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredTeachers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Tidak ada data guru yang cocok.
                  </td>
                </tr>
              ) : (
                filteredTeachers.map((t) => {
                  const isChecked = selectedIds.includes(t.id);
                  return (
                    <tr key={t.id} className={`hover:bg-slate-800/30 transition ${isChecked ? 'bg-cyan-500/10' : ''}`}>
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleTeacherSelect(t.id)}
                          aria-label={`Pilih ${t.full_name}`}
                          className="w-4 h-4 rounded accent-cyan-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3 font-mono-timer text-cyan-300">{t.nip}</td>
                      <td className="px-4 py-3 font-semibold text-white">
                        {t.full_name}
                        {t.exam_count > 0 && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-semibold whitespace-nowrap inline-block">
                            {t.exam_count} ujian
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-300">{t.email || '-'}</td>
                      <td className="px-4 py-3 text-slate-300">{t.phone || '-'}</td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(t);
                            setForm({ nip: t.nip, full_name: t.full_name, email: t.email || '', phone: t.phone || '' });
                            setModalOpen(true);
                          }}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(t)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <Modal title={editing ? 'Edit Data Guru' : 'Tambah Guru Baru'} onClose={() => setModalOpen(false)}>
          <form onSubmit={handleSave} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">NIP *</label>
              <input
                type="text"
                required
                value={form.nip}
                onChange={(e) => setForm({ ...form, nip: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm font-mono-timer"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Nama Lengkap &amp; Gelar *</label>
              <input
                type="text"
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">No. Telepon</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer">
                Simpan
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ==================== E. MANAJEMEN MATA PELAJARAN ====================
export function SubjectsTab({ subjects, onRefresh }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ code: '', name: '', description: '' });
  const [err, setErr] = useState('');

  async function handleSave(e) {
    e.preventDefault();
    setErr('');
    try {
      if (editing) {
        await apiRequest(`/api/admin/subjects/${editing.id}`, { method: 'PUT', tokenType: 'admin', body: form });
      } else {
        await apiRequest('/api/admin/subjects', { method: 'POST', tokenType: 'admin', body: form });
      }
      setModalOpen(false);
      onRefresh();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function handleDelete(s) {
    if (!window.confirm(`Hapus mata pelajaran "${s.name}"?`)) return;
    setErr('');
    try {
      await apiRequest(`/api/admin/subjects/${s.id}`, { method: 'DELETE', tokenType: 'admin' });
      onRefresh();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white">Manajemen Mata Pelajaran</h2>
          <p className="text-xs text-slate-400">Kelola daftar mata pelajaran kurikulum SMA KHAIRUL ULUM.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setForm({ code: '', name: '', description: '' });
            setModalOpen(true);
          }}
          className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah Mapel</span>
        </button>
      </div>

      {err && <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">{err}</div>}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {subjects.map((sub) => (
          <div key={sub.id} className="glass-card rounded-2xl p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-start justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono-timer text-[11px] font-bold">
                  {sub.code}
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(sub);
                      setForm({ code: sub.code, name: sub.name, description: sub.description || '' });
                      setModalOpen(true);
                    }}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(sub)}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <h3 className="text-base font-bold text-white mt-2">{sub.name}</h3>
              <p className="text-xs text-slate-400 mt-1">{sub.description || 'Tidak ada deskripsi.'}</p>
            </div>
            <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-800">
              Digunakan pada <strong className="text-cyan-300">{sub.exam_count}</strong> jadwal ujian
            </div>
          </div>
        ))}
      </div>

      {modalOpen && (
        <Modal title={editing ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran'} onClose={() => setModalOpen(false)}>
          <form onSubmit={handleSave} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Kode Mapel *</label>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="Contoh: BIO-P"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm font-mono-timer uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Nama Mata Pelajaran *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Biologi Peminatan"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Deskripsi</label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer">
                Simpan
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function Modal({ title, onClose, children, maxWidth = 'max-w-lg' }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className={`glass-panel w-full ${maxWidth} rounded-2xl p-5 sm:p-6 shadow-2xl my-auto`}>
        <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-800">
          <h3 className="text-base font-bold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
