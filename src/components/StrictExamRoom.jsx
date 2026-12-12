import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Maximize2,
  Wifi,
  WifiOff,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  Send,
  RefreshCw,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  XCircle,
  Loader2,
  Bell,
  Lock,
  MonitorOff,
  Volume2,
  VolumeX,
  Megaphone,
  LogIn,
} from 'lucide-react';
import {
  apiRequest,
  EXAM_STATUS_META,
  formatDateID,
  formatDateTimeID,
  formatTimer,
  getStudentToken,
  setStudentToken,
  SUBMISSION_STATUS_META,
} from '../lib/api';
import {
  enterFullscreen,
  isCurrentlyFullscreen,
  leaveFullscreen,
  lockExamKeyboard,
  needsMobileStrictFallback,
  onFullscreenChange,
  unlockExamKeyboard,
} from '../lib/fullscreen';
import {
  createMultiTabGuard,
  createNotificationBubbleGuard,
  createScreenWakeLock,
  detectDockedDevTools,
  detectSplitScreenState,
  playAlertSound,
} from '../lib/examSecurity';

export default function StrictExamRoom({ config, initialSession, onSessionUpdate, onExitToLogin, onForceResetLogout }) {
  const [session, setSession] = useState(initialSession);
  const [remainingSeconds, setRemainingSeconds] = useState(initialSession?.remaining_seconds ?? 0);
  const [isFs, setIsFs] = useState(() => isCurrentlyFullscreen());
  const [kbLocked, setKbLocked] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [splitScreenAlert, setSplitScreenAlert] = useState(null);
  const [overlayShield, setOverlayShield] = useState(null);
  const [privacyBlur, setPrivacyBlur] = useState(false);
  const [warningModal, setWarningModal] = useState(null);
  const [resetRedirect, setResetRedirect] = useState(null);
  const [adminNotice, setAdminNotice] = useState(null);
  const [studentToast, setStudentToast] = useState(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [copiedField, setCopiedField] = useState('');
  const [showInfoBar, setShowInfoBar] = useState(false);

  // Direct Finish Confirmation Modal (No Google Apps Script required in default mode!)
  const [finishModalOpen, setFinishModalOpen] = useState(false);
  const [confirmSubmittedCheck, setConfirmSubmittedCheck] = useState(false);
  const [confirmNisnLast4, setConfirmNisnLast4] = useState('');
  const [finishError, setFinishError] = useState('');
  const [submittingClaim, setSubmittingClaim] = useState(false);
  const [claimBanner, setClaimBanner] = useState('');

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const violationStartRef = useRef(null);
  const openViolationIdRef = useRef(null);
  const iframeRef = useRef(null);
  const baselineViewportRef = useRef({ width: window.innerWidth, height: window.innerHeight });
  const notifiedMilestonesRef = useRef(new Set());
  const internalCopyRef = useRef(false);
  const overlayGuardRef = useRef(null);
  const finishRedirectedRef = useRef(false);
  const iframeLoadCountRef = useRef(0);
  const [showPostSubmitHint, setShowPostSubmitHint] = useState(false);

  // Authorized Google Forms Account Login Grace Mode (prevents false violations during Google Sign-In!)
  const [googleAuthMode, setGoogleAuthMode] = useState(null); // { secondsLeft, autoTriggered, usesRemaining }
  const [iframeReloadNonce, setIframeReloadNonce] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [showFormHelp, setShowFormHelp] = useState(false);
  const googleAuthRef = useRef(false);
  const autoGoogleGraceUsedRef = useRef(false);

  const exam = session?.exam;
  const student = session?.student;
  const isGoogleFormExam = /docs\.google\.com|forms\.gle/i.test(
    String(exam?.embed_url || exam?.google_form_url || '')
  );

  // Build clean, stable Google Forms iframe URL (never changes on 1-second timer re-renders!)
  const iframeSrc = useMemo(() => {
    const raw = String(exam?.embed_url || exam?.google_form_url || '').trim();
    if (!raw) return '';

    // Local demo form supports _attempt cache buster
    if (raw.startsWith('/')) {
      const sep = raw.includes('?') ? '&' : '?';
      const attempt = session?.started_at ? new Date(session.started_at).getTime() : '1';
      return `${raw}${sep}_attempt=${attempt}${iframeReloadNonce > 0 ? `&_g=${iframeReloadNonce}` : ''}`;
    }

    try {
      const u = new URL(raw);
      if (u.hostname.toLowerCase() === 'docs.google.com' && u.pathname.includes('/forms/')) {
        u.pathname = u.pathname.replace(/\/forms\/u\/\d+\//i, '/forms/');
        u.hash = '';
        u.searchParams.delete('usp');
        u.searchParams.set('embedded', 'true');
        if (iframeReloadNonce > 0) {
          u.searchParams.set('_r', String(iframeReloadNonce));
        }
        return u.toString();
      }
      if (iframeReloadNonce > 0) {
        u.searchParams.set('_r', String(iframeReloadNonce));
      }
      return u.toString();
    } catch {
      return raw;
    }
  }, [exam?.embed_url, exam?.google_form_url, session?.started_at, iframeReloadNonce]);

  useEffect(() => {
    setIframeLoaded(false);
  }, [iframeSrc]);
  const secCfg = session?.security_config || config?.security_config || {
    verification_mode: 'direct_app',
    enable_fullscreen_lock: true,
    enable_anti_split_screen: true,
    enable_anti_notification_bubble: true,
    enable_anti_screenshot: true,
    enable_anti_copy_paste: true,
    enable_anti_devtools: true,
    enable_anti_multi_tab: true,
    enable_watermark: true,
    enable_sound_alerts: true,
    violation_limit_action: 'lock_and_logout',
  };

  const isDirectMode = secCfg.verification_mode !== 'apps_script_required';
  const isOngoing = session?.status === 'sedang_berlangsung';
  const isLockedViolation = session?.status === 'terkunci_pelanggaran';
  const isWaiting = ['menunggu_verifikasi', 'menunggu_konfirmasi'].includes(session?.status);
  const isFinished = session?.status === 'selesai';
  const isTimeout = session?.status === 'waktu_habis';
  const isCancelled = session?.status === 'dibatalkan_admin';

  const triggerSound = useCallback(
    (kind) => {
      if (soundEnabled && secCfg.enable_sound_alerts !== false) {
        playAlertSound(kind);
      }
    },
    [soundEnabled, secCfg.enable_sound_alerts]
  );

  const showToast = useCallback((title, body, tone = 'info') => {
    setStudentToast({ title, body, tone });
    setTimeout(() => {
      setStudentToast((cur) => (cur?.title === title ? null : cur));
    }, 6500);
  }, []);

  const applySessionUpdate = useCallback(
    (nextSession) => {
      if (!nextSession) return;
      setSession(nextSession);
      if (typeof nextSession.remaining_seconds === 'number') {
        setRemainingSeconds(nextSession.remaining_seconds);
      }
      onSessionUpdate?.(nextSession);
    },
    [onSessionUpdate]
  );

  // Report violation to backend + play alert sound + show tiered modal
  const reportViolation = useCallback(
    async (type, details) => {
      if (googleAuthRef.current) return;
      const cur = sessionRef.current;
      if (!cur || !['sedang_berlangsung', 'menunggu_verifikasi'].includes(cur.status)) return;

      if (!violationStartRef.current) {
        violationStartRef.current = Date.now();
      }

      try {
        const res = await apiRequest('/api/student/exam/violation', {
          method: 'POST',
          tokenType: 'student',
          body: { violation_type: type, details },
        });
        if (res.ignored) return;
        if (res.violation_id) openViolationIdRef.current = res.violation_id;

        // MAX VIOLATIONS REACHED -> AUTO LOCK ACCOUNT / RESET EXAM & REDIRECT TO LOGIN!
        if (res.reset_and_logout) {
          triggerSound('danger');
          setStudentToken('');
          leaveFullscreen();
          const msg =
            res.warning_message ||
            'Batas pelanggaran maksimal tercapai! Akun Anda dikunci dan Anda diarahkan kembali ke halaman Login.';
          setResetRedirect({ message: msg, accountLocked: Boolean(res.account_locked), seconds: 3 });
          return;
        }

        if (res.session) applySessionUpdate(res.session);

        if (!res.deduplicated) {
          triggerSound(res.severity === 'peringatan_serius' || res.is_locked ? 'danger' : 'warning');
          setWarningModal({
            type,
            severity: res.severity,
            count: res.violation_count,
            max: res.max_violations,
            message: res.warning_message,
          });
        }
      } catch {
        triggerSound('warning');
        setWarningModal({
          type,
          severity: 'peringatan_1',
          count: (cur.violation_count || 0) + 1,
          max: cur.exam?.max_violations || 3,
          message: `Pelanggaran terdeteksi (${details || type}). Segera kembali ke mode layar penuh dan fokus di halaman ujian.`,
        });
      }
    },
    [applySessionUpdate, triggerSound]
  );

  const reportReturnFromViolation = useCallback(async () => {
    if (!violationStartRef.current) return;
    const durationSec = Math.max(1, Math.round((Date.now() - violationStartRef.current) / 1000));
    const vid = openViolationIdRef.current;
    violationStartRef.current = null;
    openViolationIdRef.current = null;

    try {
      await apiRequest('/api/student/exam/violation-return', {
        method: 'POST',
        tokenType: 'student',
        body: { violation_id: vid, duration_seconds: durationSec },
      });
    } catch {}
  }, []);

  // Safe Google Forms Account Login Mode (prevents false violations when Google Forms asks for Google Sign-In)
  const enterGoogleLoginMode = useCallback(
    async ({ auto = false, openGoogleTab = false } = {}) => {
      if (googleAuthRef.current) return true;
      if (auto && autoGoogleGraceUsedRef.current) return false;
      if (auto) autoGoogleGraceUsedRef.current = true;

      // Immediately pause client-side violation guards BEFORE popup/tab switches focus
      googleAuthRef.current = true;
      setOverlayShield(null);
      setSplitScreenAlert(null);
      setWarningModal(null);
      unlockExamKeyboard();

      try {
        const res = await apiRequest('/api/student/exam/google-login-pause', {
          method: 'POST',
          tokenType: 'student',
          body: { auto },
        });
        const graceSeconds = Number(res.grace_seconds || (auto ? 90 : 120));
        setGoogleAuthMode({
          secondsLeft: graceSeconds,
          autoTriggered: auto,
          usesRemaining: res.uses_remaining ?? 0,
        });
        if (openGoogleTab) {
          window.open('https://accounts.google.com/ServiceLogin?continue=https://docs.google.com/forms/', '_blank', 'noopener');
        }
        return true;
      } catch (err) {
        googleAuthRef.current = false;
        showToast('Izin Login Google Tidak Tersedia', err.message || 'Hubungi pengawas ujian.', 'warn');
        return false;
      }
    },
    [showToast]
  );

  const resumeFromGoogleLogin = useCallback(
    async (reloadForm = true) => {
      googleAuthRef.current = false;
      setGoogleAuthMode(null);
      setOverlayShield(null);
      setSplitScreenAlert(null);
      try {
        await apiRequest('/api/student/exam/google-login-resume', {
          method: 'POST',
          tokenType: 'student',
        });
      } catch {}
      if (reloadForm) {
        iframeLoadCountRef.current = 0;
        setShowPostSubmitHint(false);
        setIframeReloadNonce((n) => n + 1);
      }
      overlayGuardRef.current?.reset?.();
      if (exam?.require_fullscreen && !isCurrentlyFullscreen() && !needsMobileStrictFallback()) {
        const ok = await enterFullscreen(document.documentElement);
        setIsFs(ok || isCurrentlyFullscreen());
      }
      triggerSound('notice');
      showToast('Login Google Selesai', 'Formulir soal dimuat ulang dan keamanan penuh ruang ujian kembali aktif.', 'info');
    },
    [exam?.require_fullscreen, showToast, triggerSound]
  );

  // Countdown for active Google Login Grace Mode
  useEffect(() => {
    if (!googleAuthMode) return;
    if (googleAuthMode.secondsLeft <= 0) {
      resumeFromGoogleLogin(true);
      return;
    }
    const t = setTimeout(() => {
      setGoogleAuthMode((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
    }, 1000);
    return () => clearTimeout(t);
  }, [googleAuthMode, resumeFromGoogleLogin]);

  // Helper: detects when student clicked Google's built-in "Sign in / Masuk" link inside the Google Forms iframe
  // on initial load so it triggers Safe Google Login Mode instead of a false violation!
  const shouldAutoAllowGoogleSignIn = useCallback(() => {
    if (!isGoogleFormExam || googleAuthRef.current || autoGoogleGraceUsedRef.current) return false;
    const active = document.activeElement;
    const cameFromGoogleIframe = Boolean(
      active && (active.tagName === 'IFRAME' || (iframeRef.current && active === iframeRef.current))
    );
    return cameFromGoogleIframe && iframeLoadCountRef.current <= 1;
  }, [isGoogleFormExam]);

  // 1. Server-Synced Countdown Timer + Automatic Time Reminder Notifications (15m, 5m, 1m)
  useEffect(() => {
    if (!isOngoing) return;
    const timer = setInterval(() => {
      const endsAt = sessionRef.current?.ends_at;
      if (!endsAt) return;
      const diff = Math.max(0, Math.floor((new Date(endsAt).getTime() - Date.now()) / 1000));
      setRemainingSeconds(diff);

      // Built-in time milestone notifications
      if (diff <= 900 && diff > 895 && !notifiedMilestonesRef.current.has('15m')) {
        notifiedMilestonesRef.current.add('15m');
        triggerSound('notice');
        showToast('Pengingat Waktu — 15 Menit Tersisa', 'Periksa kembali jawaban Anda sebelum waktu berakhir.', 'warn');
      } else if (diff <= 300 && diff > 295 && !notifiedMilestonesRef.current.has('5m')) {
        notifiedMilestonesRef.current.add('5m');
        triggerSound('warning');
        showToast('Peringatan Waktu — 5 Menit Tersisa', 'Segera pastikan semua soal terjawab dan kirim Google Forms Anda.', 'warn');
      } else if (diff <= 60 && diff > 55 && !notifiedMilestonesRef.current.has('1m')) {
        notifiedMilestonesRef.current.add('1m');
        triggerSound('danger');
        showToast('1 MENIT TERAKHIR!', 'Segera tekan tombol KIRIM pada Google Forms sekarang juga!', 'danger');
      }

      if (diff <= 0) {
        apiRequest('/api/student/exam/heartbeat', {
          method: 'POST',
          tokenType: 'student',
          body: { is_fullscreen: isCurrentlyFullscreen() },
        })
          .then((r) => applySessionUpdate(r.session))
          .catch(() => {});
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [isOngoing, applySessionUpdate, triggerSound, showToast]);

  // 2. Server Heartbeat every 15s
  useEffect(() => {
    if (!isOngoing && !isWaiting && !isLockedViolation) return;
    const beat = async () => {
      try {
        const res = await apiRequest('/api/student/exam/heartbeat', {
          method: 'POST',
          tokenType: 'student',
          body: { is_fullscreen: isCurrentlyFullscreen() },
        });
        applySessionUpdate(res.session);
      } catch {}
    };
    const interval = setInterval(beat, isWaiting || isLockedViolation ? 7000 : 15000);
    return () => clearInterval(interval);
  }, [isOngoing, isWaiting, isLockedViolation, applySessionUpdate]);

  // 3. Real-time SSE Listener (Admin warnings, Broadcast announcements, Unlock, Verification, Cancel)
  useEffect(() => {
    const token = getStudentToken();
    if (!token || isFinished || isCancelled) return;

    const es = new EventSource(`/api/student/exam/events?token=${encodeURIComponent(token)}`);
    const syncNow = async () => {
      try {
        const res = await apiRequest('/api/student/session', { tokenType: 'student' });
        applySessionUpdate(res.session);
        return res.session;
      } catch {
        return null;
      }
    };

    es.addEventListener('session_verified', async () => {
      await syncNow();
      triggerSound('success');
      leaveFullscreen();
    });
    es.addEventListener('session_cancelled', async () => {
      await syncNow();
      triggerSound('danger');
      leaveFullscreen();
    });
    es.addEventListener('session_unlocked', async (e) => {
      const data = JSON.parse(e.data || '{}');
      await syncNow();
      triggerSound('notice');
      showToast('Sesi Dibuka Pengawas', data.message || 'Anda dapat melanjutkan ujian.', 'info');
    });
    es.addEventListener('admin_warning', (e) => {
      try {
        const data = JSON.parse(e.data || '{}');
        triggerSound('danger');
        setAdminNotice({
          kind: 'warning',
          sender: data.sender || 'Pengawas Ujian',
          message: data.message || 'Harap perhatikan tata tertib ujian!',
        });
      } catch {}
    });
    es.addEventListener('admin_broadcast', (e) => {
      try {
        const data = JSON.parse(e.data || '{}');
        triggerSound('notice');
        setAdminNotice({
          kind: 'broadcast',
          sender: data.sender || 'Panitia Ujian',
          message: data.message,
        });
      } catch {}
    });
    es.addEventListener('security_config_updated', syncNow);

    return () => es.close();
  }, [isFinished, isCancelled, applySessionUpdate, triggerSound, showToast]);

  // 4. Online / Offline Monitor
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      showToast('Koneksi Terhubung Kembali', 'Sesi ujian Anda berhasil disinkronkan ke server.', 'info');
      apiRequest('/api/student/session', { tokenType: 'student' })
        .then((r) => applySessionUpdate(r.session))
        .catch(() => {});
    };
    const onOffline = () => {
      setIsOnline(false);
      triggerSound('warning');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [applySessionUpdate, showToast, triggerSound]);

  // 5. Screen Wake Lock (keeps Android/tablet awake while reading exam questions)
  useEffect(() => {
    if (!isOngoing) return;
    return createScreenWakeLock();
  }, [isOngoing]);

  // 6. Anti Multi-Tab Guard (BroadcastChannel + localStorage)
  useEffect(() => {
    if (!isOngoing || !secCfg.enable_anti_multi_tab || !session?.id) return;
    return createMultiTabGuard(session.id, (reason) => {
      reportViolation('multi_tab_attempt', reason);
    });
  }, [isOngoing, secCfg.enable_anti_multi_tab, session?.id, reportViolation]);

  // 6a. Anti Notifikasi, Bubble Chat & Layar Mengambang (Floating Overlay / PiP Guard)
  useEffect(() => {
    if (!isOngoing || googleAuthMode || secCfg.enable_anti_notification_bubble === false) {
      setOverlayShield(null);
      overlayGuardRef.current = null;
      return;
    }
    const guard = createNotificationBubbleGuard({
      onOverlayDetected: ({ type, reason }) => {
        if (googleAuthRef.current) return;
        // If student just clicked "Sign in / Masuk" inside Google Forms on initial load -> enter safe Google Login Mode!
        if (type === 'notification_bubble_overlay' && shouldAutoAllowGoogleSignIn()) {
          enterGoogleLoginMode({ auto: true, openGoogleTab: false });
          return;
        }
        triggerSound('danger');
        setOverlayShield({ type, reason, detectedAt: Date.now() });
        reportViolation(type, reason);
      },
      onOverlayCleared: () => {
        reportReturnFromViolation();
      },
    });
    overlayGuardRef.current = guard;
    return () => {
      guard.destroy();
      overlayGuardRef.current = null;
    };
  }, [
    isOngoing,
    googleAuthMode,
    secCfg.enable_anti_notification_bubble,
    shouldAutoAllowGoogleSignIn,
    enterGoogleLoginMode,
    reportViolation,
    reportReturnFromViolation,
    triggerSound,
  ]);

  // 6b. Strict Fullscreen Lock: Keyboard Lock API (Esc/F11), History Back-Button Trap & BeforeUnload Close Guard
  //     Locks Escape/F11/Back/Close while exam is ongoing until Google Form submission is completed!
  useEffect(() => {
    const strictFsLock = Boolean(
      isOngoing && !googleAuthMode && exam?.require_fullscreen && secCfg.enable_fullscreen_lock !== false
    );
    if (!strictFsLock) {
      unlockExamKeyboard();
      setKbLocked(false);
      return;
    }

    // Engage W3C Keyboard Lock (Esc, F11, F5, F12) so pressing Esc/F11 cannot exit fullscreen
    if (isCurrentlyFullscreen()) {
      lockExamKeyboard().then((locked) => setKbLocked(locked));
    }

    // Trap Browser / Android Hardware Back Button
    const lockHistory = () => {
      try {
        window.history.pushState({ examLock: true }, '', window.location.href);
      } catch {}
    };
    lockHistory();
    const handlePopState = () => {
      lockHistory();
      triggerSound('warning');
      showToast(
        'Tombol Kembali Diblokir',
        'Anda tidak dapat keluar dari halaman ujian sebelum selesai mengirim Google Forms.',
        'danger'
      );
    };

    // Guard against closing tab or refreshing page before submitting
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = 'Ujian masih berlangsung! Anda tidak diizinkan keluar sebelum menyelesaikan & mengirim Google Forms.';
      return e.returnValue;
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      unlockExamKeyboard();
      setKbLocked(false);
    };
  }, [isOngoing, googleAuthMode, exam?.require_fullscreen, secCfg.enable_fullscreen_lock, triggerSound, showToast]);

  // 7. Comprehensive Built-in Strict Security Engine
  //    (Fullscreen, Anti Split-Screen, Visibility, Blur, Screenshot/Print, Copy-Paste, DevTools)
  useEffect(() => {
    if (!isOngoing) return;

    baselineViewportRef.current = { width: window.innerWidth, height: window.innerHeight };

    const checkSplitAndDevTools = () => {
      if (googleAuthRef.current) return;
      if (secCfg.enable_anti_split_screen) {
        const split = detectSplitScreenState(baselineViewportRef.current);
        if (split.detected) {
          setSplitScreenAlert((prev) => {
            if (!prev) {
              reportViolation(split.type, split.reason);
            }
            return split;
          });
        } else {
          setSplitScreenAlert((prev) => {
            if (prev) reportReturnFromViolation();
            return null;
          });
        }
      }

      if (secCfg.enable_anti_devtools && detectDockedDevTools()) {
        reportViolation('devtools_suspect', 'Terdeteksi panel Developer Tools terbuka di jendela browser.');
      }
    };

    const handleFsChange = () => {
      const nowFs = isCurrentlyFullscreen();
      setIsFs(nowFs);
      if (googleAuthRef.current) return;
      if (!nowFs && sessionRef.current?.exam?.require_fullscreen) {
        if (shouldAutoAllowGoogleSignIn()) {
          enterGoogleLoginMode({ auto: true, openGoogleTab: false });
          return;
        }
        setKbLocked(false);
        reportViolation(
          'exit_fullscreen',
          'Siswa keluar dari Mode Layar Penuh sebelum menyelesaikan & mengirim Google Forms.'
        );
      } else if (nowFs) {
        if (secCfg.enable_fullscreen_lock !== false) {
          lockExamKeyboard().then((locked) => setKbLocked(locked));
        }
        baselineViewportRef.current = { width: window.innerWidth, height: window.innerHeight };
        setSplitScreenAlert(null);
        reportReturnFromViolation();
      }
    };

    const handleVisibility = () => {
      if (googleAuthRef.current) return;
      if (document.hidden) {
        if (shouldAutoAllowGoogleSignIn()) {
          enterGoogleLoginMode({ auto: true, openGoogleTab: false });
          return;
        }
        reportViolation('page_hidden', 'Siswa berpindah tab browser atau beralih ke aplikasi lain.');
      } else {
        reportReturnFromViolation();
      }
    };

    // Crucial for iPhone (iOS Safari) when student swipes Home / opens App Switcher / switches app
    const handlePageHide = () => {
      if (googleAuthRef.current) return;
      if (shouldAutoAllowGoogleSignIn()) {
        enterGoogleLoginMode({ auto: true, openGoogleTab: false });
        return;
      }
      reportViolation('page_hidden', 'Siswa meninggalkan halaman ujian (beralih aplikasi / tombol Home).');
    };

    const handleBlur = () => {
      if (googleAuthRef.current) return;
      // When Anti Notifikasi/Bubble Chat guard is active, it handles blur with the richer overlay shield
      if (secCfg.enable_anti_notification_bubble !== false) return;
      // Only report when OS focus truly left the browser (clicking inside Google Forms keeps document.hasFocus() === true!)
      setTimeout(() => {
        if (googleAuthRef.current || document.hidden) return;
        if (document.hasFocus()) return;
        if (shouldAutoAllowGoogleSignIn()) {
          enterGoogleLoginMode({ auto: true, openGoogleTab: false });
          return;
        }
        reportViolation('window_blur', 'Jendela ujian kehilangan fokus (kemungkinan membuka notifikasi/aplikasi/overlay lain).');
      }, 240);
    };

    const handleFocus = () => {
      if (!document.hidden && (isCurrentlyFullscreen() || !sessionRef.current?.exam?.require_fullscreen)) {
        checkSplitAndDevTools();
        reportReturnFromViolation();
      }
    };

    const handleContextMenu = (e) => {
      e.preventDefault();
    };

    const handleCopyCutPaste = (e) => {
      if (!secCfg.enable_anti_copy_paste) return;
      if (internalCopyRef.current) return;
      // Allow typing inside our own direct-finish NISN confirmation input
      if (e.target && e.target.tagName === 'INPUT') return;
      e.preventDefault();
      reportViolation('copy_paste_attempt', `Mencoba melakukan aksi ${e.type.toUpperCase()} di halaman ujian.`);
    };

    const handleDragStart = (e) => {
      e.preventDefault();
    };

    const triggerScreenshotShield = (reason) => {
      setPrivacyBlur(true);
      try {
        navigator.clipboard?.writeText?.('').catch(() => {});
      } catch {}
      reportViolation('screenshot_attempt', reason);
      setTimeout(() => setPrivacyBlur(false), 2600);
    };

    const handleKeyDown = (e) => {
      const key = (e.key || '').toLowerCase();

      // Strict Fullscreen Lock: Block Escape, F11, F5, Ctrl+R, Ctrl+W, Ctrl+T, Ctrl+N
      if (googleAuthRef.current) return;
      if (secCfg.enable_fullscreen_lock !== false && sessionRef.current?.exam?.require_fullscreen) {
        if (
          key === 'escape' ||
          key === 'f11' ||
          key === 'f5' ||
          ((e.ctrlKey || e.metaKey) && ['r', 'w', 't', 'n'].includes(key))
        ) {
          e.preventDefault();
          e.stopPropagation();
          triggerSound('warning');
          showToast(
            'Layar Penuh Terkunci',
            'Tombol keluar layar penuh (Esc/F11) dan tutup/refresh tab dikunci hingga Anda selesai mengirim Google Forms.',
            'danger'
          );
          return;
        }
      }

      // Anti Screenshot / Print / Save
      if (secCfg.enable_anti_screenshot) {
        if (
          key === 'printscreen' ||
          ((e.ctrlKey || e.metaKey) && ['p', 's'].includes(key)) ||
          ((e.ctrlKey || e.metaKey) && e.shiftKey && ['s', '3', '4', '5'].includes(key))
        ) {
          e.preventDefault();
          triggerScreenshotShield(`Mencoba tombol tangkapan layar / cetak (${e.key}).`);
          return;
        }
      }

      // Anti DevTools / View Source
      if (secCfg.enable_anti_devtools) {
        if (
          key === 'f12' ||
          ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
          ((e.ctrlKey || e.metaKey) && key === 'u')
        ) {
          e.preventDefault();
          reportViolation('devtools_suspect', `Mencoba membuka DevTools/Source (${e.key}).`);
          return;
        }
      }

      // Anti Copy / Paste keyboard shortcuts outside input fields
      if (secCfg.enable_anti_copy_paste && (e.ctrlKey || e.metaKey) && ['c', 'v', 'x'].includes(key)) {
        if (e.target && e.target.tagName === 'INPUT') return;
        e.preventDefault();
        reportViolation('copy_paste_attempt', `Mencoba pintasan Ctrl+${key.toUpperCase()} di halaman ujian.`);
      }
    };

    const handleKeyUp = (e) => {
      if (secCfg.enable_anti_screenshot && (e.key === 'PrintScreen' || e.keyCode === 44)) {
        triggerScreenshotShield('Tombol PrintScreen terdeteksi ditekan.');
      }
    };

    const unsubFs = onFullscreenChange(handleFsChange);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('resize', checkSplitAndDevTools);
    window.addEventListener('orientationchange', checkSplitAndDevTools);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('copy', handleCopyCutPaste);
    document.addEventListener('cut', handleCopyCutPaste);
    document.addEventListener('paste', handleCopyCutPaste);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);

    const periodicCheck = setInterval(checkSplitAndDevTools, 1200);

    return () => {
      clearInterval(periodicCheck);
      unsubFs();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('resize', checkSplitAndDevTools);
      window.removeEventListener('orientationchange', checkSplitAndDevTools);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('copy', handleCopyCutPaste);
      document.removeEventListener('cut', handleCopyCutPaste);
      document.removeEventListener('paste', handleCopyCutPaste);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [
    isOngoing,
    secCfg.enable_fullscreen_lock,
    secCfg.enable_anti_split_screen,
    secCfg.enable_anti_notification_bubble,
    secCfg.enable_anti_screenshot,
    secCfg.enable_anti_copy_paste,
    secCfg.enable_anti_devtools,
    shouldAutoAllowGoogleSignIn,
    enterGoogleLoginMode,
    reportViolation,
    reportReturnFromViolation,
    triggerSound,
    showToast,
  ]);

  async function handleReenterFullscreen() {
    const ok = await enterFullscreen(document.documentElement);
    setIsFs(ok || isCurrentlyFullscreen());
    if (ok) {
      setSplitScreenAlert(null);
      await reportReturnFromViolation();
      setWarningModal(null);
    }
  }

  async function handleCopyOfficial(label, val) {
    try {
      internalCopyRef.current = true;
      await navigator.clipboard.writeText(val);
      setCopiedField(label);
      setTimeout(() => setCopiedField(''), 1800);
    } catch {} finally {
      setTimeout(() => {
        internalCopyRef.current = false;
      }, 250);
    }
  }

  function handleOpenFinishDialog() {
    setFinishError('');
    setConfirmSubmittedCheck(false);
    setConfirmNisnLast4('');
    if (isDirectMode) {
      setFinishModalOpen(true);
    } else {
      handleSubmitFinish(true, '');
    }
  }

  async function handleSubmitFinish(confirmed = confirmSubmittedCheck, nisn4 = confirmNisnLast4) {
    setFinishError('');
    if (isDirectMode) {
      if (!confirmed) {
        setFinishError('Centang pernyataan bahwa Anda sudah menekan tombol KIRIM/SUBMIT di dalam Google Forms.');
        return;
      }
      const expected4 = String(student?.nisn || '').slice(-4);
      if (nisn4.trim() !== expected4) {
        setFinishError('4 digit terakhir NISN tidak cocok. Masukkan 4 angka terakhir NISN Anda untuk konfirmasi.');
        return;
      }
    }

    setSubmittingClaim(true);
    setClaimBanner('');
    try {
      const res = await apiRequest('/api/student/exam/claim-submitted', {
        method: 'POST',
        tokenType: 'student',
        body: {
          confirmed_submitted: true,
          confirm_nisn_last4: nisn4.trim(),
        },
      });
      setFinishModalOpen(false);
      applySessionUpdate(res.session);
      setClaimBanner(res.message || '');
      if (res.verified) {
        triggerSound('success');
        leaveFullscreen();
      }
    } catch (err) {
      setFinishError(err.message || 'Gagal menyelesaikan ujian.');
      setClaimBanner(err.message || 'Gagal memeriksa status verifikasi.');
    } finally {
      setSubmittingClaim(false);
    }
  }

  async function handleResumeFromWaiting() {
    try {
      const res = await apiRequest('/api/student/exam/resume-from-waiting', {
        method: 'POST',
        tokenType: 'student',
      });
      applySessionUpdate(res.session);
      if (exam?.require_fullscreen && !isCurrentlyFullscreen()) {
        await enterFullscreen(document.documentElement);
      }
    } catch (err) {
      setClaimBanner(err.message || 'Tidak dapat kembali ke halaman soal.');
    }
  }

  // Automatic direct redirect to Login page as soon as exam submission is completed (status === 'selesai')
  useEffect(() => {
    if (!isFinished || finishRedirectedRef.current) return;
    finishRedirectedRef.current = true;
    unlockExamKeyboard();
    leaveFullscreen();
    triggerSound('success');

    const noticePayload = {
      tone: 'success',
      title: 'Ujian Selesai & Jawaban Google Forms Terkirim',
      message: `Terima kasih, ${student?.full_name || 'Peserta'}. Jawaban Google Forms untuk ujian "${
        exam?.title || 'Ujian'
      }" telah berhasil dikirim dan tercatat di server. Anda telah dialihkan ke halaman Login.`,
    };

    const timer = setTimeout(() => {
      onExitToLogin(noticePayload);
    }, 600);
    return () => clearTimeout(timer);
  }, [isFinished, student?.full_name, exam?.title, onExitToLogin, triggerSound]);

  // Countdown & automatic redirect to Login page after max-violation reset
  useEffect(() => {
    if (!resetRedirect) return;
    if (resetRedirect.seconds <= 0) {
      leaveFullscreen();
      if (onForceResetLogout) onForceResetLogout(resetRedirect.message);
      else onExitToLogin();
      return;
    }
    const t = setTimeout(() => {
      setResetRedirect((prev) => (prev ? { ...prev, seconds: prev.seconds - 1 } : null));
    }, 1000);
    return () => clearTimeout(t);
  }, [resetRedirect, onForceResetLogout, onExitToLogin]);

  // ==================== MAX VIOLATIONS RESET & AUTO-LOGOUT OVERLAY ====================
  if (resetRedirect) {
    return (
      <div className="min-h-screen bg-cyber-grid flex items-center justify-center p-4">
        <div className="glass-panel max-w-lg w-full rounded-3xl p-6 sm:p-8 border-rose-500/70 shadow-2xl shadow-rose-950/50 text-center space-y-5">
          <div className="flex justify-center">
            <div className="w-20 h-20 rounded-full bg-rose-500/20 border-2 border-rose-500 flex items-center justify-center animate-pulse">
              <ShieldAlert className="w-10 h-10 text-rose-400" />
            </div>
          </div>
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full text-xs font-extrabold bg-rose-500/25 text-rose-200 border border-rose-500/50">
              {resetRedirect.accountLocked ? 'AKUN TERKUNCI — PELANGGARAN MAKSIMAL' : 'PELANGGARAN MAKSIMAL — SOAL DIRESET'}
            </span>
            <h1 className="text-2xl font-extrabold text-white">
              {resetRedirect.accountLocked
                ? 'Akun Anda Dikunci & Soal Direset'
                : 'Sesi Ujian & Soal Direset Otomatis'}
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">{resetRedirect.message}</p>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 text-xs text-amber-300 font-semibold">
            Mengalihkan kembali ke halaman Login dalam{' '}
            <span className="font-mono-timer text-base text-white">{resetRedirect.seconds}</span> detik...
          </div>
          <button
            type="button"
            onClick={() => {
              leaveFullscreen();
              if (onForceResetLogout) onForceResetLogout(resetRedirect.message);
              else onExitToLogin();
            }}
            className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-rose-600 to-orange-600 hover:from-rose-500 hover:to-orange-500 text-white font-extrabold text-sm cursor-pointer"
          >
            Kembali ke Halaman Login Sekarang
          </button>
        </div>
      </div>
    );
  }

  // ==================== AUTO-LOCKED BY VIOLATIONS SCREEN ====================
  if (isLockedViolation) {
    return (
      <div className="min-h-screen bg-cyber-grid flex items-center justify-center p-4">
        <div className="glass-panel max-w-lg w-full rounded-3xl p-6 sm:p-8 border-rose-500/60 text-center space-y-5">
          <div className="flex justify-center">
            <div className="w-20 h-20 rounded-full bg-rose-500/20 border-2 border-rose-500 flex items-center justify-center animate-pulse">
              <Lock className="w-10 h-10 text-rose-400" />
            </div>
          </div>
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
              SESI TERKUNCI OTOMATIS
            </span>
            <h1 className="text-2xl font-extrabold text-white">Batas Pelanggaran Tercapai</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Sesi ujian Anda dikunci sementara oleh sistem keamanan karena mencapai batas pelanggaran (
              <strong>
                {session.violation_count}/{exam?.max_violations || 3}
              </strong>
              ). Hubungi pengawas/proktor ruangan agar sesi dibuka kembali dari Dashboard Admin.
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 text-xs text-slate-300 space-y-1">
            <p>
              Peserta: <strong className="text-white">{student?.full_name}</strong> ({student?.nisn})
            </p>
            <p>
              Halaman ini akan otomatis terbuka begitu pengawas menekan tombol <strong>Buka Kunci Pelanggaran</strong>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ==================== FINAL STATUS SCREENS (SELESAI / WAKTU HABIS / DIBATALKAN) ====================
  if (isFinished || isTimeout || isCancelled) {
    const stMeta = EXAM_STATUS_META[session.status] || EXAM_STATUS_META.selesai;
    const subMeta = SUBMISSION_STATUS_META[session.submission_status] || SUBMISSION_STATUS_META.sudah_mengirim;

    return (
      <div className="min-h-screen bg-cyber-grid flex items-center justify-center p-4">
        <div className="glass-panel max-w-xl w-full rounded-3xl p-6 sm:p-8 text-center space-y-6">
          <div className="flex justify-center">
            {isFinished ? (
              <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center shadow-lg shadow-emerald-500/20">
                <CheckCircle2 className="w-10 h-10 text-emerald-400" />
              </div>
            ) : isTimeout ? (
              <div className="w-20 h-20 rounded-full bg-amber-500/20 border-2 border-amber-400 flex items-center justify-center">
                <Clock className="w-10 h-10 text-amber-400" />
              </div>
            ) : (
              <div className="w-20 h-20 rounded-full bg-rose-500/20 border-2 border-rose-400 flex items-center justify-center">
                <XCircle className="w-10 h-10 text-rose-400" />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <span className={`inline-block px-3 py-1 rounded-full text-xs font-bold border ${stMeta.cls}`}>
              {stMeta.label}
            </span>
            <h1 className="text-2xl font-extrabold text-white">
              {isFinished
                ? 'Ujian Selesai & Tercatat di Server'
                : isTimeout
                ? 'Waktu Ujian Telah Berakhir'
                : 'Sesi Ujian Dibatalkan Admin'}
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              {isFinished
                ? 'Jawaban Google Forms Anda telah terkirim dan dicatat di server. Mengalihkan secara langsung ke halaman Login...'
                : isTimeout
                ? 'Durasi ujian berdasarkan waktu server telah habis sehingga halaman soal ditutup otomatis.'
                : session.admin_notes || 'Sesi ujian Anda telah dihentikan oleh pengawas/administrator.'}
            </p>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 text-left space-y-2.5 text-xs sm:text-sm">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Nama Peserta</span>
              <span className="font-semibold text-white">{student?.full_name}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">NISN / Kelas</span>
              <span className="font-mono-timer text-cyan-300">
                {student?.nisn} ({student?.class_name})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Ujian</span>
              <span className="font-semibold text-white text-right">{exam?.title}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Status Pengiriman</span>
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${subMeta.cls}`}>
                {subMeta.label}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Waktu Selesai</span>
              <span className="text-slate-200">{formatDateTimeID(session.verified_at || session.ended_at)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Catatan Pelanggaran</span>
              <span className={session.violation_count > 0 ? 'text-amber-300 font-bold' : 'text-emerald-300 font-semibold'}>
                {session.violation_count} kali
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              leaveFullscreen();
              onExitToLogin();
            }}
            className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-sm transition cursor-pointer"
          >
            Kembali ke Halaman Login Portal
          </button>
        </div>
      </div>
    );
  }

  // ==================== OPTIONAL WAITING FOR GOOGLE SHEETS VERIFICATION SCREEN ====================
  if (isWaiting) {
    return (
      <div className="min-h-screen bg-cyber-grid flex items-center justify-center p-4">
        <div className="glass-panel max-w-xl w-full rounded-3xl p-6 sm:p-8 text-center space-y-6">
          <div className="flex justify-center">
            <div className="w-20 h-20 rounded-full bg-amber-500/15 border-2 border-amber-400/70 flex items-center justify-center">
              <Loader2 className="w-10 h-10 text-amber-400 animate-spin" />
            </div>
          </div>

          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
              Menunggu Verifikasi Google Sheets
            </span>
            <h1 className="text-2xl font-extrabold text-white">Memverifikasi Pengiriman Google Forms...</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Sekolah mengaktifkan mode verifikasi ketat Google Sheets. Menunggu konfirmasi otomatis dari Google Apps Script
              atau verifikasi manual oleh pengawas.
            </p>
          </div>

          {claimBanner && (
            <div className="p-3.5 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-200 text-xs sm:text-sm text-left">
              {claimBanner}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              disabled={submittingClaim}
              onClick={() => handleSubmitFinish(true, '')}
              className="flex-1 py-3 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${submittingClaim ? 'animate-spin' : ''}`} />
              <span>Cek Status Verifikasi</span>
            </button>

            {remainingSeconds > 0 && (
              <button
                type="button"
                onClick={handleResumeFromWaiting}
                className="flex-1 py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 border border-slate-700 transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kembali ke Formulir Soal</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ==================== ACTIVE STRICT EXAM ROOM ====================
  const timerUrgent = remainingSeconds <= 180;
  const timerWarning = remainingSeconds > 180 && remainingSeconds <= 600;
  const maxViolations = exam?.max_violations || 3;
  const iosMobileStrict = needsMobileStrictFallback();
  const needFsLock = Boolean(exam?.require_fullscreen && !iosMobileStrict && !isFs && !googleAuthMode);
  const watermarkLabel = `${student?.full_name || ''} • ${student?.nisn || ''} • ${student?.class_name || ''} • ${
    config?.school_name || 'SMA KHAIRUL ULUM'
  }`;

  return (
    <div className="exam-mobile-lock w-screen overflow-hidden bg-slate-950 flex flex-col select-none">
      {/* Top Sticky Exam Header */}
      <header className="shrink-0 bg-slate-900/95 border-b border-slate-800 px-3 sm:px-5 py-2.5 z-20">
        <div className="flex items-center justify-between gap-2 sm:gap-4">
          {/* School + Student Identity */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <img
              src={config?.app_logo || '/logo-sma-ku.svg'}
              alt="Logo"
              className="w-8 h-8 sm:w-9 sm:h-9 object-contain rounded-lg shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] sm:text-xs font-extrabold tracking-wider text-cyan-400 uppercase truncate">
                  {config?.school_name || 'SMA KHAIRUL ULUM'}
                </span>
                <span className="hidden md:inline text-slate-600">&bull;</span>
                <span className="hidden md:inline text-xs font-semibold text-slate-300 truncate">
                  {exam?.subject_name} ({exam?.teacher_name})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 text-xs sm:text-sm font-bold text-white truncate">
                <span className="truncate">{student?.full_name}</span>
                <span className="text-[11px] font-mono-timer text-cyan-300 font-medium">{student?.nisn}</span>
                <span className="hidden sm:inline px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-semibold">
                  {student?.class_name}
                </span>
              </div>
            </div>
          </div>

          {/* Timer + Sound Toggle + Finish Action */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              title={soundEnabled ? 'Matikan suara notifikasi' : 'Aktifkan suara notifikasi'}
              className="p-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer hidden sm:inline-flex"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-cyan-400" /> : <VolumeX className="w-4 h-4 text-slate-500" />}
            </button>

            {isGoogleFormExam && (
              <button
                type="button"
                onClick={() => enterGoogleLoginMode({ auto: false, openGoogleTab: true })}
                title="Klik jika Google Forms meminta Login akun Google agar TIDAK terbaca pelanggaran"
                className="px-2.5 sm:px-3 py-2 rounded-xl bg-sky-600/25 hover:bg-sky-600/40 text-sky-200 border border-sky-500/50 font-bold text-[11px] sm:text-xs inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 text-sky-300" />
                <span className="hidden md:inline">Login Google</span>
                <span className="md:hidden">Google</span>
              </button>
            )}

            <div
              className={`px-3 sm:px-4 py-1.5 rounded-xl border flex items-center gap-2 ${
                timerUrgent
                  ? 'bg-rose-500/20 border-rose-500 text-rose-200 animate-pulse'
                  : timerWarning
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                  : 'bg-slate-950 border-cyan-500/40 text-cyan-300'
              }`}
              title="Timer tersinkronisasi langsung dengan waktu server"
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span className="font-mono-timer text-sm sm:text-lg font-extrabold tracking-wider">
                {formatTimer(remainingSeconds)}
              </span>
            </div>

            <button
              type="button"
              disabled={submittingClaim}
              onClick={handleOpenFinishDialog}
              className="px-3 sm:px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-lg shadow-emerald-900/30 transition cursor-pointer"
              title="Klik setelah menekan tombol Kirim/Submit di dalam Google Forms"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isDirectMode ? 'Selesai & Kumpulkan' : 'Sudah Kirim Form'}</span>
              <span className="sm:hidden">Selesai</span>
            </button>
          </div>
        </div>

        {/* Built-in Live Security Indicators Bar */}
        <div className="mt-2 pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                isFs || iosMobileStrict
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
              }`}
            >
              <Lock className="w-3 h-3" />
              {iosMobileStrict
                ? 'Mode Ketat iOS Aktif'
                : isFs
                ? kbLocked
                  ? 'Layar Penuh Terkunci (Esc/F11)'
                  : 'Layar Penuh Terkunci'
                : 'Keluar Fullscreen!'}
            </span>

            {secCfg.enable_anti_split_screen && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                  splitScreenAlert
                    ? 'bg-rose-500/25 text-rose-200 border-rose-500 animate-pulse'
                    : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                }`}
              >
                <MonitorOff className="w-3 h-3" />
                {splitScreenAlert ? 'Split-Screen!' : 'Anti Split-Screen'}
              </span>
            )}

            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                isOnline
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                  : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
              }`}
            >
              {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {isOnline ? 'Online' : 'Offline'}
            </span>

            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                session.is_flagged_risk
                  ? 'bg-rose-600/30 text-rose-200 border-rose-500'
                  : session.violation_count > 0
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              <ShieldAlert className="w-3 h-3" />
              Pelanggaran: {session.violation_count}/{maxViolations}
              {session.is_flagged_risk ? ' (BERISIKO)' : ''}
            </span>
          </div>

          {/* Quick Copy Credentials for Google Forms + Reload Form + Info Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                iframeLoadCountRef.current = 0;
                setIframeLoaded(false);
                setIframeReloadNonce((n) => n + 1);
              }}
              title="Muat ulang formulir Google Forms jika soal belum tampil"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-200 border border-slate-700 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span className="hidden sm:inline">Muat Ulang Soal</span>
            </button>
            <button
              type="button"
              onClick={() => setShowFormHelp((v) => !v)}
              title="Bantuan jika formulir Google Forms tidak muncul"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/35 cursor-pointer"
            >
              <span>Soal Tidak Muncul?</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopyOfficial('nisn', student?.nisn || '')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
              title="Salin NISN resmi"
            >
              {copiedField === 'nisn' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-cyan-400" />}
              <span>NISN: {student?.nisn}</span>
            </button>

            <button
              type="button"
              onClick={() => handleCopyOfficial('code', exam?.exam_code || '')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
              title="Salin Kode Ujian resmi"
            >
              {copiedField === 'code' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-cyan-400" />}
              <span>Kode: {exam?.exam_code}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowInfoBar((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              <span>Info</span>
              {showInfoBar ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
        </div>

        {showInfoBar && (
          <div className="mt-2 p-3 rounded-xl bg-slate-950/90 border border-slate-800 grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
            <div>
              <span className="text-slate-500 block">Nama Ujian</span>
              <span className="text-white font-semibold">{exam?.title}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Mata Pelajaran / Guru</span>
              <span className="text-slate-200">
                {exam?.subject_name} &bull; {exam?.teacher_name}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Tanggal Ujian</span>
              <span className="text-slate-200">{formatDateID(exam?.exam_date)}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Jam Mulai – Berakhir</span>
              <span className="font-mono-timer text-slate-200">
                {exam?.start_time} – {exam?.end_time}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Proteksi Aktif</span>
              <span className="text-emerald-300 font-semibold">
                Fullscreen, Anti Split-Screen, Anti Notifikasi/Bubble Chat, Anti-Tab, Watermark
              </span>
            </div>
          </div>
        )}
        {showFormHelp && (
          <div className="mt-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2.5">
            <p className="flex-1 min-w-[240px] leading-relaxed">
              <strong>Jika Google Forms tampak putih / menolak terhubung:</strong> (1) Klik{' '}
              <strong>Login Google</strong> lalu masuk ke akun Google Anda, lalu klik{' '}
              <strong>Muat Ulang Soal</strong>. (2) Jika memakai Safari iPhone/Mode Penyamaran, pastikan cookie Google
              diizinkan atau minta Admin menonaktifkan opsi <em>Batasi 1 tanggapan / Upload File</em> pada setelan Google
              Forms.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              {isGoogleFormExam && (
                <button
                  type="button"
                  onClick={() => {
                    setShowFormHelp(false);
                    enterGoogleLoginMode({ auto: false, openGoogleTab: true });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold cursor-pointer"
                >
                  Login Google (Aman)
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  iframeLoadCountRef.current = 0;
                  setIframeLoaded(false);
                  setIframeReloadNonce((n) => n + 1);
                  setShowFormHelp(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold cursor-pointer"
              >
                Muat Ulang Soal
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Embedded Google Forms Container (Full Viewport Height, Zero Sandbox Restrictions for Seamless Google Forms Rendering) */}
      <main className="flex-1 min-h-0 relative bg-white ios-iframe-scroll">
        {!iframeLoaded && !needFsLock && !overlayShield && !googleAuthMode && (
          <div className="absolute inset-0 z-10 bg-slate-950/85 flex flex-col items-center justify-center gap-3 p-6 text-center text-white pointer-events-none">
            <Loader2 className="w-9 h-9 text-cyan-400 animate-spin" />
            <p className="text-sm font-bold">Memuat Formulir Soal Google Forms...</p>
            <p className="text-xs text-slate-400 max-w-sm">
              Mohon tunggu beberapa detik. Jika formulir tidak muncul, klik tombol <strong>Muat Ulang Soal</strong> atau{' '}
              <strong>Soal Tidak Muncul?</strong> di bilah atas.
            </p>
          </div>
        )}

        <iframe
          key={`${session?.session_token || exam?.embed_url}-${iframeReloadNonce}`}
          ref={iframeRef}
          onLoad={() => {
            setIframeLoaded(true);
            iframeLoadCountRef.current += 1;
            if (iframeLoadCountRef.current >= 2 && isOngoing && !googleAuthRef.current) {
              setShowPostSubmitHint(true);
            }
          }}
          src={iframeSrc}
          title={exam?.title || 'Formulir Ujian Google Forms'}
          frameBorder="0"
          marginHeight="0"
          marginWidth="0"
          loading="eager"
          referrerPolicy="strict-origin-when-cross-origin"
          allow="fullscreen; clipboard-write"
          className={`absolute inset-0 w-full h-full border-0 bg-white transition duration-200 ${
            needFsLock || overlayShield
              ? 'invisible pointer-events-none'
              : privacyBlur || splitScreenAlert
              ? 'blur-xl scale-95 pointer-events-none'
              : ''
          }`}
        >
          Memuat formulir ujian...
        </iframe>

        {/* Dynamic Anti-Leak Identity Watermark (transparent, non-interactive) */}
        {secCfg.enable_watermark && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none absolute inset-0 z-10 overflow-hidden opacity-[0.075] grid grid-cols-2 sm:grid-cols-3 gap-12 p-6"
          >
            {Array.from({ length: 9 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-center -rotate-24 text-[11px] sm:text-xs font-extrabold tracking-widest text-slate-900 uppercase text-center whitespace-nowrap"
              >
                {watermarkLabel}
              </div>
            ))}
          </div>
        )}

        {/* Authorized Google Forms Account Login Banner Overlay (0 Violations!) */}
        {googleAuthMode && (
          <div className="fixed inset-0 z-[9990] bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-center p-5 text-center text-white">
            <div className="max-w-md w-full glass-panel rounded-3xl p-6 border border-sky-400/50 space-y-4 shadow-2xl">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-sky-500/20 border border-sky-400/50 flex items-center justify-center">
                <LogIn className="w-7 h-7 text-sky-300" />
              </div>
              <div>
                <span className="inline-block px-3 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[11px] font-bold uppercase tracking-wider mb-2">
                  Aman &bull; Tidak Dihitung Pelanggaran
                </span>
                <h3 className="text-lg font-extrabold text-white">Mode Login Akun Google Forms</h3>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                  Silakan selesaikan proses <strong>Login Akun Google</strong> pada tab atau jendela Google yang terbuka.
                  Selama mode ini aktif, keluar layar penuh / pindah tab login Google <strong>tidak terbaca pelanggaran</strong>.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 text-xs text-sky-200 font-semibold">
                Sisa waktu izin login Google:{' '}
                <span className="font-mono-timer text-base text-white">{formatTimer(googleAuthMode.secondsLeft)}</span>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() =>
                    window.open(
                      'https://accounts.google.com/ServiceLogin?continue=https://docs.google.com/forms/',
                      '_blank',
                      'noopener'
                    )
                  }
                  className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-200 border border-sky-500/40 text-xs font-bold cursor-pointer"
                >
                  Buka Halaman Login Google (Jika Belum Terbuka)
                </button>
                <button
                  type="button"
                  onClick={() => resumeFromGoogleLogin(true)}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-600 hover:from-emerald-400 hover:to-cyan-500 text-white text-xs sm:text-sm font-extrabold cursor-pointer"
                >
                  Sudah Login Google &rarr; Muat Ulang Soal &amp; Lanjutkan Ujian
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Anti-Screenshot Temporary Privacy Shield */}
        {privacyBlur && (
          <div className="absolute inset-0 z-30 bg-slate-950/90 backdrop-blur-xl flex flex-col items-center justify-center p-6 text-center text-white">
            <ShieldAlert className="w-12 h-12 text-rose-400 mb-3" />
            <h3 className="text-lg font-extrabold">Proteksi Tangkapan Layar Aktif</h3>
            <p className="text-xs text-slate-300 max-w-md mt-1">
              Percobaan tangkapan layar atau cetak terdeteksi dan telah dicatat ke server.
            </p>
          </div>
        )}

        {/* Anti Notifikasi, Bubble Chat & Layar Mengambang Shield (Solid Curtain — hides questions completely) */}
        {overlayShield && !needFsLock && !splitScreenAlert && (
          <div className="fixed inset-0 z-[9995] bg-slate-950/98 backdrop-blur-xl flex flex-col items-center justify-center p-6 text-center text-white">
            <div className="max-w-md w-full glass-panel rounded-2xl p-6 border border-rose-500/60 space-y-4 shadow-2xl">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/20 border border-rose-500/50 flex items-center justify-center">
                <ShieldAlert className="w-8 h-8 text-rose-400" />
              </div>
              <div>
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[10px] font-bold uppercase tracking-wider mb-2">
                  Pelanggaran Tercatat Otomatis
                </span>
                <h3 className="text-lg font-extrabold text-white">
                  Notifikasi / Bubble Chat / Aplikasi Mengambang Terdeteksi!
                </h3>
                <p className="text-xs text-rose-200/90 mt-2 leading-relaxed">{overlayShield.reason}</p>
              </div>
              <p className="text-[11px] text-slate-300 bg-slate-900/90 border border-slate-800 rounded-xl p-3 leading-relaxed">
                Soal disembunyikan total selama overlay/notifikasi aktif. Dilarang menggunakan <strong>Bubble Chat</strong>{' '}
                (WhatsApp/Telegram/Messenger), <strong>Aplikasi Mengambang</strong> (Pop-up View / Floating Window / PiP),
                maupun membuka notifikasi. Aktifkan <strong>Mode Jangan Ganggu (DND)</strong> lalu klik tombol di bawah.
              </p>
              <button
                type="button"
                onClick={async () => {
                  window.focus();
                  if (!document.hasFocus()) {
                    triggerSound('warning');
                    showToast(
                      'Overlay / Bubble Chat Masih Aktif',
                      'Tutup terlebih dahulu bubble chat, notifikasi, atau aplikasi mengambang di layar Anda!',
                      'danger'
                    );
                    return;
                  }
                  setOverlayShield(null);
                  overlayGuardRef.current?.reset();
                  if (exam?.require_fullscreen && !isCurrentlyFullscreen() && !needsMobileStrictFallback()) {
                    await enterFullscreen();
                  }
                  reportReturnFromViolation();
                }}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs sm:text-sm font-extrabold cursor-pointer"
              >
                Tutup Bubble / Overlay &amp; Lanjutkan Ujian
              </button>
            </div>
          </div>
        )}

        {/* Floating Student Notification Toast (Timer reminders / Reconnected) */}
        {studentToast && (
          <div
            className={`absolute top-3 right-3 z-30 max-w-sm w-[90%] p-3.5 rounded-2xl shadow-2xl border backdrop-blur-xl text-xs flex items-start gap-2.5 ${
              studentToast.tone === 'danger'
                ? 'bg-rose-950/95 border-rose-500 text-rose-100'
                : studentToast.tone === 'warn'
                ? 'bg-amber-950/95 border-amber-500 text-amber-100'
                : 'bg-slate-900/95 border-cyan-500/60 text-cyan-100'
            }`}
          >
            <Bell className="w-4 h-4 shrink-0 mt-0.5 text-cyan-300" />
            <div className="flex-1">
              <p className="font-bold">{studentToast.title}</p>
              <p className="opacity-90 mt-0.5">{studentToast.body}</p>
            </div>
          </div>
        )}

        {/* Helpful Post-Submit Floating Bar (appears after iframe navigation, e.g. submitting Google Forms) */}
        {showPostSubmitHint && isOngoing && !finishModalOpen && !needFsLock && !overlayShield && !splitScreenAlert && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 max-w-lg w-[94%] p-3 rounded-2xl bg-emerald-950/95 border border-emerald-400/70 text-emerald-100 text-xs flex flex-wrap items-center justify-between gap-2.5 shadow-2xl backdrop-blur-xl">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Sudah selesai menekan tombol <strong>Kirim / Submit</strong> di Google Forms?</span>
            </div>
            <div className="flex items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={() => setShowPostSubmitHint(false)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold cursor-pointer"
              >
                Belum
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPostSubmitHint(false);
                  handleOpenFinishDialog();
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-extrabold cursor-pointer"
              >
                Selesai &amp; Ke Halaman Login
              </button>
            </div>
          </div>
        )}

        {/* Offline Banner */}
        {!isOnline && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 max-w-md w-[92%] p-3 rounded-xl bg-rose-950/95 border border-rose-500 text-rose-100 text-xs flex items-center gap-2.5 shadow-2xl">
            <WifiOff className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              Koneksi internet terputus. Sesi Anda tetap tersimpan di server. Hubungkan kembali internet sebelum menekan
              tombol Kirim pada Google Forms.
            </span>
          </div>
        )}
      </main>

      {/* DIRECT IN-APP FINISH CONFIRMATION MODAL (No Google Apps Script Required) */}
      {finishModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/88 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-md w-full glass-panel rounded-3xl p-6 border-emerald-500/40 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white">Konfirmasi Selesai Ujian</h2>
                <p className="text-xs text-slate-400">Penyelesaian langsung di Portal Ujian Online</p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
              <strong>Penting:</strong> Pastikan Anda sudah menekan tombol <strong>KIRIM / SUBMIT</strong> di bagian bawah
              Google Forms sebelum menyelesaikan sesi di portal. Setelah dikonfirmasi, halaman soal akan dikunci permanen.
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-900/90 border border-slate-700 cursor-pointer text-xs text-slate-200">
              <input
                type="checkbox"
                checked={confirmSubmittedCheck}
                onChange={(e) => {
                  setConfirmSubmittedCheck(e.target.checked);
                  setFinishError('');
                }}
                className="mt-0.5 accent-emerald-500 w-4 h-4"
              />
              <span>
                Saya memastikan telah menekan tombol <strong>KIRIM / SUBMIT</strong> pada Google Forms dan ingin mengakhiri
                sesi ujian sekarang.
              </span>
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Masukkan 4 Digit Terakhir NISN Anda untuk Konfirmasi
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={confirmNisnLast4}
                onChange={(e) => {
                  setConfirmNisnLast4(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setFinishError('');
                }}
                placeholder={`4 angka terakhir dari ${student?.nisn?.slice(0, -4) || '******'}XXXX`}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-sm font-mono-timer tracking-widest text-center focus:outline-none focus:border-emerald-400"
              />
            </div>

            {finishError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">
                {finishError}
              </div>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setFinishModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Kembali ke Soal
              </button>
              <button
                type="button"
                disabled={submittingClaim}
                onClick={() => handleSubmitFinish()}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                {submittingClaim ? 'Menyimpan...' : 'Ya, Selesaikan Ujian'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LIVE MESSAGE / WARNING FROM ADMIN/PROCTOR MODAL */}
      {adminNotice && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className={`max-w-md w-full glass-panel rounded-3xl p-6 space-y-4 text-center shadow-2xl ${
              adminNotice.kind === 'warning' ? 'border-rose-500/70' : 'border-cyan-500/60'
            }`}
          >
            <div className="flex justify-center">
              <div
                className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${
                  adminNotice.kind === 'warning'
                    ? 'bg-rose-500/20 border-rose-500 text-rose-400'
                    : 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                }`}
              >
                {adminNotice.kind === 'warning' ? <Bell className="w-7 h-7" /> : <Megaphone className="w-7 h-7" />}
              </div>
            </div>
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-cyan-400">
                {adminNotice.kind === 'warning' ? 'NOTIFIKASI PERINGATAN PENGAWAS' : 'PENGUMUMAN PANITIA UJIAN'}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">Dari: {adminNotice.sender}</p>
            </div>
            <p className="text-sm text-white leading-relaxed bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
              {adminNotice.message}
            </p>
            <button
              type="button"
              onClick={() => setAdminNotice(null)}
              className="w-full py-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs sm:text-sm cursor-pointer"
            >
              Saya Mengerti
            </button>
          </div>
        </div>
      )}

      {/* STRICT EXAM MODE: INESCAPABLE FULLSCREEN LOCK / ANTI SPLIT-SCREEN / VIOLATION CURTAIN */}
      {(splitScreenAlert || needFsLock || warningModal) && (
        <div
          onClick={() => {
            if (needFsLock || splitScreenAlert) handleReenterFullscreen();
          }}
          className="fixed inset-0 z-[9999] bg-slate-950 backdrop-blur-xl flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full glass-panel rounded-3xl p-6 sm:p-7 border-rose-500/60 shadow-2xl shadow-rose-950/50 space-y-5 text-center"
          >
            <div className="flex justify-center">
              <div
                className={`w-16 h-16 rounded-2xl flex items-center justify-center border ${
                  splitScreenAlert || needFsLock || warningModal?.severity === 'peringatan_serius' || session.is_flagged_risk
                    ? 'bg-rose-500/20 border-rose-500 text-rose-400 animate-pulse'
                    : 'bg-amber-500/20 border-amber-500 text-amber-400'
                }`}
              >
                {splitScreenAlert ? <MonitorOff className="w-8 h-8" /> : needFsLock ? <Lock className="w-8 h-8" /> : <AlertTriangle className="w-8 h-8" />}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-rose-400">
                {splitScreenAlert
                  ? 'PROTEKSI ANTI SPLIT-SCREEN AKTIF'
                  : needFsLock
                  ? 'KUNCI LAYAR PENUH WAJIB — SOAL DISEMBUNYIKAN'
                  : warningModal?.severity === 'peringatan_serius' || session.is_flagged_risk
                  ? 'PERINGATAN SERIUS — NOTIFIKASI TERKIRIM KE PENGAWAS'
                  : session.violation_count === 2
                  ? 'PERINGATAN KEDUA — PELANGGARAN TERCATAT'
                  : 'PERINGATAN KEAMANAN UJIAN'}
              </p>
              <h2 className="text-xl font-extrabold text-white">
                {splitScreenAlert
                  ? 'Mode Split-Screen / Jendela Mengambang Dilarang'
                  : needFsLock
                  ? 'Tidak Diizinkan Keluar dari Layar Penuh'
                  : 'Pelanggaran Aktivitas Terdeteksi'}
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                {splitScreenAlert
                  ? splitScreenAlert.reason +
                    ' Tutup aplikasi pendamping, maksimalkan browser penuh, lalu aktifkan kembali Mode Layar Penuh.'
                  : needFsLock
                  ? 'Anda tidak diizinkan keluar dari mode layar penuh sebelum selesai mengirim Google Forms. Seluruh soal disembunyikan dan pelanggaran telah dicatat di server. Klik di mana saja atau tekan tombol di bawah untuk kembali ke Layar Penuh Terkunci.'
                  : warningModal?.message ||
                    'Pelanggaran terdeteksi dan dicatat di database server beserta durasinya.'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-400">Total Pelanggaran Tercatat</span>
              <span className="font-mono-timer font-extrabold text-rose-400 text-sm">
                {session.violation_count} / {maxViolations}
              </span>
            </div>

            <div className="space-y-2.5">
              {needFsLock || splitScreenAlert ? (
                <button
                  type="button"
                  onClick={handleReenterFullscreen}
                  className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer"
                >
                  <Maximize2 className="w-4 h-4" />
                  <span>Kembali ke Layar Penuh Terkunci &amp; Lanjutkan Ujian</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    reportReturnFromViolation();
                    setWarningModal(null);
                  }}
                  className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Saya Mengerti, Kembali ke Halaman Ujian</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
