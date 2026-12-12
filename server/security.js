import crypto from 'node:crypto';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, originalHex] = storedHash.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (candidate.length !== original.length) return false;
  return crypto.timingSafeEqual(candidate, original);
}

export function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generateUUID() {
  return crypto.randomUUID();
}

export function normalizeName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeNisn(nisn) {
  return String(nisn || '').replace(/\s+/g, '').trim();
}

/**
 * Converts a Google Forms URL into a valid embedded iframe URL.
 * Supports:
 * - https://docs.google.com/forms/d/e/FORM_ID/viewform
 * - https://docs.google.com/forms/d/e/FORM_ID/viewform?usp=sf_link
 * - https://docs.google.com/forms/d/FORM_ID/viewform
 * - Already embedded URLs (?embedded=true)
 * - Local mock form URL (/demo-form) for offline/local verification
 */
export function normalizeGoogleFormEmbedUrl(rawUrl) {
  let trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { valid: false, error: 'URL Google Forms tidak boleh kosong.' };

  // Support pasting Google Forms' full <iframe src="..."> embed HTML snippet directly!
  if (trimmed.toLowerCase().includes('<iframe')) {
    const srcMatch = trimmed.match(/src\s*=\s*["']([^"']+)["']/i);
    if (srcMatch && srcMatch[1]) {
      trimmed = srcMatch[1].trim();
    }
  }

  // Allow local demo form path for testing without internet/custom Google Form
  if (trimmed.startsWith('/demo-form')) {
    return { valid: true, embedUrl: trimmed, rawUrl: trimmed };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Format URL tidak valid. Gunakan URL lengkap yang diawali https://' };
  }

  if (!['https:', 'http:'].includes(parsed.protocol)) {
    return { valid: false, error: 'URL harus menggunakan protokol https://' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'forms.gle') {
    return {
      valid: false,
      error: 'URL pendek forms.gle tidak mendukung embed iframe langsung. Buka tautan tersebut di browser, lalu salin URL lengkap docs.google.com/forms/d/e/.../viewform.'
    };
  }

  if (host === 'docs.google.com' && parsed.pathname.includes('/forms/')) {
    // Strip multi-account path prefix (/forms/u/0/d/... -> /forms/d/...) so any student Google account works cleanly
    parsed.pathname = parsed.pathname.replace(/\/forms\/u\/\d+\//i, '/forms/');

    // Normalize editor/analytics/prefill URLs into clean responder /viewform URL
    if (/\/(edit|viewanalytics|prefill|formResponse)\/?$/i.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname.replace(/\/(edit|viewanalytics|prefill|formResponse)\/?$/i, '/viewform');
    } else if (!/\/viewform\/?$/i.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname.replace(/\/$/, '') + '/viewform';
    } else {
      parsed.pathname = parsed.pathname.replace(/\/$/, '');
    }

    // Clear hash fragments (#responses, #settings) and unnecessary share tracking params
    parsed.hash = '';
    parsed.searchParams.delete('usp');
    parsed.searchParams.set('embedded', 'true');
    return { valid: true, embedUrl: parsed.toString(), rawUrl: trimmed };
  }

  // Fallback for valid https form URLs (e.g., Google Workspace custom domains or test endpoints)
  if (parsed.protocol === 'https:') {
    parsed.hash = '';
    if (!parsed.searchParams.has('embedded')) {
      parsed.searchParams.set('embedded', 'true');
    }
    return { valid: true, embedUrl: parsed.toString(), rawUrl: trimmed };
  }

  return { valid: false, error: 'Gunakan URL Google Forms resmi (https://docs.google.com/forms/d/e/.../viewform).' };
}

export function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

export function timingSafeSecretCompare(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
