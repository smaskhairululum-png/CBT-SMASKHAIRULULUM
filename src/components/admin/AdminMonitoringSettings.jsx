import React, { useEffect, useState, useRef } from 'react';
import {
  CheckCircle2,
  XCircle,
  Unlock,
  RotateCcw,
  RefreshCw,
  Copy,
  Check,
  KeyRound,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Code2,
  Save,
  AlertTriangle,
  Bell,
  Megaphone,
  ChevronDown,
  ChevronUp,
  MonitorOff,
  Image as ImageIcon,
  Upload,
  ListChecks,
  Trash2,
  Database,
  Download,
} from 'lucide-react';
import {
  apiRequest,
  EXAM_STATUS_META,
  formatDateTimeID,
  getAdminToken,
  getViolationExplanation,
  SUBMISSION_STATUS_META,
  VIOLATION_TYPE_LABELS,
} from '../../lib/api';

// ==================== G. MONITORING SESI, BROADCAST & PELANGGARAN ====================
export function MonitoringTab({ exams, refreshSignal }) {
  const [subTab, setSubTab] = useState('sessions');
  const [sessions, setSessions] = useState([]);
  const [violations, setViolations] = useState([]);
  const [verifications, setVerifications] = useState([]);
  const [examFilter, setExamFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [simNisn, setSimNisn] = useState('');
  const [simCode, setSimCode] = useState('');
  const [feedback, setFeedback] = useState('');
  const [selectedSessionIds, setSelectedSessionIds] = useState([]);
  const [selectedViolationIds, setSelectedViolationIds] = useState([]);
  const [bulkResetting, setBulkResetting] = useState(false);

  async function loadAll() {
    const params = new URLSearchParams();
    if (examFilter) params.set('exam_id', examFilter);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (search.trim()) params.set('q', search.trim());

    const [sRes, vRes, verRes] = await Promise.all([
      apiRequest(`/api/admin/sessions?${params.toString()}`, { tokenType: 'admin' }),
      apiRequest('/api/admin/violations', { tokenType: 'admin' }),
      apiRequest('/api/admin/verifications', { tokenType: 'admin' }),
    ]);
    const nextSessions = sRes.sessions || [];
    const nextViolations = vRes.violations || [];
    setSessions(nextSessions);
    setViolations(nextViolations);
    setVerifications(verRes.verifications || []);

    const validSessionSet = new Set(nextSessions.map((s) => s.id));
    setSelectedSessionIds((prev) => prev.filter((id) => validSessionSet.has(id)));
    const validViolationSet = new Set(nextViolations.filter((v) => v.session_id).map((v) => v.id));
    setSelectedViolationIds((prev) => prev.filter((id) => validViolationSet.has(id)));
  }

  useEffect(() => {
    loadAll();
  }, [examFilter, statusFilter, refreshSignal]);

  // Multi-select helpers for Sesi Peserta
  const violatingSessions = sessions.filter(
    (s) => s.status === 'terkunci_pelanggaran' || s.violation_count > 0 || s.is_flagged_risk
  );
  const allSessionsSelected =
    sessions.length > 0 && sessions.every((s) => selectedSessionIds.includes(s.id));

  function toggleSessionSelect(id) {
    setSelectedSessionIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllSessions() {
    if (allSessionsSelected) {
      setSelectedSessionIds([]);
    } else {
      setSelectedSessionIds(sessions.map((s) => s.id));
    }
  }

  function selectViolatingSessions() {
    setSelectedSessionIds(violatingSessions.map((s) => s.id));
  }

  // Multi-select helpers for Log Pelanggaran
  const resettableViolations = violations.filter((v) => Boolean(v.session_id));
  const activeViolatingLogs = resettableViolations.filter(
    (v) =>
      v.is_locked_violation ||
      v.session_status === 'terkunci_pelanggaran' ||
      v.is_flagged_risk ||
      (v.current_violation_count || 0) > 0
  );
  const allViolationsSelected =
    resettableViolations.length > 0 &&
    resettableViolations.every((v) => selectedViolationIds.includes(v.id));
  const selectedViolationSessionIds = Array.from(
    new Set(
      violations
        .filter((v) => selectedViolationIds.includes(v.id) && v.session_id)
        .map((v) => v.session_id)
    )
  );

  function toggleViolationSelect(id) {
    setSelectedViolationIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllViolations() {
    if (allViolationsSelected) {
      setSelectedViolationIds([]);
    } else {
      setSelectedViolationIds(resettableViolations.map((v) => v.id));
    }
  }

  function selectActiveViolatingLogs() {
    setSelectedViolationIds(activeViolatingLogs.map((v) => v.id));
  }

  async function handleBulkReset(sessionIds, mode = 'unlock_violation') {
    const uniqueIds = Array.from(new Set(sessionIds.filter(Boolean)));
    if (!uniqueIds.length) return;
    const confirmMsg =
      mode === 'delete_session'
        ? `Reset TOTAL ${uniqueIds.length} sesi siswa terpilih? Semua sesi tersebut akan dihapus, akun dibuka kembali, dan siswa dapat mengulang ujian dari awal.`
        : `Reset pelanggaran & buka kunci akun untuk ${uniqueIds.length} siswa terpilih? Pelanggaran direset ke 0, kunci perangkat/akun dibuka, dan siswa siap login ulang.`;
    if (!window.confirm(confirmMsg)) return;

    setBulkResetting(true);
    setFeedback('');
    try {
      const res = await apiRequest('/api/admin/sessions/bulk-reset', {
        method: 'POST',
        tokenType: 'admin',
        body: { session_ids: uniqueIds, mode },
      });
      setFeedback(res.message || `${uniqueIds.length} sesi siswa berhasil direset.`);
      setSelectedSessionIds([]);
      setSelectedViolationIds([]);
      await loadAll();
    } catch (err) {
      setFeedback('Gagal reset massal: ' + err.message);
    } finally {
      setBulkResetting(false);
    }
  }

  async function runSessionAction(id, action, confirmText, body = {}) {
    if (confirmText && !window.confirm(confirmText)) return;
    setFeedback('');
    try {
      if (action === 'reset') {
        await apiRequest(`/api/admin/sessions/${id}`, { method: 'DELETE', tokenType: 'admin' });
        setFeedback('Sesi ujian siswa berhasil direset.');
      } else {
        const res = await apiRequest(`/api/admin/sessions/${id}/${action}`, {
          method: 'POST',
          tokenType: 'admin',
          body,
        });
        setFeedback(
          res.message ||
            (action === 'verify'
              ? 'Sesi berhasil ditandai SELESAI.'
              : action === 'unlock-device'
              ? 'Kunci perangkat dibuka. Siswa dapat login dari perangkat pengganti.'
              : action === 'unlock-violation'
              ? 'Kunci pelanggaran dibuka. Siswa dapat melanjutkan ujian.'
              : 'Sesi ujian dibatalkan.')
        );
      }
      await loadAll();
    } catch (err) {
      setFeedback('Gagal: ' + err.message);
    }
  }

  async function handleSendDirectWarning(s) {
    const msg = window.prompt(
      `Kirim notifikasi peringatan langsung ke layar ${s.student_name}:`,
      'Peringatan dari Pengawas: Harap fokus mengerjakan soal, jangan berpindah tab atau menggunakan split-screen.'
    );
    if (!msg) return;
    await runSessionAction(s.id, 'warn', null, { message: msg });
  }

  async function handleBroadcast(e) {
    e.preventDefault();
    if (!broadcastMsg.trim()) return;
    setFeedback('');
    try {
      const res = await apiRequest('/api/admin/broadcast-notice', {
        method: 'POST',
        tokenType: 'admin',
        body: { message: broadcastMsg.trim() },
      });
      setFeedback(res.message || 'Pengumuman berhasil dikirim.');
      setBroadcastMsg('');
    } catch (err) {
      setFeedback('Gagal mengirim pengumuman: ' + err.message);
    }
  }

  async function handleSimulateWebhook(e) {
    e.preventDefault();
    setFeedback('');
    try {
      const res = await apiRequest('/api/admin/webhook/simulate', {
        method: 'POST',
        tokenType: 'admin',
        body: { nisn: simNisn.trim(), exam_code: simCode.trim() },
      });
      setFeedback(`Simulasi Webhook (${res.match_status}): ${res.notes}`);
      setSimNisn('');
      await loadAll();
    } catch (err) {
      setFeedback('Error simulasi: ' + err.message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-white">Monitoring Real-time, Notifikasi &amp; Pelanggaran</h2>
          <p className="text-xs text-slate-400">
            Pantau peserta aktif, kirim peringatan langsung ke layar siswa, dan tinjau seluruh catatan pelanggaran keamanan.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 border border-slate-700 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
          <span>Muat Ulang</span>
        </button>
      </div>

      {/* Live Proctor Broadcast Bar */}
      <form onSubmit={handleBroadcast} className="glass-card rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5 border-cyan-500/25">
        <div className="flex items-center gap-2 text-xs font-bold text-cyan-300 shrink-0">
          <Megaphone className="w-4 h-4" />
          <span>Broadcast ke Peserta Aktif:</span>
        </div>
        <input
          type="text"
          value={broadcastMsg}
          onChange={(e) => setBroadcastMsg(e.target.value)}
          placeholder="Contoh: Waktu tersisa 10 menit lagi, pastikan seluruh jawaban sudah dikirim..."
          className="flex-1 min-w-[220px] px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-400"
        />
        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Kirim Notifikasi</span>
        </button>
      </form>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'sessions', label: `Sesi Peserta (${sessions.length})` },
          { id: 'violations', label: `Log Pelanggaran (${violations.length})` },
          { id: 'verifications', label: `Log Webhook Opsional (${verifications.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
              subTab === t.id
                ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 text-xs">{feedback}</div>
      )}

      {subTab === 'sessions' && (
        <>
          <div className="glass-card rounded-2xl p-3 flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadAll()}
              placeholder="Cari nama siswa / NISN / kode ujian..."
              className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            />
            <select
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            >
              <option value="">Semua Ujian</option>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.exam_code} — {ex.title}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            >
              <option value="all">Semua Status</option>
              {Object.entries(EXAM_STATUS_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={loadAll}
              className="px-3 py-2 rounded-xl bg-cyan-600 text-white text-xs font-bold cursor-pointer"
            >
              Filter
            </button>
          </div>

          {/* Toolbar List Pilih Banyak & Reset Banyak — Sesi Peserta */}
          <div className="glass-card rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5 border border-amber-500/25">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-200 mr-1">
                <ListChecks className="w-4 h-4 text-amber-400" />
                <span>Pilih Banyak:</span>
              </span>
              <button
                type="button"
                disabled={sessions.length === 0}
                onClick={toggleSelectAllSessions}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-[11px] font-semibold border border-slate-700 cursor-pointer"
              >
                {allSessionsSelected ? 'Batal Pilih Semua' : `Pilih Semua (${sessions.length})`}
              </button>
              <button
                type="button"
                disabled={violatingSessions.length === 0}
                onClick={selectViolatingSessions}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 disabled:opacity-40 text-amber-200 text-[11px] font-semibold border border-amber-500/40 cursor-pointer"
              >
                Pilih yang Melanggar / Terkunci ({violatingSessions.length})
              </button>
              {selectedSessionIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedSessionIds([])}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white text-[11px] font-semibold border border-slate-700 cursor-pointer"
                >
                  Kosongkan Pilihan
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-slate-300 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">
                Terpilih: <strong className="text-amber-300">{selectedSessionIds.length}</strong> sesi
              </span>
              <button
                type="button"
                disabled={selectedSessionIds.length === 0 || bulkResetting}
                onClick={() => handleBulkReset(selectedSessionIds, 'unlock_violation')}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                title="Reset pelanggaran, buka kunci akun/perangkat, dan reset soal untuk semua siswa terpilih"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>
                  {bulkResetting ? 'Mereset...' : `Reset Banyak Siswa (${selectedSessionIds.length})`}
                </span>
              </button>
              <button
                type="button"
                disabled={selectedSessionIds.length === 0 || bulkResetting}
                onClick={() => handleBulkReset(selectedSessionIds, 'delete_session')}
                className="px-3 py-1.5 rounded-xl bg-rose-600/80 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                title="Hapus total sesi ujian & buka kunci akun untuk semua siswa terpilih"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset Total Sesi ({selectedSessionIds.length})</span>
              </button>
            </div>
          </div>

          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900/90 text-slate-400 text-[11px] uppercase border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allSessionsSelected}
                        disabled={sessions.length === 0}
                        onChange={toggleSelectAllSessions}
                        aria-label="Pilih semua sesi peserta"
                        className="w-4 h-4 rounded accent-amber-400 cursor-pointer"
                      />
                    </th>
                    <th className="px-4 py-3">Siswa</th>
                    <th className="px-4 py-3">Ujian</th>
                    <th className="px-4 py-3">Status Ujian</th>
                    <th className="px-4 py-3">Status Kirim</th>
                    <th className="px-4 py-3">Pelanggaran</th>
                    <th className="px-4 py-3">Aktivitas Terakhir</th>
                    <th className="px-4 py-3 text-right">Kontrol Admin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {sessions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        Belum ada sesi peserta ujian tercatat.
                      </td>
                    </tr>
                  ) : (
                    sessions.map((s) => {
                      const st = EXAM_STATUS_META[s.status] || EXAM_STATUS_META.belum_dimulai;
                      const sub = SUBMISSION_STATUS_META[s.submission_status] || SUBMISSION_STATUS_META.belum_mengirim;
                      const isChecked = selectedSessionIds.includes(s.id);
                      return (
                        <tr
                          key={s.id}
                          className={`hover:bg-slate-800/30 ${
                            isChecked
                              ? 'bg-amber-500/10'
                              : s.is_flagged_risk
                              ? 'bg-rose-950/20'
                              : ''
                          }`}
                        >
                          <td className="px-3 py-3 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSessionSelect(s.id)}
                              aria-label={`Pilih sesi ${s.student_name}`}
                              className="w-4 h-4 rounded accent-amber-400 cursor-pointer"
                            />
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-bold text-white">{s.student_name}</p>
                            <p className="text-[11px] text-slate-400 font-mono-timer">
                              {s.nisn} &bull; {s.class_name}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-200">{s.exam_code}</p>
                            <p className="text-[11px] text-slate-400 truncate max-w-[180px]">{s.subject_name}</p>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${sub.cls}`}>
                              {sub.label}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`font-mono-timer font-bold ${
                                s.is_flagged_risk
                                  ? 'text-rose-400'
                                  : s.violation_count > 0
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                              }`}
                            >
                              {s.violation_count}/{s.max_violations}
                            </span>
                            {s.is_flagged_risk && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold">
                                BERISIKO
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-400">{formatDateTimeID(s.last_heartbeat_at)}</td>
                          <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                            {s.status === 'sedang_berlangsung' && (
                              <button
                                type="button"
                                onClick={() => handleSendDirectWarning(s)}
                                title="Kirim Peringatan Langsung ke Layar Siswa"
                                className="p-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/40 text-cyan-300 cursor-pointer"
                              >
                                <Bell className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {(s.status === 'terkunci_pelanggaran' || s.violation_count > 0 || s.is_flagged_risk) && (
                              <button
                                type="button"
                                onClick={() =>
                                  runSessionAction(
                                    s.id,
                                    'unlock-violation',
                                    `Reset pelanggaran & buka kunci akun ${s.student_name}? Sesi & soal siswa akan direset sehingga siswa dapat login kembali dari awal.`
                                  )
                                }
                                title="Reset Siswa yang Melanggar (Buka Kunci Akun & Reset Soal)"
                                className="px-2 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/40 text-amber-200 border border-amber-500/40 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Reset Siswa</span>
                              </button>
                            )}
                            {s.status !== 'selesai' && (
                              <button
                                type="button"
                                onClick={() =>
                                  runSessionAction(
                                    s.id,
                                    'verify',
                                    `Tandai sesi ${s.student_name} sebagai SELESAI?`
                                  )
                                }
                                title="Tandai Selesai"
                                className="p-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-300 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                runSessionAction(
                                  s.id,
                                  'unlock-device',
                                  `Buka kunci perangkat untuk ${s.student_name} agar bisa pindah ke perangkat pengganti?`
                                )
                              }
                              title="Buka Kunci Perangkat"
                              className="p-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/40 text-amber-300 cursor-pointer"
                            >
                              <Unlock className="w-3.5 h-3.5" />
                            </button>
                            {s.status !== 'dibatalkan_admin' && (
                              <button
                                type="button"
                                onClick={() =>
                                  runSessionAction(s.id, 'cancel', `Batalkan sesi ujian ${s.student_name}?`)
                                }
                                title="Batalkan Sesi"
                                className="p-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                runSessionAction(
                                  s.id,
                                  'reset',
                                  `Reset total sesi ${s.student_name}? Siswa akan diizinkan mengikuti ujian dari awal.`
                                )
                              }
                              title="Reset Sesi (Ujian Ulang)"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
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
        </>
      )}

      {subTab === 'violations' && (
        <div className="space-y-3">
          {/* Toolbar List Pilih Banyak & Reset Banyak — Log Pelanggaran */}
          <div className="glass-card rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5 border border-amber-500/25">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-200 mr-1">
                <ListChecks className="w-4 h-4 text-amber-400" />
                <span>Pilih Banyak:</span>
              </span>
              <button
                type="button"
                disabled={resettableViolations.length === 0}
                onClick={toggleSelectAllViolations}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-[11px] font-semibold border border-slate-700 cursor-pointer"
              >
                {allViolationsSelected
                  ? 'Batal Pilih Semua'
                  : `Pilih Semua (${resettableViolations.length})`}
              </button>
              <button
                type="button"
                disabled={activeViolatingLogs.length === 0}
                onClick={selectActiveViolatingLogs}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 disabled:opacity-40 text-amber-200 text-[11px] font-semibold border border-amber-500/40 cursor-pointer"
              >
                Pilih yang Terkunci / Melanggar ({activeViolatingLogs.length})
              </button>
              {selectedViolationIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedViolationIds([])}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white text-[11px] font-semibold border border-slate-700 cursor-pointer"
                >
                  Kosongkan Pilihan
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-slate-300 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">
                Terpilih: <strong className="text-amber-300">{selectedViolationIds.length}</strong> log (
                <strong className="text-cyan-300">{selectedViolationSessionIds.length}</strong> sesi siswa)
              </span>
              <button
                type="button"
                disabled={selectedViolationSessionIds.length === 0 || bulkResetting}
                onClick={() => handleBulkReset(selectedViolationSessionIds, 'unlock_violation')}
                className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                title="Reset pelanggaran, buka kunci akun & reset soal untuk semua siswa yang dipilih"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>
                  {bulkResetting
                    ? 'Mereset...'
                    : `Reset Banyak Siswa (${selectedViolationSessionIds.length})`}
                </span>
              </button>
            </div>
          </div>

          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900/90 text-slate-400 text-[11px] uppercase border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allViolationsSelected}
                        disabled={resettableViolations.length === 0}
                        onChange={toggleSelectAllViolations}
                        aria-label="Pilih semua log pelanggaran"
                        className="w-4 h-4 rounded accent-amber-400 cursor-pointer"
                      />
                    </th>
                    <th className="px-4 py-3">Waktu Kejadian</th>
                    <th className="px-4 py-3">Siswa</th>
                    <th className="px-4 py-3">Ujian</th>
                    <th className="px-4 py-3">Jenis &amp; Penjelasan Pelanggaran</th>
                    <th className="px-4 py-3">Tingkat</th>
                    <th className="px-4 py-3">Durasi</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {violations.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        Belum ada pelanggaran tercatat.
                      </td>
                    </tr>
                  ) : (
                    violations.map((v) => {
                      const needsReset =
                        v.is_locked_violation ||
                        v.session_status === 'terkunci_pelanggaran' ||
                        v.is_flagged_risk ||
                        (v.current_violation_count || 0) > 0;
                      const isChecked = selectedViolationIds.includes(v.id);
                      return (
                        <tr
                          key={v.id}
                          className={`hover:bg-slate-800/30 ${isChecked ? 'bg-amber-500/10' : ''}`}
                        >
                          <td className="px-3 py-3 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={!v.session_id}
                              onChange={() => toggleViolationSelect(v.id)}
                              aria-label={`Pilih pelanggaran ${v.student_name}`}
                              className="w-4 h-4 rounded accent-amber-400 disabled:opacity-30 cursor-pointer"
                            />
                          </td>
                        <td className="px-4 py-3 text-slate-300 whitespace-nowrap">
                          {formatDateTimeID(v.occurred_at)}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-white">{v.student_name}</p>
                          <p className="text-[11px] text-slate-400 font-mono-timer">
                            {v.nisn} ({v.class_name})
                          </p>
                          {v.is_locked_violation && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[10px] font-bold">
                              AKUN TERKUNCI
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono-timer text-cyan-300 whitespace-nowrap">{v.exam_code}</td>
                        <td className="px-4 py-3 text-slate-200 max-w-md">
                          <p className="font-bold text-white">
                            {VIOLATION_TYPE_LABELS[v.violation_type] || v.violation_type}
                          </p>
                          <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                            {getViolationExplanation(v.violation_type, v.details)}
                          </p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              v.severity === 'peringatan_serius'
                                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                : v.severity === 'peringatan_2'
                                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                            }`}
                          >
                            {v.severity.replace('_', ' ').toUpperCase()}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono-timer text-slate-300 whitespace-nowrap">
                          {v.duration_seconds > 0 ? `${v.duration_seconds} dtk` : '-'}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {v.session_id ? (
                            <button
                              type="button"
                              onClick={() =>
                                runSessionAction(
                                  v.session_id,
                                  'unlock-violation',
                                  `Reset pelanggaran & buka kunci akun ${v.student_name}? Akun akan dibuka kembali dan soal direset dari awal.`
                                )
                              }
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 border cursor-pointer ${
                                needsReset
                                  ? 'bg-amber-500/25 hover:bg-amber-500/40 text-amber-200 border-amber-500/50'
                                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                              }`}
                              title="Reset pelanggaran, buka kunci akun & reset soal siswa"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{needsReset ? 'Reset Siswa' : 'Reset Ulang'}</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500">Sudah direset</span>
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
        </div>
      )}

      {subTab === 'verifications' && (
        <div className="space-y-4">
          <form onSubmit={handleSimulateWebhook} className="glass-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-cyan-300">
              <Send className="w-4 h-4" />
              <span>Simulasi Webhook Google Apps Script (Opsional)</span>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <input
                type="text"
                required
                value={simNisn}
                onChange={(e) => setSimNisn(e.target.value)}
                placeholder="NISN Siswa (misal: 0081234501)"
                className="flex-1 min-w-[180px] px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white font-mono-timer"
              />
              <input
                type="text"
                value={simCode}
                onChange={(e) => setSimCode(e.target.value)}
                placeholder="Kode Ujian (opsional, misal: PAS-MTK-2026)"
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white font-mono-timer uppercase"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
              >
                Kirim Simulasi Webhook
              </button>
            </div>
          </form>

          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900/90 text-slate-400 text-[11px] uppercase border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">Waktu Diterima</th>
                    <th className="px-4 py-3">NISN Diterima</th>
                    <th className="px-4 py-3">Kode Ujian</th>
                    <th className="px-4 py-3">Siswa Cocok</th>
                    <th className="px-4 py-3">Status Cocok</th>
                    <th className="px-4 py-3">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {verifications.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        Belum ada payload webhook (tidak wajib jika menggunakan mode penyelesaian langsung di aplikasi).
                      </td>
                    </tr>
                  ) : (
                    verifications.map((ver) => (
                      <tr key={ver.id} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3 text-slate-300">{formatDateTimeID(ver.received_at)}</td>
                        <td className="px-4 py-3 font-mono-timer text-cyan-300">{ver.nisn_received || '-'}</td>
                        <td className="px-4 py-3 font-mono-timer text-slate-200">{ver.exam_code_received || '-'}</td>
                        <td className="px-4 py-3 font-semibold text-white">{ver.student_name || '-'}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              ver.match_status === 'matched'
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                : ver.match_status === 'late'
                                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                            }`}
                          >
                            {ver.match_status.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-400">{ver.notes}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== H. IDENTITAS PORTAL, LOGO & PUSAT KEAMANAN ====================
export function SettingsTab({ onConfigUpdated }) {
  const [data, setData] = useState(null);
  const [showAppsScript, setShowAppsScript] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef(null);
  const [form, setForm] = useState({
    app_name: '',
    app_logo: '/logo-sma-ku.svg',
    school_name: '',
    school_address: '',
    default_max_violations: '3',
    timeout_policy: 'lock_and_wait_verification',
    verification_mode: 'direct_app',
    violation_limit_action: 'lock_and_logout',
    enable_fullscreen_lock: '1',
    enable_anti_split_screen: '1',
    enable_anti_notification_bubble: '1',
    enable_anti_screenshot: '1',
    enable_anti_copy_paste: '1',
    enable_anti_devtools: '1',
    enable_anti_multi_tab: '1',
    enable_watermark: '1',
    enable_sound_alerts: '1',
  });
  const [copied, setCopied] = useState('');
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [restoringBackup, setRestoringBackup] = useState(false);
  const backupInputRef = useRef(null);

  async function load() {
    const res = await apiRequest('/api/admin/settings', { tokenType: 'admin' });
    setData(res);
    const s = res.settings || {};
    setForm({
      app_name: s.app_name || 'PORTAL UJIAN ONLINE',
      app_logo: s.app_logo || '/logo-sma-ku.svg',
      school_name: s.school_name || 'SMA KHAIRUL ULUM',
      school_address: s.school_address || '',
      default_max_violations: s.default_max_violations || '3',
      timeout_policy: s.timeout_policy || 'lock_and_wait_verification',
      verification_mode: s.verification_mode || 'direct_app',
      violation_limit_action: s.violation_limit_action || 'lock_and_logout',
      enable_fullscreen_lock: s.enable_fullscreen_lock ?? '1',
      enable_anti_split_screen: s.enable_anti_split_screen ?? '1',
      enable_anti_notification_bubble: s.enable_anti_notification_bubble ?? '1',
      enable_anti_screenshot: s.enable_anti_screenshot ?? '1',
      enable_anti_copy_paste: s.enable_anti_copy_paste ?? '1',
      enable_anti_devtools: s.enable_anti_devtools ?? '1',
      enable_anti_multi_tab: s.enable_anti_multi_tab ?? '1',
      enable_watermark: s.enable_watermark ?? '1',
      enable_sound_alerts: s.enable_sound_alerts ?? '1',
    });
  }

  useEffect(() => {
    load();
  }, []);

  async function saveSettings(e) {
    e.preventDefault();
    setMsg('');
    setErrMsg('');
    try {
      await apiRequest('/api/admin/settings', { method: 'PUT', tokenType: 'admin', body: form });
      setMsg('Identitas portal, logo & pengaturan keamanan berhasil disimpan dan langsung aktif!');
      await load();
      onConfigUpdated?.();
    } catch (err) {
      setErrMsg(err.message);
    }
  }

  async function handleLogoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setMsg('');
    setErrMsg('');
    setUploadingLogo(true);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const res = await apiRequest('/api/admin/settings/logo', {
        method: 'POST',
        tokenType: 'admin',
        body: fd,
        isFormData: true,
      });
      setForm((prev) => ({ ...prev, app_logo: res.app_logo }));
      setMsg('Logo aplikasi berhasil diunggah dan langsung diterapkan di seluruh portal!');
      await load();
      onConfigUpdated?.();
    } catch (err) {
      setErrMsg(err.message || 'Gagal mengunggah logo.');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  }

  async function handleResetLogo() {
    setMsg('');
    setErrMsg('');
    try {
      const res = await apiRequest('/api/admin/settings/logo', {
        method: 'DELETE',
        tokenType: 'admin',
      });
      setForm((prev) => ({ ...prev, app_logo: res.app_logo }));
      setMsg('Logo aplikasi dikembalikan ke logo default.');
      await load();
      onConfigUpdated?.();
    } catch (err) {
      setErrMsg(err.message);
    }
  }

  async function rotateSecret() {
    if (!window.confirm('Buat ulang Webhook Secret baru?')) return;
    await apiRequest('/api/admin/settings/rotate-secret', { method: 'POST', tokenType: 'admin' });
    setMsg('Webhook Secret baru telah dibuat.');
    await load();
  }

  function handleDownloadBackup() {
    const token = getAdminToken();
    window.open(`/api/admin/backup/export?token=${encodeURIComponent(token)}`, '_blank');
  }

  async function handleRestoreBackup(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (
      !window.confirm(
        `Pulihkan seluruh data dari file backup "${file.name}"? Data saat ini akan diganti dengan isi file backup tersebut.`
      )
    ) {
      e.target.value = '';
      return;
    }
    setMsg('');
    setErrMsg('');
    setRestoringBackup(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiRequest('/api/admin/backup/restore', {
        method: 'POST',
        tokenType: 'admin',
        body: parsed,
      });
      setMsg(res.message || 'Data backup berhasil dipulihkan!');
      await load();
      onConfigUpdated?.();
    } catch (err) {
      setErrMsg(err.message || 'File backup tidak valid atau gagal dipulihkan.');
    } finally {
      setRestoringBackup(false);
      e.target.value = '';
    }
  }

  async function copyText(key, text) {
    await navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(''), 2000);
  }

  if (!data) return <div className="text-slate-400 text-sm py-8">Memuat konfigurasi...</div>;

  const toggleItems = [
    {
      key: 'enable_fullscreen_lock',
      title: 'Kunci Layar Penuh Ketat (Blokir Esc/F11, Tombol Back & Anti-Tutup Tab)',
      desc: 'Mengunci tombol Esc/F11 (Keyboard Lock API), tombol Kembali, dan menyembunyikan soal total jika keluar layar penuh sebelum selesai mengirim Google Forms.',
    },
    {
      key: 'enable_anti_split_screen',
      title: 'Anti Split-Screen & Floating Window',
      desc: 'Deteksi layar terbagi / jendela diperkecil di Android, Tablet & Desktop, lalu memburamkan soal & mengunci layar.',
    },
    {
      key: 'enable_anti_notification_bubble',
      title: 'Anti Notifikasi, Bubble Chat & Layar Mengambang (PiP / Overlay)',
      desc: 'Mendeteksi tarikan laci notifikasi, ketukan pop-up notifikasi, bubble chat (WhatsApp/Messenger/Telegram), dan jendela Picture-in-Picture, lalu menyembunyikan soal & mencatat pelanggaran.',
    },
    {
      key: 'enable_anti_screenshot',
      title: 'Anti Screenshot, Print & Save Page',
      desc: 'Deteksi PrintScreen, Ctrl+P/S, memburamkan konten soal seketika, serta blokir cetak via CSS @media print.',
    },
    {
      key: 'enable_anti_copy_paste',
      title: 'Anti Copy, Cut, Paste & Drag',
      desc: 'Blokir salin/tempel dan seret teks pada portal ujian serta catat percobaan sebagai pelanggaran.',
    },
    {
      key: 'enable_anti_multi_tab',
      title: 'Anti Multi-Tab (BroadcastChannel Guard)',
      desc: 'Mencegah siswa membuka lebih dari satu tab Portal Ujian secara bersamaan pada browser yang sama.',
    },
    {
      key: 'enable_anti_devtools',
      title: 'Anti Inspect / Developer Tools',
      desc: 'Deteksi pintasan F12, Ctrl+Shift+I/J/C, Ctrl+U dan deteksi pembukaan panel DevTools desktop.',
    },
    {
      key: 'enable_watermark',
      title: 'Watermark Identitas Dinamis (Anti-Foto HP)',
      desc: 'Menampilkan watermark diagonal transparan Nama • NISN • Kelas di atas layar ujian.',
    },
    {
      key: 'enable_sound_alerts',
      title: 'Notifikasi Suara & Alarm Pelanggaran',
      desc: 'Memutar bunyi peringatan saat terjadi pelanggaran, pengingat 15/5/1 menit terakhir, dan pesan pengawas.',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-extrabold text-white">Identitas Portal, Logo Aplikasi &amp; Keamanan</h2>
        <p className="text-xs text-slate-400">
          Ubah nama portal, nama sekolah, unggah logo aplikasi, dan kelola seluruh keamanan bawaan ujian.
        </p>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {errMsg && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errMsg}</span>
        </div>
      )}

      {/* Storage Persistence Status & 1-Click Backup/Restore */}
      <div
        className={`glass-card rounded-2xl p-5 space-y-3 border ${
          data.storage?.persistent ? 'border-emerald-500/35' : 'border-amber-500/50 bg-amber-950/20'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Database
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                data.storage?.persistent ? 'text-emerald-400' : 'text-amber-400'
              }`}
            />
            <div>
              <h3 className="text-sm font-bold text-white flex flex-wrap items-center gap-2">
                <span>Penyimpanan Data Permanen &amp; Backup Database</span>
                {data.storage?.persistent ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    AMAN SAAT UPDATE
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-500/50">
                    PERLU PASANG VOLUME RAILWAY
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-300 mt-1">
                Lokasi database aktif: <code className="text-cyan-300 font-mono-timer">{data.storage?.db_path}</code>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleRestoreBackup}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Backup (.json)</span>
            </button>
            <button
              type="button"
              disabled={restoringBackup}
              onClick={() => backupInputRef.current?.click()}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-200 border border-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{restoringBackup ? 'Memulihkan...' : 'Pulihkan Backup (.json)'}</span>
            </button>
          </div>
        </div>

        {!data.storage?.persistent && (
          <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-100 leading-relaxed">
            <strong>Penting agar data tidak hilang/berubah saat update di Railway:</strong> Server Railway Anda saat ini
            belum mendeteksi <strong>Volume</strong>. Silakan buka <strong>Railway Dashboard</strong> &rarr; klik service
            aplikasi Anda &rarr; tab <strong>Volumes</strong> &rarr; <strong>+ Add Volume</strong> &rarr; isi Mount Path{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-900 text-cyan-300">/app/data</code> (atau{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-900 text-cyan-300">/data</code> — aplikasi otomatis mendeteksi
            path Volume Railway). Sebelum memasang volume, klik <strong>Download Backup (.json)</strong> terlebih dahulu
            agar data yang sudah Anda ubah bisa langsung dipulihkan kembali.
          </div>
        )}
      </div>

      <form onSubmit={saveSettings} className="space-y-5">
        {/* Identitas Portal & Logo Aplikasi Card */}
        <div className="glass-card rounded-2xl p-5 space-y-4 border-cyan-500/30">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-cyan-400" />
            <span>Identitas Portal &amp; Logo Aplikasi</span>
          </h3>

          <div className="flex flex-col md:flex-row gap-5 items-start md:items-center p-4 rounded-2xl bg-slate-900/80 border border-slate-800">
            {/* Live Logo Preview */}
            <div className="flex items-center gap-4">
              <div className="w-20 h-20 rounded-2xl bg-slate-950 border border-slate-700 flex items-center justify-center p-2 overflow-hidden shrink-0">
                <img
                  src={form.app_logo || '/logo-sma-ku.svg'}
                  alt="Preview Logo Portal"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="space-y-1">
                <p className="text-[11px] uppercase tracking-[0.18em] text-cyan-400 font-bold">
                  {form.app_name || 'PORTAL UJIAN ONLINE'}
                </p>
                <p className="text-base font-extrabold text-white">{form.school_name || 'SMA KHAIRUL ULUM'}</p>
                <p className="text-[11px] text-slate-400">Pratinjau langsung header &amp; ikon tab browser</p>
              </div>
            </div>

            {/* Upload & Reset Logo Controls */}
            <div className="flex flex-wrap items-center gap-2 md:ml-auto">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={handleLogoUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingLogo}
                onClick={() => logoInputRef.current?.click()}
                className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadingLogo ? 'Mengunggah...' : 'Unggah Logo Baru'}</span>
              </button>
              <button
                type="button"
                onClick={handleResetLogo}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Reset Default
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Nama Portal Aplikasi *</label>
              <input
                type="text"
                required
                value={form.app_name}
                onChange={(e) => setForm({ ...form, app_name: e.target.value })}
                placeholder="PORTAL UJIAN ONLINE"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Nama Sekolah / Instansi *</label>
              <input
                type="text"
                required
                value={form.school_name}
                onChange={(e) => setForm({ ...form, school_name: e.target.value })}
                placeholder="SMA KHAIRUL ULUM"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">URL Logo (Opsional / Otomatis dari Upload)</label>
              <input
                type="text"
                value={form.app_logo}
                onChange={(e) => setForm({ ...form, app_logo: e.target.value })}
                placeholder="/logo-sma-ku.svg atau https://..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs sm:text-sm font-mono-timer"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-400">
            Mendukung file gambar PNG, JPG, WEBP, atau SVG (maksimal 2MB). Perubahan langsung diterapkan pada Portal Siswa,
            Halaman Ujian, Dashboard Admin, dan Favicon browser.
          </p>
        </div>

        {/* Built-in Security Shields */}
        <div className="glass-card rounded-2xl p-5 space-y-4 border-emerald-500/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <MonitorOff className="w-4 h-4 text-emerald-400" />
              <span>Proteksi Keamanan Langsung di Aplikasi (Tanpa Apps Script)</span>
            </h3>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
              Aktif Otomatis
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {toggleItems.map((item) => {
              const checked = form[item.key] !== '0';
              return (
                <label
                  key={item.key}
                  className={`p-3.5 rounded-xl border transition cursor-pointer flex items-start gap-3 ${
                    checked
                      ? 'bg-emerald-500/10 border-emerald-500/35'
                      : 'bg-slate-900/70 border-slate-800'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setForm({ ...form, [item.key]: e.target.checked ? '1' : '0' })}
                    className="mt-1 w-4 h-4 accent-emerald-500 cursor-pointer"
                  />
                  <div>
                    <p className="text-xs font-bold text-white">{item.title}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{item.desc}</p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        {/* Mode Penyelesaian & Kebijakan Pelanggaran */}
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-cyan-400" />
            <span>Mode Penyelesaian Ujian &amp; Batas Pelanggaran</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Mode Penyelesaian Ujian
              </label>
              <select
                value={form.verification_mode}
                onChange={(e) => setForm({ ...form, verification_mode: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              >
                <option value="direct_app">Langsung di Aplikasi — Tanpa Google Apps Script (Rekomendasi)</option>
                <option value="apps_script_required">Wajib Verifikasi Google Sheets / Apps Script (Opsional)</option>
              </select>
              <p className="text-[11px] text-slate-400 mt-1">
                Pada mode langsung, siswa mengonfirmasi penyelesaian dengan 4 digit terakhir NISN setelah klik Kirim di Google Forms.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tindakan Saat Mencapai Batas Pelanggaran
              </label>
              <select
                value={form.violation_limit_action}
                onChange={(e) => setForm({ ...form, violation_limit_action: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              >
                <option value="lock_and_logout">
                  Kunci Akun Siswa, Reset Soal &amp; Arahkan ke Login (Wajib Direset Admin)
                </option>
                <option value="reset_and_logout">Reset Soal &amp; Arahkan ke Login (Bisa Login Ulang Langsung)</option>
                <option value="auto_lock">Kunci Layar Ujian Saja (Harus Dibuka Pengawas)</option>
                <option value="warn_and_flag">Peringatan Serius + Alarm Admin + Tandai Berisiko</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Batas Pelanggaran Default</label>
              <input
                type="number"
                min={1}
                max={20}
                value={form.default_max_violations}
                onChange={(e) => setForm({ ...form, default_max_violations: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Kebijakan Saat Waktu Habis</label>
              <select
                value={form.timeout_policy}
                onChange={(e) => setForm({ ...form, timeout_policy: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm"
              >
                <option value="lock_and_wait_verification">Kunci Halaman Soal &amp; Catat Status Waktu Habis</option>
                <option value="hard_close">Tutup Permanen Sesi Saat Timer 00:00:00</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Simpan &amp; Terapkan Pengaturan Keamanan</span>
          </button>
        </div>
      </form>

      {/* Collapsible Optional Google Apps Script Section */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <button
          type="button"
          onClick={() => setShowAppsScript((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-cyan-400" />
            <span className="text-sm font-bold text-white">
              Integrasi Opsional: Google Sheets &amp; Google Apps Script
            </span>
            <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-semibold">
              Tidak Wajib
            </span>
          </div>
          {showAppsScript ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>

        {showAppsScript && (
          <div className="space-y-4 pt-2 border-t border-slate-800">
            <p className="text-xs text-slate-400">
              Bagian ini bersifat opsional. Portal sudah berjalan penuh tanpa Google Apps Script. Gunakan skrip di bawah
              hanya jika Anda ingin sinkronisasi webhook tambahan langsung dari Google Sheets.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={rotateSecret}
                className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Rotasi Secret</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                <span className="text-slate-400 block">Endpoint API Webhook</span>
                <div className="flex items-center justify-between gap-2">
                  <code className="text-cyan-300 font-mono-timer truncate">{data.webhook_endpoint}</code>
                  <button
                    type="button"
                    onClick={() => copyText('url', data.webhook_endpoint)}
                    className="text-slate-300 hover:text-white shrink-0 cursor-pointer"
                  >
                    {copied === 'url' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1">
                <span className="text-slate-400 block">Header Secret (X-Webhook-Secret)</span>
                <div className="flex items-center justify-between gap-2">
                  <code className="text-emerald-300 font-mono-timer truncate">{data.settings.webhook_secret}</code>
                  <button
                    type="button"
                    onClick={() => copyText('sec', data.settings.webhook_secret)}
                    className="text-slate-300 hover:text-white shrink-0 cursor-pointer"
                  >
                    {copied === 'sec' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">Kode Google Apps Script (Code.gs)</span>
                <button
                  type="button"
                  onClick={() => copyText('code', data.apps_script_code)}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copied === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied === 'code' ? 'Tersalin!' : 'Salin Kode Apps Script'}</span>
                </button>
              </div>
              <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-mono-timer text-slate-300 overflow-x-auto max-h-72 leading-relaxed">
                {data.apps_script_code}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* Managed Device Kiosk / Android Lock Task Mode Guide */}
      <div className="glass-card rounded-2xl p-5 space-y-3 border-amber-500/30">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-amber-400" />
          <span>Penguncian Perangkat Terkelola (Android Lock Task Mode &amp; ChromeOS Kiosk Mode)</span>
        </h3>
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p>
            <strong>Catatan Keamanan Web:</strong> Portal ini mendeteksi dan mengunci layar terhadap Split-Screen, pindah
            tab, multi-tab, tangkapan layar/cetak, salin-tempel, serta login perangkat ganda secara langsung di aplikasi.
            Untuk penguncian tombol fisik Home/Recents tingkat sistem operasi pada perangkat milik sekolah, aktifkan
            Android Lock Task Mode atau ChromeOS Kiosk Mode.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300">
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <h4 className="font-bold text-cyan-300">1. Android Lock Task Mode (Device Owner / MDM)</h4>
            <ul className="list-disc list-inside space-y-1 text-slate-400">
              <li>Daftarkan perangkat Android sekolah ke MDM (Google Workspace / Android Management API).</li>
              <li>Tetapkan browser Chrome atau WebView portal ini sebagai aplikasi Lock Task (Kiosk).</li>
              <li>Nonaktifkan tombol Home, Recents, Split-Screen OS, dan screenshot melalui kebijakan MDM.</li>
            </ul>
          </div>
          <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <h4 className="font-bold text-cyan-300">2. ChromeOS Kiosk Mode (Chromebook Sekolah)</h4>
            <ul className="list-disc list-inside space-y-1 text-slate-400">
              <li>Buka Google Admin Console &rarr; Perangkat &rarr; Chrome &rarr; Aplikasi &amp; Ekstensi &rarr; Kiosk.</li>
              <li>Tambahkan URL Portal Ujian Online ini sebagai Kiosk Web App.</li>
              <li>Siswa otomatis masuk ke layar penuh terkunci tanpa bilah alamat atau tab lain.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
