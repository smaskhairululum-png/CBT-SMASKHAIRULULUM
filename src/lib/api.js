// API helpers, persistent device fingerprint, status badges, and Indonesian formatters

const DEVICE_FP_KEY = 'sku_device_fingerprint_v1';
const STUDENT_TOKEN_KEY = 'sku_student_session_token';
const ADMIN_TOKEN_KEY = 'sku_admin_token';

export function getDeviceFingerprint() {
  let fp = localStorage.getItem(DEVICE_FP_KEY);
  if (!fp) {
    const rand = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    fp = `dev_${rand}`;
    localStorage.setItem(DEVICE_FP_KEY, fp);
  }
  return fp;
}

export function collectDeviceInfo() {
  const ua = navigator.userAgent || '';
  let os = 'Desktop';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS / iPadOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/Chrome\//i.test(ua)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  return {
    os,
    browser,
    screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    platform: navigator.platform || '',
    touchPoints: navigator.maxTouchPoints || 0,
  };
}

export function getStudentToken() {
  return localStorage.getItem(STUDENT_TOKEN_KEY) || '';
}
export function setStudentToken(token) {
  if (token) localStorage.setItem(STUDENT_TOKEN_KEY, token);
  else localStorage.removeItem(STUDENT_TOKEN_KEY);
}

export function getAdminToken() {
  return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
}
export function setAdminToken(token) {
  if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
  else localStorage.removeItem(ADMIN_TOKEN_KEY);
}

export async function apiRequest(path, { method = 'GET', body, tokenType = 'none', isFormData = false } = {}) {
  const headers = {};
  if (!isFormData && body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (tokenType === 'student') {
    const t = getStudentToken();
    if (t) headers['X-Session-Token'] = t;
  } else if (tokenType === 'admin') {
    const t = getAdminToken();
    if (t) headers['Authorization'] = `Bearer ${t}`;
  }

  const res = await fetch(path, {
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const err = new Error((typeof data === 'object' && data?.error) || `Permintaan gagal (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function formatTimer(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds || 0)));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

export function formatDateTimeID(iso) {
  if (!iso) return '-';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : iso.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateID(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export const EXAM_STATUS_META = {
  belum_dimulai: { label: 'Belum Dimulai', cls: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
  sedang_berlangsung: { label: 'Sedang Berlangsung', cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40' },
  terkunci_pelanggaran: { label: 'Terkunci (Pelanggaran)', cls: 'bg-rose-600/25 text-rose-200 border-rose-500/60' },
  menunggu_konfirmasi: { label: 'Menunggu Konfirmasi', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  menunggu_verifikasi: { label: 'Menunggu Verifikasi Sheets', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  selesai: { label: 'Selesai', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  waktu_habis: { label: 'Waktu Habis', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  dibatalkan_admin: { label: 'Dibatalkan Admin', cls: 'bg-red-500/20 text-red-300 border-red-500/40' },
};

export const SUBMISSION_STATUS_META = {
  belum_mengirim: { label: 'Belum Mengirim', cls: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
  sedang_mengerjakan: { label: 'Sedang Mengerjakan', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  menunggu_verifikasi: { label: 'Menunggu Verifikasi', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  sudah_mengirim: { label: 'Sudah Mengirim', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  terlambat: { label: 'Terlambat', cls: 'bg-orange-500/20 text-orange-300 border-orange-500/40' },
  perlu_pemeriksaan_admin: { label: 'Perlu Pemeriksaan Admin', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
};

export const VIOLATION_TYPE_LABELS = {
  exit_fullscreen: 'Keluar dari Mode Layar Penuh',
  split_screen_detected: 'Menggunakan Mode Split-Screen',
  floating_window_detected: 'Jendela Mengambang / Memperkecil Layar',
  tab_switch: 'Berpindah Tab Browser',
  page_hidden: 'Meninggalkan Halaman / Membuka Aplikasi Lain',
  window_blur: 'Kehilangan Fokus Jendela Ujian',
  multi_tab_attempt: 'Membuka Tab Ujian Ganda di Browser',
  screenshot_attempt: 'Percobaan Tangkapan Layar / Cetak Soal',
  copy_paste_attempt: 'Percobaan Salin / Tempel (Copy-Paste)',
  duplicate_device_attempt: 'Percobaan Login dari Perangkat Lain',
  context_menu: 'Mencoba Membuka Menu Klik Kanan',
  shortcut_blocked: 'Menekan Pintasan Keyboard Terlarang',
  devtools_suspect: 'Mencoba Membuka Inspect / Developer Tools',
  notification_bubble_overlay: 'Interaksi Notifikasi / Bubble Chat / Layar Mengambang',
  pip_floating_detected: 'Layar Mengambang / Picture-in-Picture (PiP)',
};

export const VIOLATION_TYPE_DESCRIPTIONS = {
  exit_fullscreen:
    'Siswa keluar dari mode Layar Penuh (Fullscreen) sebelum menyelesaikan & mengirim Google Forms (menekan/menahan Esc, F11, atau tombol keluar layar penuh).',
  split_screen_detected:
    'Siswa membagi layar perangkat (Split-Screen / Multi-Window) untuk membuka aplikasi atau jendela lain di samping halaman ujian.',
  floating_window_detected:
    'Siswa mengecilkan jendela browser atau membuka jendela mengambang (Floating Window) sehingga layar ujian tidak tampil penuh.',
  tab_switch:
    'Siswa berpindah ke tab browser lain saat ujian sedang berlangsung.',
  page_hidden:
    'Siswa meninggalkan halaman ujian — berpindah tab, menekan tombol Home/App Switcher di HP, atau beralih ke aplikasi lain.',
  window_blur:
    'Jendela ujian kehilangan fokus karena siswa mengklik jendela, notifikasi, atau aplikasi lain di luar ruang ujian.',
  multi_tab_attempt:
    'Siswa membuka lebih dari satu tab Portal Ujian secara bersamaan pada browser yang sama.',
  screenshot_attempt:
    'Siswa mencoba mengambil tangkapan layar (PrintScreen) atau mencetak/menyimpan halaman soal (Ctrl+P / Ctrl+S).',
  copy_paste_attempt:
    'Siswa mencoba menyalin (Copy), memotong (Cut), atau menempel (Paste) teks pada area ujian.',
  duplicate_device_attempt:
    'Akun siswa dicoba untuk login dari perangkat kedua secara bersamaan saat sesi ujian masih aktif di perangkat pertama.',
  context_menu:
    'Siswa mencoba membuka menu klik kanan (context menu) di halaman ujian.',
  shortcut_blocked:
    'Siswa menekan kombinasi tombol pintasan keyboard yang diblokir selama ujian berlangsung.',
  devtools_suspect:
    'Siswa mencoba membuka Developer Tools / Inspect Element (F12, Ctrl+Shift+I/J/C, atau Ctrl+U) untuk memeriksa halaman.',
  notification_bubble_overlay:
    'Terdeteksi interaksi dengan notifikasi pop-up, bubble chat (WhatsApp/Messenger/Telegram), laci notifikasi, atau layar mengambang di atas halaman ujian sehingga jendela ujian kehilangan fokus.',
  pip_floating_detected:
    'Terdeteksi jendela video atau aplikasi mengambang (Picture-in-Picture / Floating Pop-Up) aktif di atas layar ujian.',
};

export function getViolationExplanation(violationType, details = '') {
  const baseDesc =
    VIOLATION_TYPE_DESCRIPTIONS[violationType] ||
    'Terdeteksi aktivitas yang melanggar tata tertib keamanan ujian.';
  const cleanDetails = String(details || '').trim();
  if (!cleanDetails || cleanDetails.toLowerCase() === baseDesc.toLowerCase()) {
    return baseDesc;
  }
  return `${baseDesc} (${cleanDetails})`;
}
