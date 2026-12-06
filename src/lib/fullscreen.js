// Cross-browser Fullscreen API & W3C Keyboard Lock API helpers
// Prevents exiting fullscreen via Escape / F11 in supported Chromium browsers
// and ensures fullscreen cannot be bypassed before submitting the exam.

export function isFullscreenSupported() {
  const el = document.documentElement;
  return Boolean(
    document.fullscreenEnabled ||
      document.webkitFullscreenEnabled ||
      document.mozFullScreenEnabled ||
      document.msFullscreenEnabled ||
      el?.requestFullscreen ||
      el?.webkitRequestFullscreen
  );
}

export function isCurrentlyFullscreen() {
  return Boolean(
    document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
  );
}

export function isIOSDevice() {
  const ua = navigator.userAgent || '';
  const isIPhoneOrIPod = /iPhone|iPod/i.test(ua);
  // iPadOS 13+ reports Macintosh in UA with multi-touch points
  const isIPad = /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  return isIPhoneOrIPod || isIPad;
}

export function isIPhoneOnly() {
  return /iPhone|iPod/i.test(navigator.userAgent || '');
}

export function isAndroidDevice() {
  return /Android/i.test(navigator.userAgent || '');
}

export function isStandalonePWA() {
  return Boolean(
    window.navigator?.standalone === true ||
      window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
      window.matchMedia?.('(display-mode: standalone)')?.matches
  );
}

/**
 * Returns true if the current browser requires iOS Immersive Strict Mode
 * (Apple WebKit on iPhone blocks document.requestFullscreen() by design).
 */
export function needsMobileStrictFallback() {
  return isIOSDevice() && !isFullscreenSupported();
}

export function isKeyboardLockSupported() {
  return typeof navigator !== 'undefined' && Boolean(navigator.keyboard && typeof navigator.keyboard.lock === 'function');
}

/**
 * Locks Escape, F11, and browser navigation keys while in Fullscreen (Chrome/Edge/ChromeOS).
 * Prevents accidental or intentional fullscreen exit by pressing Esc or F11.
 */
export async function lockExamKeyboard() {
  if (!isKeyboardLockSupported()) return false;
  try {
    await navigator.keyboard.lock(['Escape', 'F11', 'F5', 'F12']);
    return true;
  } catch {
    try {
      await navigator.keyboard.lock(['Escape']);
      return true;
    } catch {
      return false;
    }
  }
}

export function unlockExamKeyboard() {
  try {
    if (typeof navigator !== 'undefined' && navigator.keyboard && typeof navigator.keyboard.unlock === 'function') {
      navigator.keyboard.unlock();
    }
  } catch {
    // ignore
  }
}

export async function enterFullscreen(element = document.documentElement, { lockKeyboard = true } = {}) {
  if (!element) return false;
  if (isCurrentlyFullscreen()) {
    if (lockKeyboard) await lockExamKeyboard();
    return true;
  }

  try {
    const attempt = async () => {
      if (element.requestFullscreen) {
        try {
          await element.requestFullscreen({ navigationUI: 'hide' });
        } catch {
          await element.requestFullscreen();
        }
        return isCurrentlyFullscreen();
      }
      if (element.webkitRequestFullscreen) {
        await element.webkitRequestFullscreen();
        return isCurrentlyFullscreen();
      }
      if (element.mozRequestFullScreen) {
        await element.mozRequestFullScreen();
        return isCurrentlyFullscreen();
      }
      if (element.msRequestFullscreen) {
        await element.msRequestFullscreen();
        return isCurrentlyFullscreen();
      }
      return false;
    };

    const timeout = new Promise((resolve) => setTimeout(() => resolve(isCurrentlyFullscreen()), 1500));
    const ok = await Promise.race([attempt(), timeout]);
    const active = Boolean(ok || isCurrentlyFullscreen());
    if (active && lockKeyboard) {
      await lockExamKeyboard();
    }
    return active;
  } catch {
    return false;
  }
}

export async function leaveFullscreen() {
  unlockExamKeyboard();
  try {
    if (document.exitFullscreen && document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (document.webkitExitFullscreen && document.webkitFullscreenElement) {
      await document.webkitExitFullscreen();
    }
  } catch {
    // ignore
  }
}

export function onFullscreenChange(handler) {
  const events = ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'];
  events.forEach((ev) => document.addEventListener(ev, handler));
  return () => events.forEach((ev) => document.removeEventListener(ev, handler));
}
