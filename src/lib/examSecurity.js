// Built-in In-App Exam Security Engine
// Covers: Anti Split-Screen / Floating Window, Anti Multi-Tab (BroadcastChannel),
// Anti Screenshot / Print / Copy-Paste, Anti DevTools heuristic, Screen Wake Lock,
// Web Audio Alert Synthesizer, and Browser Desktop Notifications.

import { isAndroidDevice, isCurrentlyFullscreen, isIOSDevice, isIPhoneOnly } from './fullscreen';

// ==================== 1. WEB AUDIO ALERT SYNTHESIZER (NO EXTERNAL FILES) ====================

let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Must be called inside a user tap/click handler (e.g. MULAI UJIAN button)
 * so iPhone Safari & Android Chrome permit subsequent Web Audio alert beeps.
 */
export function unlockMobileAudio() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore
  }
}

export function playAlertSound(kind = 'warning') {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const playBeep = (freq, startOffset, duration, vol = 0.16, type = 'sine') => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(vol, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration);
    };

    if (kind === 'danger') {
      // Urgent 3-pulse proctor/serious violation alarm
      playBeep(880, 0, 0.18, 0.22, 'sawtooth');
      playBeep(660, 0.22, 0.18, 0.22, 'sawtooth');
      playBeep(880, 0.44, 0.25, 0.24, 'sawtooth');
    } else if (kind === 'warning') {
      // Double beep warning
      playBeep(740, 0, 0.14, 0.16, 'triangle');
      playBeep(580, 0.18, 0.18, 0.16, 'triangle');
    } else if (kind === 'notice') {
      // Clean chime for admin notice / timer reminder
      playBeep(523.25, 0, 0.14, 0.14, 'sine');
      playBeep(659.25, 0.16, 0.2, 0.14, 'sine');
    } else if (kind === 'success') {
      playBeep(523.25, 0, 0.12, 0.12, 'sine');
      playBeep(659.25, 0.13, 0.12, 0.12, 'sine');
      playBeep(783.99, 0.26, 0.22, 0.14, 'sine');
    }
  } catch {
    // Audio blocked before user gesture
  }
}

// ==================== 2. BROWSER DESKTOP NOTIFICATION API ====================

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function requestNotificationPermission() {
  if (!isNotificationSupported()) return 'denied';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function showBrowserNotification(title, body, tag = 'sku-exam') {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      icon: '/logo-sma-ku.svg',
      badge: '/logo-sma-ku.svg',
      tag,
      renotify: true,
    });
  } catch {
    // ignore in restricted webviews
  }
}

// ==================== 3. ANTI SPLIT-SCREEN / FLOATING WINDOW DETECTOR ====================

/**
 * Checks whether the exam window appears to be in Split-Screen, Multi-Window,
 * or Floating Window mode across Android, iPadOS, Windows, macOS, and ChromeOS.
 * Carefully avoids false positives when a mobile virtual keyboard opens (height shrinks
 * via visualViewport while innerWidth remains full screen width).
 */
export function detectSplitScreenState(baseline = null) {
  const screenW = window.screen?.availWidth || window.screen?.width || 0;
  const screenH = window.screen?.availHeight || window.screen?.height || 0;
  const innerW = window.innerWidth || 0;
  const innerH = window.innerHeight || 0;
  const outerW = window.outerWidth || innerW;
  const outerH = window.outerHeight || innerH;
  const isTouch = (navigator.maxTouchPoints || 0) > 0;
  const isIOS = isIOSDevice();
  const isIPhone = isIPhoneOnly();
  const isAndroid = isAndroidDevice();
  const inFs = isCurrentlyFullscreen();

  // iPhone does not have OS split-screen; avoid false positives from Safari's dynamic address bar & soft keyboard
  if (isIPhone) {
    return { detected: false };
  }

  // Handle orientation swap cleanly (on mobile/tablet, screen.width can stay portrait while innerWidth is landscape)
  const expectedMaxW = Math.max(screenW, screenH);
  const expectedMinW = Math.min(screenW, screenH);
  const isLandscape = innerW > innerH;
  const activeScreenW = isTouch ? (isLandscape ? expectedMaxW : expectedMinW) : screenW;
  const activeScreenH = isTouch ? (isLandscape ? expectedMinW : expectedMaxW) : screenH;

  if (inFs) {
    if (activeScreenW > 0 && innerW < activeScreenW * 0.82) {
      return {
        detected: true,
        type: 'split_screen_detected',
        reason: `Lebar jendela ujian menyusut ke ${innerW}px dari ${activeScreenW}px (indikasi split-screen atau jendela mengambang).`,
      };
    }
    const kbOpenFs = isTouch && window.visualViewport && window.visualViewport.height < innerH * 0.85;
    if (!kbOpenFs && activeScreenH > 400 && outerH > 0 && outerH < activeScreenH * 0.78 && innerH < activeScreenH * 0.74) {
      return {
        detected: true,
        type: 'floating_window_detected',
        reason: `Tinggi jendela ujian menyusut (${innerW}x${innerH}) saat layar penuh (indikasi aplikasi mengambang / split-screen).`,
      };
    }
    return { detected: false };
  }

  // 1. iPadOS Split View / Slide Over detection (width shrinks below 84% of screen width)
  if (isIOS && activeScreenW >= 600 && innerW < activeScreenW * 0.84) {
    return {
      detected: true,
      type: 'split_screen_detected',
      reason: `iPad terdeteksi dalam mode Split View / Slide Over (${innerW}px dari ${activeScreenW}px).`,
    };
  }

  // 2. Android Horizontal Split-Screen / Freeform Floating Window (MIUI / HyperOS / Samsung Pop-up View)
  if (isAndroid && activeScreenW >= 360 && innerW < activeScreenW * 0.86) {
    return {
      detected: true,
      type: 'floating_window_detected',
      reason: `Perangkat Android terdeteksi dalam mode Aplikasi Mengambang (Floating Window / Pop-up View / Split-Screen: ${innerW}x${innerH}).`,
    };
  }

  // 3. Android Vertical Split-Screen / Floating Pop-up Window
  // Opening Android virtual keyboard shrinks visualViewport.height while outerHeight stays full screen.
  // True Split-Screen or Floating App shrinks BOTH outerHeight AND innerHeight!
  if (isAndroid && activeScreenH >= 500) {
    const keyboardLikelyOpen =
      window.visualViewport && window.visualViewport.height < innerH * 0.85;

    if (!keyboardLikelyOpen && outerH > 0 && outerH < activeScreenH * 0.78 && innerH < activeScreenH * 0.72) {
      return {
        detected: true,
        type: 'floating_window_detected',
        reason: `Perangkat Android terdeteksi dalam mode Split-Screen / Jendela Mengambang (${innerW}x${innerH} vs ${activeScreenW}x${activeScreenH}).`,
      };
    }
  }

  // 4. Desktop Split-Screen / Floating Resized Window
  if (!isTouch && screenW >= 900 && screenH >= 600) {
    if (innerW < screenW * 0.84 || outerW < screenW * 0.85 || outerH < screenH * 0.78) {
      return {
        detected: true,
        type: 'floating_window_detected',
        reason: `Jendela browser tidak penuh / mengambang (${outerW}x${outerH} dari ${screenW}x${screenH}). Kembalikan ke layar penuh.`,
      };
    }
  }

  // 5. Sudden significant width shrink compared to initial baseline (orientation-aware)
  if (!isTouch && baseline && baseline.width > 0 && innerW < baseline.width * 0.78) {
    return {
      detected: true,
      type: 'split_screen_detected',
      reason: `Ukuran layar ujian tiba-tiba menyusut dari lebar ${baseline.width}px menjadi ${innerW}px.`,
    };
  }

  return { detected: false };
}

// ==================== 4. ANTI DEVTOOLS HEURISTIC (DESKTOP) ====================

export function detectDockedDevTools() {
  const isTouch = (navigator.maxTouchPoints || 0) > 0;
  if (isTouch) return false;
  if (isCurrentlyFullscreen()) return false;

  const widthGap = Math.abs((window.outerWidth || 0) - (window.innerWidth || 0));
  const heightGap = Math.abs((window.outerHeight || 0) - (window.innerHeight || 0));
  return widthGap > 210 || heightGap > 240;
}

// ==================== 5. ANTI MULTI-TAB LOCK (BROADCASTCHANNEL + LOCALSTORAGE) ====================

export function createMultiTabGuard(sessionId, onDuplicateTab) {
  const tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const storageKey = `sku_active_exam_tab_${sessionId}`;
  let bc = null;
  let closed = false;

  const announce = () => {
    if (closed) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ tabId, ts: Date.now() }));
      bc?.postMessage({ type: 'TAB_ACTIVE', tabId, sessionId });
    } catch {}
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(`sku_exam_guard_${sessionId}`);
      bc.onmessage = (ev) => {
        if (closed) return;
        const msg = ev.data;
        if (msg?.type === 'TAB_ACTIVE' && msg.tabId !== tabId) {
          onDuplicateTab?.('Terdeteksi pembukaan tab ganda Portal Ujian pada browser yang sama.');
        }
      };
    } catch {}
  }

  const onStorage = (e) => {
    if (closed || e.key !== storageKey || !e.newValue) return;
    try {
      const parsed = JSON.parse(e.newValue);
      if (parsed.tabId && parsed.tabId !== tabId) {
        onDuplicateTab?.('Terdeteksi tab ujian lain dibuka secara bersamaan di perangkat ini.');
      }
    } catch {}
  };

  window.addEventListener('storage', onStorage);
  announce();
  const ping = setInterval(announce, 5000);

  return () => {
    closed = true;
    clearInterval(ping);
    window.removeEventListener('storage', onStorage);
    try {
      bc?.close();
    } catch {}
  };
}

// ==================== 6. SCREEN WAKE LOCK (PREVENT MOBILE AUTO-SLEEP) ====================

export function createScreenWakeLock() {
  let sentinel = null;
  let released = false;

  const acquire = async () => {
    if (released || !('wakeLock' in navigator)) return;
    try {
      sentinel = await navigator.wakeLock.request('screen');
    } catch {
      // Unsupported or battery saver active
    }
  };

  const onVis = () => {
    if (!document.hidden) acquire();
  };

  acquire();
  document.addEventListener('visibilitychange', onVis);

  return () => {
    released = true;
    document.removeEventListener('visibilitychange', onVis);
    try {
      sentinel?.release();
    } catch {}
  };
}

// ==================== 7. ANTI NOTIFIKASI, BUBBLE CHAT & LAYAR MENGAMBANG ====================

/**
 * Hardened multi-layer detector for notifications, floating chat bubbles (WhatsApp/Messenger/Telegram),
 * notification shade pull-down, Picture-in-Picture (PiP), and floating overlay apps while inside an exam.
 *
 * CRITICAL DETAIL:
 * Per the HTML Living Standard, when a student taps inside the embedded Google Forms cross-origin <iframe>,
 * `window` fires `blur` and `document.activeElement` becomes the <iframe>, BUT `document.hasFocus()` STAYS `true`!
 * Conversely, when ANY notification banner/shade, Bubble Chat, Samsung Pop-up View, Xiaomi Floating Window,
 * or another app takes OS focus — even while `document.activeElement` is still the <iframe> —
 * `document.hasFocus()` IMMEDIATELY flips to `false`!
 * Checking `!document.hasFocus()` (without mistakenly bypassing when activeElement is an iframe)
 * reliably detects overlays both before AND after the student interacts with Google Forms.
 */
export function createNotificationBubbleGuard({ onOverlayDetected, onOverlayCleared }) {
  let stopped = false;
  let overlayActive = false;
  let lastTriggerAt = 0;

  const trigger = (type, reason) => {
    if (stopped || document.hidden) return;
    const now = Date.now();
    // Avoid duplicate rapid-fire events from the exact same focus-loss moment
    if (overlayActive && now - lastTriggerAt < 2200) return;
    overlayActive = true;
    lastTriggerAt = now;
    onOverlayDetected?.({ type, reason });
  };

  const reset = () => {
    overlayActive = false;
    lastTriggerAt = 0;
  };

  const clearIfFocused = () => {
    if (stopped || !overlayActive) return;
    if (!document.hidden && document.hasFocus()) {
      onOverlayCleared?.();
    }
  };

  // 1. Detect Picture-in-Picture (PiP) & Document PiP floating windows
  const checkPiP = () => {
    if (stopped) return;
    try {
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture?.().catch(() => {});
        trigger(
          'pip_floating_detected',
          'Terdeteksi jendela video Picture-in-Picture (aplikasi mengambang) aktif di atas layar ujian.'
        );
        return;
      }
      if (window.documentPictureInPicture?.window) {
        try {
          window.documentPictureInPicture.window.close();
        } catch {}
        trigger(
          'pip_floating_detected',
          'Terdeteksi jendela aplikasi mengambang (Document Picture-in-Picture) aktif di atas layar ujian.'
        );
      }
    } catch {}
  };

  const onEnterPiP = () => checkPiP();

  // 2. Detect notification shade pull-down, heads-up notification tap, bubble chat, or floating app focus-steal
  // Works reliably EVEN WHEN student was actively typing inside the Google Forms iframe!
  const onWindowBlur = () => {
    setTimeout(() => {
      if (stopped || document.hidden) return;
      if (!document.hasFocus()) {
        trigger(
          'notification_bubble_overlay',
          'Fokus layar ujian berpindah ke luar aplikasi (terdeteksi notifikasi muncul/dibuka, tarikan laci notifikasi, bubble chat, atau aplikasi mengambang di atas ujian).'
        );
      }
    }, 110);
  };

  // 3. Android/iOS touch/pointer hijack: when a floating chat bubble, heads-up notification, or system overlay intercepts touch
  const onGestureHijack = () => {
    setTimeout(() => {
      if (stopped || document.hidden) return;
      if (!document.hasFocus()) {
        trigger(
          'notification_bubble_overlay',
          'Sentuhan terputus oleh overlay/notifikasi sistem (terdeteksi interaksi bubble chat, pop-up notifikasi, atau aplikasi mengambang).'
        );
      }
    }, 120);
  };

  // 4. VisualViewport width anomaly (catches floating overlay windows/sidebars shrinking viewport width on Android/iPad)
  const onViewportChange = () => {
    if (stopped || document.hidden || !window.visualViewport) return;
    const vv = window.visualViewport;
    const innerW = window.innerWidth || 0;
    if (innerW > 320 && vv.width > 0 && vv.width < innerW * 0.85 && (vv.scale || 1) <= 1.05) {
      trigger(
        'floating_window_detected',
        `Area layar ujian terpotong oleh overlay/jendela mengambang (lebar visual ${Math.round(vv.width)}px dari ${innerW}px).`
      );
    }
  };

  // 5. Fast 500ms focus & PiP poll (catches lingering bubble chats / floating pop-up apps / desktop overlays even without blur)
  const poll = setInterval(() => {
    if (stopped || document.hidden) return;
    checkPiP();
    if (!document.hasFocus()) {
      trigger(
        'notification_bubble_overlay',
        'Fokus layar ujian masih tertahan di luar aplikasi (bubble chat, notifikasi, atau aplikasi mengambang terdeteksi aktif di atas layar ujian).'
      );
    }
  }, 500);

  const onWindowFocus = () => clearIfFocused();

  document.addEventListener('enterpictureinpicture', onEnterPiP, true);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('touchcancel', onGestureHijack, { passive: true });
  window.addEventListener('pointercancel', onGestureHijack, { passive: true });
  window.visualViewport?.addEventListener('resize', onViewportChange);

  return {
    reset,
    destroy: () => {
      stopped = true;
      clearInterval(poll);
      document.removeEventListener('enterpictureinpicture', onEnterPiP, true);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('touchcancel', onGestureHijack);
      window.removeEventListener('pointercancel', onGestureHijack);
      window.visualViewport?.removeEventListener('resize', onViewportChange);
    },
  };
}
