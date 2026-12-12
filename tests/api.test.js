// Automated End-to-End API & Security Verification Suite
// Runs against live Portal Ujian Online server (default http://localhost:3000)

import assert from 'node:assert/strict';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

async function req(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

async function runTests() {
  console.log('=== PORTAL UJIAN ONLINE — AUTOMATED API & SECURITY TEST SUITE ===');

  // 1. Health & built-in security config check
  const health = await req('/api/health');
  assert.equal(health.status, 200);
  const cfg = await req('/api/student/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.security_config.verification_mode, 'direct_app');
  assert.equal(typeof cfg.data.security_config.enable_fullscreen_lock, 'boolean');
  assert.equal(typeof cfg.data.security_config.enable_anti_split_screen, 'boolean');
  assert.equal(typeof cfg.data.security_config.enable_watermark, 'boolean');
  console.log('✓ 1. Health & built-in security config (direct_app + fullscreen lock) passed');

  // 2. Admin login
  const adminLogin = await req('/api/admin/login', {
    method: 'POST',
    body: { username: 'admin', password: 'admin123' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;
  const adminHeaders = { Authorization: `Bearer ${adminToken}` };
  // Clean up any leftover test session for 0081234502
  const existingSessions = await req('/api/admin/sessions?q=0081234502', { headers: adminHeaders });
  for (const s of existingSessions.data.sessions || []) {
    await req(`/api/admin/sessions/${s.id}`, { method: 'DELETE', headers: adminHeaders });
  }
  console.log('✓ 2. Admin login passed');

  // 3. Dashboard stats & direct /admin SPA route returns HTTP 200
  const dash = await req('/api/admin/dashboard', { headers: adminHeaders });
  assert.equal(dash.status, 200);
  const adminPage = await req('/admin');
  assert.equal(adminPage.status, 200);
  console.log('✓ 3. Admin dashboard stats & direct GET /admin (HTTP 200) passed');

  // 4. Short forms.gle URL rejected
  const badExam = await req('/api/admin/exams', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      exam_code: 'BAD-TEST',
      title: 'Ujian Invalid URL',
      subject_id: 1,
      teacher_id: 1,
      exam_date: '2026-12-03',
      start_time: '08:00',
      end_time: '10:00',
      duration_minutes: 60,
      google_form_url: 'https://forms.gle/shortlink123',
      class_ids: [1],
    },
  });
  assert.equal(badExam.status, 400);
  console.log('✓ 4. Short forms.gle URL properly rejected');

  // 5. Student login validation
  const badNisn = await req('/api/student/login', {
    method: 'POST',
    body: { full_name: 'Ahmad Zaki Pratama', nisn: '9999999999' },
  });
  assert.equal(badNisn.status, 401);

  const studentLogin = await req('/api/student/login', {
    method: 'POST',
    body: {
      full_name: 'Aisyah Putri Ramadhani',
      nisn: '0081234502',
      device_fingerprint: 'test-device-primary',
      device_info: { os: 'Windows', browser: 'Chrome' },
    },
  });
  assert.equal(studentLogin.status, 200);
  const targetExam = studentLogin.data.exams.find((e) => e.exam_code === 'PAS-MTK-2026');
  assert.ok(targetExam);
  console.log('✓ 5. Student login validation passed');

  // 6. Start exam (fullscreen + rules enforcement)
  const noFs = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: studentLogin.data.student.id,
      nisn: '0081234502',
      exam_id: targetExam.id,
      rules_accepted: true,
      fullscreen_active: false,
      device_fingerprint: 'test-device-primary',
    },
  });
  assert.equal(noFs.status, 400);

  const started = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: studentLogin.data.student.id,
      nisn: '0081234502',
      exam_id: targetExam.id,
      rules_accepted: true,
      fullscreen_active: true,
      device_fingerprint: 'test-device-primary',
    },
  });
  assert.ok([200, 201].includes(started.status));
  const sessionToken = started.data.session_token;
  const sessionId = started.data.session.id;
  const originalEndsAt = started.data.session.ends_at;
  console.log('✓ 6. Strict Exam start passed');

  // 7. Anti Split-Screen, Screenshot & Multi-Tab violation recording + Admin Live Warning & Broadcast
  const vSplit = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': sessionToken },
    body: { violation_type: 'split_screen_detected', details: 'Uji deteksi split-screen' },
  });
  assert.equal(vSplit.status, 200);
  assert.equal(vSplit.data.violation_count, 1);

  const vShot = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': sessionToken },
    body: { violation_type: 'screenshot_attempt', details: 'Uji PrintScreen' },
  });
  assert.equal(vShot.status, 200);
  assert.equal(vShot.data.violation_count, 2);
  assert.equal(vShot.data.severity, 'peringatan_2');

  const warnRes = await req(`/api/admin/sessions/${sessionId}/warn`, {
    method: 'POST',
    headers: adminHeaders,
    body: { message: 'Harap fokus pada soal ujian.' },
  });
  assert.equal(warnRes.status, 200);

  const bcastRes = await req('/api/admin/broadcast-notice', {
    method: 'POST',
    headers: adminHeaders,
    body: { message: 'Pengumuman uji coba: 10 menit tersisa.' },
  });
  assert.equal(bcastRes.status, 200);
  console.log('✓ 7. Anti Split-Screen, Anti-Screenshot violations, Admin Warning & Broadcast passed');

  // 8. Concurrent login from a second device blocked (409) & flags risk
  const secondDevice = await req('/api/student/login', {
    method: 'POST',
    body: {
      full_name: 'Aisyah Putri Ramadhani',
      nisn: '0081234502',
      device_fingerprint: 'test-device-intruder',
    },
  });
  assert.equal(secondDevice.status, 409);

  // Same device recovers without resetting ends_at
  const recovered = await req('/api/student/login', {
    method: 'POST',
    body: {
      full_name: 'Aisyah Putri Ramadhani',
      nisn: '0081234502',
      device_fingerprint: 'test-device-primary',
    },
  });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.data.recovered, true);
  assert.equal(recovered.data.session.ends_at, originalEndsAt);
  console.log('✓ 8. Duplicate device blocked (409) & same-device session recovery preserved timer');

  // 9. Direct In-App Completion (WITHOUT Google Apps Script!) requires valid 4-digit NISN confirmation
  const badLast4 = await req('/api/student/exam/claim-submitted', {
    method: 'POST',
    headers: { 'X-Session-Token': sessionToken },
    body: { confirmed_submitted: true, confirm_nisn_last4: '0000' },
  });
  assert.equal(badLast4.status, 400);

  const directFinish = await req('/api/student/exam/claim-submitted', {
    method: 'POST',
    headers: { 'X-Session-Token': sessionToken },
    body: { confirmed_submitted: true, confirm_nisn_last4: '4502' },
  });
  assert.equal(directFinish.status, 200);
  assert.equal(directFinish.data.verified, true);
  assert.equal(directFinish.data.mode, 'direct_app');
  assert.equal(directFinish.data.session.status, 'selesai');
  assert.equal(directFinish.data.session.submission_status, 'sudah_mengirim');
  console.log('✓ 9. Direct In-App Exam Finish (without Google Apps Script) validated & marked SELESAI');

  // 10. Optional Google Apps Script webhook still secured with X-Webhook-Secret
  const badHook = await req('/api/webhook/google-forms', {
    method: 'POST',
    headers: { 'X-Webhook-Secret': 'wrong-secret' },
    body: { nisn: '0081234502', exam_code: 'PAS-MTK-2026' },
  });
  assert.equal(badHook.status, 401);
  console.log('✓ 10. Optional Google Apps Script webhook authentication passed');

  // 11. Max-violation Auto-Lock & Logout test (temporarily ensure lock_and_logout, then restore)
  const fajarExistingSessions = (await req('/api/admin/sessions', { headers: adminHeaders })).data.sessions || [];
  for (const s of fajarExistingSessions.filter((x) => x.nisn === '0081234505')) {
    await req(`/api/admin/sessions/${s.id}`, { method: 'DELETE', headers: adminHeaders });
  }
  const fajarRowPre = (await req('/api/admin/students?q=0081234505', { headers: adminHeaders })).data.students?.[0];
  if (fajarRowPre?.is_locked_violation) {
    await req(`/api/admin/students/${fajarRowPre.id}/reset-lock`, { method: 'POST', headers: adminHeaders });
  }
  const leftoverModExams = (await req('/api/admin/exams', { headers: adminHeaders })).data.exams || [];
  for (const ex of leftoverModExams.filter((x) => String(x.exam_code || '').startsWith('MOD-'))) {
    await req(`/api/admin/exams/${ex.id}`, { method: 'DELETE', headers: adminHeaders });
  }
  const prevAction = (await req('/api/admin/settings', { headers: adminHeaders })).data.settings.violation_limit_action;
  await req('/api/admin/settings', {
    method: 'PUT',
    headers: adminHeaders,
    body: { violation_limit_action: 'lock_and_logout' },
  });
  const fajarLogin = await req('/api/student/login', {
    method: 'POST',
    body: {
      full_name: 'Fajar Nugroho',
      nisn: '0081234505',
      device_fingerprint: 'test-device-fajar',
    },
  });
  assert.equal(fajarLogin.status, 200);
  const fajarExam = fajarLogin.data.exams.find((e) => e.exam_code === 'PAS-MTK-2026');
  const fajarStart = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: fajarLogin.data.student.id,
      nisn: '0081234505',
      exam_id: fajarExam.id,
      rules_accepted: true,
      fullscreen_active: true,
      device_fingerprint: 'test-device-fajar',
    },
  });
  assert.ok([200, 201].includes(fajarStart.status));
  const fajarToken = fajarStart.data.session_token;
  const fajarSid = fajarStart.data.session.id;

  // Trigger 3 different violations (reaching max_violations = 3)
  await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': fajarToken },
    body: { violation_type: 'exit_fullscreen', details: 'V1' },
  });
  await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': fajarToken },
    body: { violation_type: 'split_screen_detected', details: 'V2' },
  });
  const v3 = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': fajarToken },
    body: { violation_type: 'page_hidden', details: 'V3 Max' },
  });
  assert.equal(v3.status, 200);
  assert.equal(v3.data.reset_and_logout, true);
  assert.equal(v3.data.account_locked, true);

  // Old session token must be immediately invalidated (401)
  const afterReset = await req('/api/student/session', {
    headers: { 'X-Session-Token': fajarToken },
  });
  assert.equal(afterReset.status, 401);

  // Student MUST BE BLOCKED from logging in again while account is locked (403)
  const blockedRelogin = await req('/api/student/login', {
    method: 'POST',
    body: {
      full_name: 'Fajar Nugroho',
      nisn: '0081234505',
      device_fingerprint: 'test-device-fajar',
    },
  });
  assert.equal(blockedRelogin.status, 403);
  assert.equal(blockedRelogin.data.locked, true);

  // Admin resets & unlocks the student's account + resets the exam session
  const unlockRes = await req(`/api/admin/students/${fajarLogin.data.student.id}/reset-lock`, {
    method: 'POST',
    headers: adminHeaders,
  });
  assert.equal(unlockRes.status, 200);

  // NOW student can log in cleanly and starts fresh (soal direset!)
  const fajarRelogin = await req('/api/student/login', {
    method: 'POST',
    body: {
      full_name: 'Fajar Nugroho',
      nisn: '0081234505',
      device_fingerprint: 'test-device-fajar',
    },
  });
  assert.equal(fajarRelogin.status, 200);
  assert.equal(fajarRelogin.data.recovered, false);
  await req(`/api/admin/sessions/${fajarSid}`, { method: 'DELETE', headers: adminHeaders });
  if (prevAction) {
    await req('/api/admin/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: { violation_limit_action: prevAction },
    });
  }
  console.log('✓ 11. Max-violation locks account (403 on relogin) until Admin resets lock & exam passed');

  // 12. Excel export works
  const excelRes = await fetch(`${BASE}/api/admin/students/export`, { headers: adminHeaders });
  assert.equal(excelRes.status, 200);
  const buf = await excelRes.arrayBuffer();
  assert.ok(buf.byteLength > 1000);
  console.log('✓ 12. Excel student export returned valid .xlsx buffer');

  // 13. Portal Branding (Edit Nama Portal & Upload/Reset Logo)
  const origSettings = (await req('/api/admin/settings', { headers: adminHeaders })).data.settings;
  const renameRes = await req('/api/admin/settings', {
    method: 'PUT',
    headers: adminHeaders,
    body: { app_name: 'CBT UJIAN DIGITAL KU' },
  });
  assert.equal(renameRes.status, 200);
  const cfgAfterRename = await req('/api/student/config');
  assert.equal(cfgAfterRename.data.app_name, 'CBT UJIAN DIGITAL KU');

  // Upload SVG logo via multipart/form-data
  const fd = new FormData();
  fd.append(
    'logo',
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'], {
      type: 'image/svg+xml',
    }),
    'custom-logo.svg'
  );
  const uploadLogoRes = await fetch(`${BASE}/api/admin/settings/logo`, {
    method: 'POST',
    headers: adminHeaders,
    body: fd,
  });
  assert.equal(uploadLogoRes.status, 200);
  const uploadLogoData = await uploadLogoRes.json();
  assert.ok(uploadLogoData.app_logo.startsWith('/uploads/logo-'));
  const logoFetch = await fetch(`${BASE}${uploadLogoData.app_logo}`);
  assert.equal(logoFetch.status, 200);

  // Restore original portal name & default logo
  await req('/api/admin/settings/logo', { method: 'DELETE', headers: adminHeaders });
  await req('/api/admin/settings', {
    method: 'PUT',
    headers: adminHeaders,
    body: { app_name: origSettings.app_name || 'PORTAL UJIAN ONLINE' },
  });
  console.log('✓ 13. Portal branding rename & custom logo upload/serve/reset passed');

  // 14. Multi-Admin CRUD & Role Authorization
  const testUser = `admin_test_${Date.now().toString(36)}`;
  const createAdm = await req('/api/admin/admins', {
    method: 'POST',
    headers: adminHeaders,
    body: { username: testUser, full_name: 'Admin Uji Coba', role: 'proktor', password: 'password123' },
  });
  assert.equal(createAdm.status, 201);
  const newAdminId = createAdm.data.admin.id;

  // New proktor can log in, but cannot create another admin (403)
  const proktorLogin = await req('/api/admin/login', {
    method: 'POST',
    body: { username: testUser, password: 'password123' },
  });
  assert.equal(proktorLogin.status, 200);
  const proktorCreateAttempt = await req('/api/admin/admins', {
    method: 'POST',
    headers: { Authorization: `Bearer ${proktorLogin.data.token}` },
    body: { username: 'illegal_admin', full_name: 'Nope', role: 'admin', password: 'password123' },
  });
  assert.equal(proktorCreateAttempt.status, 403);

  // Superadmin updates & deletes test admin cleanly
  const editAdm = await req(`/api/admin/admins/${newAdminId}`, {
    method: 'PUT',
    headers: adminHeaders,
    body: { username: testUser, full_name: 'Admin Uji Coba Edited', role: 'admin' },
  });
  assert.equal(editAdm.status, 200);
  const delAdm = await req(`/api/admin/admins/${newAdminId}`, { method: 'DELETE', headers: adminHeaders });
  assert.equal(delAdm.status, 200);
  console.log('✓ 14. Multi-Admin CRUD, login, and role-based access control passed');

  // 15. iPhone (iOS) Strict Mode compatibility (allowed for iPhone UA, rejected for Desktop spoofing)
  const desktopSpoof = await req('/api/student/exam/start', {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0' },
    body: {
      student_id: studentLogin.data.student.id,
      nisn: '0081234502',
      exam_id: targetExam.id,
      rules_accepted: true,
      fullscreen_active: false,
      mobile_strict_mode: true,
      device_fingerprint: 'test-desktop-spoof',
      device_info: { os: 'Windows', browser: 'Google Chrome' },
    },
  });
  assert.equal(desktopSpoof.status, 400);

  const iosStart = await req('/api/student/exam/start', {
    method: 'POST',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    },
    body: {
      student_id: fajarLogin.data.student.id,
      nisn: '0081234505',
      exam_id: fajarExam.id,
      rules_accepted: true,
      fullscreen_active: false,
      mobile_strict_mode: true,
      device_fingerprint: 'test-iphone-safari',
      device_info: { os: 'iOS / iPadOS', browser: 'Safari' },
    },
  });
  assert.ok([200, 201].includes(iosStart.status));
  await req(`/api/admin/sessions/${iosStart.data.session.id}`, { method: 'DELETE', headers: adminHeaders });
  console.log('✓ 15. iPhone (iOS) Mobile Strict Mode accepted while desktop bypass stays rejected (400)');

  // 16. Bulk Delete Students & Bulk Delete Teachers
  const sA = await req('/api/admin/students', {
    method: 'POST',
    headers: adminHeaders,
    body: { nisn: `990001${Date.now().toString().slice(-4)}`, full_name: 'Bulk Siswa A', class_id: 1, gender: 'L' },
  });
  const sB = await req('/api/admin/students', {
    method: 'POST',
    headers: adminHeaders,
    body: { nisn: `990002${Date.now().toString().slice(-4)}`, full_name: 'Bulk Siswa B', class_id: 1, gender: 'P' },
  });
  assert.equal(sA.status, 201);
  assert.equal(sB.status, 201);
  const bulkDelS = await req('/api/admin/students/bulk-delete', {
    method: 'POST',
    headers: adminHeaders,
    body: { ids: [sA.data.student.id, sB.data.student.id] },
  });
  assert.equal(bulkDelS.status, 200);
  assert.equal(bulkDelS.data.deleted, 2);

  const tA = await req('/api/admin/teachers', {
    method: 'POST',
    headers: adminHeaders,
    body: { nip: `999901${Date.now().toString().slice(-4)}`, full_name: 'Bulk Guru A' },
  });
  const tB = await req('/api/admin/teachers', {
    method: 'POST',
    headers: adminHeaders,
    body: { nip: `999902${Date.now().toString().slice(-4)}`, full_name: 'Bulk Guru B' },
  });
  assert.equal(tA.status, 201);
  assert.equal(tB.status, 201);
  const bulkDelT = await req('/api/admin/teachers/bulk-delete', {
    method: 'POST',
    headers: adminHeaders,
    body: { ids: [tA.data.teacher.id, tB.data.teacher.id] },
  });
  assert.equal(bulkDelT.status, 200);
  assert.equal(bulkDelT.data.deleted, 2);
  console.log('✓ 16. Bulk delete students (2) and bulk delete teachers (2) passed');

  // 17. Auto-Start Schedule enforcement (future scheduled exam blocked until start_time, live scheduled exam auto-activates)
  const futureCode = `FUT-${Date.now().toString(36).toUpperCase()}`;
  const futureExamRes = await req('/api/admin/exams', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      exam_code: futureCode,
      title: 'Ujian Terjadwal Masa Depan',
      subject_id: 1,
      teacher_id: 1,
      exam_date: '2099-12-31',
      start_time: '09:00',
      end_time: '11:00',
      duration_minutes: 90,
      google_form_url: '/demo-form?exam=' + futureCode,
      auto_start_schedule: true,
      class_ids: [fajarLogin.data.student.class_id],
    },
  });
  assert.equal(futureExamRes.status, 201);
  const futureExamId = futureExamRes.data.id;

  const earlyStart = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: fajarLogin.data.student.id,
      nisn: '0081234505',
      exam_id: futureExamId,
      rules_accepted: true,
      fullscreen_active: true,
      device_fingerprint: 'test-device-fajar',
    },
  });
  assert.equal(earlyStart.status, 403);

  // Now update the exam to today 00:00-23:59 -> must auto-activate!
  const todayIso = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  await req(`/api/admin/exams/${futureExamId}`, {
    method: 'PUT',
    headers: adminHeaders,
    body: {
      exam_code: futureCode,
      title: 'Ujian Terjadwal Aktif Sekarang',
      subject_id: 1,
      teacher_id: 1,
      exam_date: todayIso,
      start_time: '00:00',
      end_time: '23:59',
      duration_minutes: 90,
      google_form_url: '/demo-form?exam=' + futureCode,
      auto_start_schedule: true,
      require_fullscreen: true,
      auto_finish_on_timeout: true,
      max_violations: 3,
      class_ids: [fajarLogin.data.student.class_id],
    },
  });
  const examsCheck = await req('/api/admin/exams', { headers: adminHeaders });
  const liveSchedExam = examsCheck.data.exams.find((e) => e.id === futureExamId);
  assert.equal(liveSchedExam.is_active, true);
  assert.equal(liveSchedExam.schedule_status, 'live');
  await req(`/api/admin/exams/${futureExamId}`, { method: 'DELETE', headers: adminHeaders });
  console.log('✓ 17. Auto-Start Schedule (blocks early start 403, auto-activates when schedule arrives) passed');

  // 18. Per-Exam Granular Security Config in Manajemen Ujian
  const secExamCode = `SEC-${Date.now().toString(36).toUpperCase()}`;
  const secCreate = await req('/api/admin/exams', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      exam_code: secExamCode,
      title: 'Ujian Keamanan Kustom',
      subject_id: 1,
      teacher_id: 1,
      exam_date: todayIso,
      start_time: '00:00',
      end_time: '23:59',
      duration_minutes: 60,
      google_form_url: '/demo-form?exam=' + secExamCode,
      is_active: true,
      require_fullscreen: true,
      max_violations: 4,
      security_config: {
        verification_mode: 'direct_app',
        violation_limit_action: 'warn_and_flag',
        enable_fullscreen_lock: true,
        enable_anti_split_screen: true,
        enable_anti_screenshot: false,
        enable_anti_copy_paste: true,
        enable_anti_devtools: false,
        enable_anti_multi_tab: true,
        enable_watermark: false,
        enable_sound_alerts: true,
      },
      class_ids: [fajarLogin.data.student.class_id],
    },
  });
  assert.equal(secCreate.status, 201);
  const secExamId = secCreate.data.id;

  const secList1 = await req('/api/admin/exams', { headers: adminHeaders });
  const createdSecExam = secList1.data.exams.find((e) => e.id === secExamId);
  assert.ok(createdSecExam && createdSecExam.security_config);
  assert.equal(createdSecExam.security_config.enable_watermark, false);
  assert.equal(createdSecExam.security_config.enable_anti_devtools, false);
  assert.equal(createdSecExam.security_config.enable_anti_screenshot, false);
  assert.equal(createdSecExam.security_config.enable_anti_split_screen, true);
  assert.equal(createdSecExam.security_config.violation_limit_action, 'warn_and_flag');
  assert.equal(createdSecExam.max_violations, 4);

  // Student sees the exact per-exam security_config for this exam
  const fajarCheckSec = await req('/api/student/login', {
    method: 'POST',
    body: { nisn: '0081234505', full_name: 'Fajar Nugroho' },
  });
  assert.equal(fajarCheckSec.status, 200);
  const studentSecExam = fajarCheckSec.data.exams.find((e) => e.id === secExamId);
  assert.ok(studentSecExam && studentSecExam.security_config);
  assert.equal(studentSecExam.security_config.enable_watermark, false);
  assert.equal(studentSecExam.security_config.violation_limit_action, 'warn_and_flag');

  // Update per-exam security config via PUT
  const secUpdate = await req(`/api/admin/exams/${secExamId}`, {
    method: 'PUT',
    headers: adminHeaders,
    body: {
      exam_code: secExamCode,
      title: 'Ujian Keamanan Kustom Updated',
      subject_id: 1,
      teacher_id: 1,
      exam_date: todayIso,
      start_time: '00:00',
      end_time: '23:59',
      duration_minutes: 60,
      google_form_url: '/demo-form?exam=' + secExamCode,
      is_active: true,
      require_fullscreen: true,
      max_violations: 2,
      security_config: {
        verification_mode: 'direct_app',
        violation_limit_action: 'lock_and_logout',
        enable_fullscreen_lock: true,
        enable_anti_split_screen: true,
        enable_anti_screenshot: true,
        enable_anti_copy_paste: true,
        enable_anti_devtools: true,
        enable_anti_multi_tab: true,
        enable_watermark: true,
        enable_sound_alerts: false,
      },
      class_ids: [fajarLogin.data.student.class_id],
    },
  });
  assert.equal(secUpdate.status, 200);
  const secList2 = await req('/api/admin/exams', { headers: adminHeaders });
  const updatedSecExam = secList2.data.exams.find((e) => e.id === secExamId);
  assert.equal(updatedSecExam.security_config.enable_watermark, true);
  assert.equal(updatedSecExam.security_config.enable_sound_alerts, false);
  assert.equal(updatedSecExam.security_config.violation_limit_action, 'lock_and_logout');
  assert.equal(updatedSecExam.max_violations, 2);

  await req(`/api/admin/exams/${secExamId}`, { method: 'DELETE', headers: adminHeaders });
  console.log('✓ 18. Per-exam granular security_config create, student sync, and update passed');

  // Clean up earlier test session so Aisyah can start fresh in Test #19
  await req(`/api/admin/sessions/${sessionId}`, { method: 'DELETE', headers: adminHeaders });

  // 19. Bulk Reset Sessions (both unlock_violation and delete_session modes)
  const bulkStart1 = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: studentLogin.data.student.id,
      nisn: '0081234502',
      exam_id: targetExam.id,
      rules_accepted: true,
      fullscreen_active: true,
      device_fingerprint: 'test-bulk-reset-1',
    },
  });
  const bulkStart2 = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: fajarLogin.data.student.id,
      nisn: '0081234505',
      exam_id: fajarExam.id,
      rules_accepted: true,
      fullscreen_active: true,
      device_fingerprint: 'test-bulk-reset-2',
    },
  });
  assert.ok([200, 201].includes(bulkStart1.status));
  assert.ok([200, 201].includes(bulkStart2.status));
  const bulkSid1 = bulkStart1.data.session.id;
  const bulkSid2 = bulkStart2.data.session.id;

  // Trigger a violation on bulkSid2 so violation_count > 0
  await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': bulkStart2.data.session_token },
    body: { violation_type: 'tab_switch', details: 'Uji reset banyak' },
  });

  // Bulk reset (unlock_violation mode) with duplicate IDs to verify deduplication
  const bulkUnlock = await req('/api/admin/sessions/bulk-reset', {
    method: 'POST',
    headers: adminHeaders,
    body: { session_ids: [bulkSid1, bulkSid2, bulkSid2], mode: 'unlock_violation' },
  });
  assert.equal(bulkUnlock.status, 200);
  assert.equal(bulkUnlock.data.reset_count, 2);

  // Verify both sessions reset to belum_dimulai & 0 violations
  const afterBulkUnlock = await req('/api/admin/sessions', { headers: adminHeaders });
  const sCheck1 = afterBulkUnlock.data.sessions.find((s) => s.id === bulkSid1);
  const sCheck2 = afterBulkUnlock.data.sessions.find((s) => s.id === bulkSid2);
  assert.equal(sCheck1.status, 'belum_dimulai');
  assert.equal(sCheck2.status, 'belum_dimulai');
  assert.equal(sCheck2.violation_count, 0);

  // Bulk reset (delete_session mode) removes both sessions completely
  const bulkDelSessions = await req('/api/admin/sessions/bulk-reset', {
    method: 'POST',
    headers: adminHeaders,
    body: { session_ids: [bulkSid1, bulkSid2], mode: 'delete_session' },
  });
  assert.equal(bulkDelSessions.status, 200);
  assert.equal(bulkDelSessions.data.reset_count, 2);
  console.log('✓ 19. Bulk reset sessions (unlock_violation + deduplication + delete_session) passed');

  // 20. Student Exam Block / Lock (Single & Bulk) + Login Rejection (403) + Status Filter + Unblock
  const fajarId = fajarLogin.data.student.id;
  const aisyahId = studentLogin.data.student.id;

  const singleBlock = await req(`/api/admin/students/${fajarId}/toggle-block`, {
    method: 'POST',
    headers: adminHeaders,
    body: { blocked: true, reason: 'Belum menyelesaikan administrasi' },
  });
  assert.equal(singleBlock.status, 200);
  assert.equal(singleBlock.data.is_blocked_exam, true);

  // Blocked student cannot login (403 with blocked: true & custom reason)
  const blockedLogin = await req('/api/student/login', {
    method: 'POST',
    body: { full_name: 'Fajar Nugroho', nisn: '0081234505', device_fingerprint: 'test-block-check' },
  });
  assert.equal(blockedLogin.status, 403);
  assert.equal(blockedLogin.data.blocked, true);
  assert.ok(String(blockedLogin.data.error || '').includes('Belum menyelesaikan administrasi'));

  // Admin status=blocked filter returns Fajar
  const blockedList = await req('/api/admin/students?status=blocked', { headers: adminHeaders });
  assert.equal(blockedList.status, 200);
  assert.ok(blockedList.data.students.some((s) => s.id === fajarId && s.is_blocked_exam === true));

  // Unblock Fajar -> login works again (200)
  const singleUnblock = await req(`/api/admin/students/${fajarId}/toggle-block`, {
    method: 'POST',
    headers: adminHeaders,
    body: { blocked: false },
  });
  assert.equal(singleUnblock.status, 200);
  const unblockedLogin = await req('/api/student/login', {
    method: 'POST',
    body: { full_name: 'Fajar Nugroho', nisn: '0081234505', device_fingerprint: 'test-block-check' },
  });
  assert.equal(unblockedLogin.status, 200);

  // Bulk block 2 students -> both blocked (403), then bulk unblock -> restored
  const bulkBlk = await req('/api/admin/students/bulk-block', {
    method: 'POST',
    headers: adminHeaders,
    body: { ids: [aisyahId, fajarId], blocked: true, reason: 'Tidak diikutkan ujian susulan' },
  });
  assert.equal(bulkBlk.status, 200);
  assert.equal(bulkBlk.data.updated, 2);

  const blkAisyah = await req('/api/student/login', {
    method: 'POST',
    body: { full_name: 'Aisyah Putri Ramadhani', nisn: '0081234502', device_fingerprint: 'test-block-a' },
  });
  const blkFajar = await req('/api/student/login', {
    method: 'POST',
    body: { full_name: 'Fajar Nugroho', nisn: '0081234505', device_fingerprint: 'test-block-f' },
  });
  assert.equal(blkAisyah.status, 403);
  assert.equal(blkFajar.status, 403);

  const bulkUnblk = await req('/api/admin/students/bulk-block', {
    method: 'POST',
    headers: adminHeaders,
    body: { ids: [aisyahId, fajarId], blocked: false },
  });
  assert.equal(bulkUnblk.status, 200);
  assert.equal(bulkUnblk.data.updated, 2);
  console.log('✓ 20. Student exam block/lock (single & bulk), 403 rejection, status filter & unblock passed');

  // 21. Storage persistence info + Full Database Backup Export & Restore
  const settingsWithStorage = await req('/api/admin/settings', { headers: adminHeaders });
  assert.equal(settingsWithStorage.status, 200);
  assert.ok(settingsWithStorage.data.storage && settingsWithStorage.data.storage.db_path);

  const exportRes = await fetch(`${BASE}/api/admin/backup/export`, { headers: adminHeaders });
  assert.equal(exportRes.status, 200);
  const backupJson = await exportRes.json();
  assert.equal(backupJson.app, 'PORTAL_UJIAN_ONLINE');
  assert.ok(Array.isArray(backupJson.tables.students) && backupJson.tables.students.length > 0);
  assert.ok(Array.isArray(backupJson.tables.exams) && backupJson.tables.exams.length > 0);

  // Restore the exported snapshot cleanly and verify counts match
  const restoreRes = await req('/api/admin/backup/restore', {
    method: 'POST',
    headers: adminHeaders,
    body: backupJson,
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.data.ok, true);
  assert.equal(restoreRes.data.counts.students, backupJson.tables.students.length);
  console.log('✓ 21. Storage persistence status & full JSON backup export/restore passed');

  // 22. Exam 3-Mode Control (Terjadwal / Aktif / Nonaktif) + Anti Notifikasi & Bubble Chat Violation
  const modeCode = `MOD-${Date.now().toString(36).toUpperCase()}`;
  const modeCreate = await req('/api/admin/exams', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      exam_code: modeCode,
      title: 'Ujian Uji Mode & Anti Bubble',
      subject_id: 1,
      teacher_id: 1,
      exam_date: '2099-12-31',
      start_time: '09:00',
      end_time: '11:00',
      duration_minutes: 60,
      max_violations: 5,
      google_form_url: '/demo-form?exam=' + modeCode,
      exam_mode: 'scheduled',
      security_config: { enable_anti_notification_bubble: true },
      class_ids: [fajarLogin.data.student.class_id],
    },
  });
  assert.equal(modeCreate.status, 201);
  const modeExamId = modeCreate.data.id;

  // Switch to 'active' -> immediately active regardless of 2099 schedule!
  const toActive = await req(`/api/admin/exams/${modeExamId}/mode`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: { mode: 'active' },
  });
  assert.equal(toActive.status, 200);
  assert.equal(toActive.data.exam_mode, 'active');
  assert.equal(toActive.data.is_active, true);
  assert.equal(toActive.data.auto_start_schedule, false);

  // Start exam & log notification_bubble_overlay + pip_floating_detected violations
  const modeStart = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: fajarLogin.data.student.id,
      nisn: '0081234505',
      exam_id: modeExamId,
      rules_accepted: true,
      fullscreen_active: true,
      device_fingerprint: 'test-mode-bubble',
    },
  });
  assert.ok([200, 201].includes(modeStart.status));
  assert.equal(modeStart.data.session.security_config.enable_anti_notification_bubble, true);

  const vBubble = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': modeStart.data.session_token },
    body: { violation_type: 'notification_bubble_overlay', details: 'Uji bubble chat WhatsApp' },
  });
  assert.equal(vBubble.status, 200);
  const vPip = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': modeStart.data.session_token },
    body: { violation_type: 'pip_floating_detected', details: 'Uji jendela Picture-in-Picture' },
  });
  assert.equal(vPip.status, 200);

  // Switch to 'inactive' -> completely closed
  const toInactive = await req(`/api/admin/exams/${modeExamId}/mode`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: { mode: 'inactive' },
  });
  assert.equal(toInactive.status, 200);
  assert.equal(toInactive.data.exam_mode, 'inactive');
  assert.equal(toInactive.data.is_active, false);

  // Switch back to 'scheduled' -> auto_start_schedule = true, upcoming (is_active = false)
  const toScheduled = await req(`/api/admin/exams/${modeExamId}/mode`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: { mode: 'scheduled' },
  });
  assert.equal(toScheduled.status, 200);
  assert.equal(toScheduled.data.exam_mode, 'scheduled');
  assert.equal(toScheduled.data.auto_start_schedule, true);
  assert.equal(toScheduled.data.is_active, false);

  await req(`/api/admin/exams/${modeExamId}`, { method: 'DELETE', headers: adminHeaders });
  console.log('✓ 22. Exam 3-mode (scheduled/active/inactive) + anti notification/bubble/PiP violation passed');

  // 23. Google Forms Login Grace Mode (0 violations while logging into Google Account, strict resumes after!)
  const gStart = await req('/api/student/exam/start', {
    method: 'POST',
    body: {
      student_id: fajarLogin.data.student.id,
      nisn: '0081234505',
      exam_id: fajarExam.id,
      rules_accepted: true,
      fullscreen_active: true,
      device_fingerprint: 'test-google-login-grace',
    },
  });
  assert.ok([200, 201].includes(gStart.status));
  const gToken = gStart.data.session_token;
  const gSid = gStart.data.session.id;

  const gPause = await req('/api/student/exam/google-login-pause', {
    method: 'POST',
    headers: { 'X-Session-Token': gToken },
    body: { auto: true },
  });
  assert.equal(gPause.status, 200);
  assert.equal(gPause.data.ok, true);

  // Fullscreen exit, page_hidden, and overlay blur during Google Login MUST be ignored (0 violations!)
  const gV1 = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': gToken },
    body: { violation_type: 'exit_fullscreen', details: 'Login Google popup' },
  });
  const gV2 = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': gToken },
    body: { violation_type: 'page_hidden', details: 'Tab accounts.google.com' },
  });
  const gV3 = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': gToken },
    body: { violation_type: 'notification_bubble_overlay', details: 'Popup login Google' },
  });
  assert.equal(gV1.data.ignored, true);
  assert.equal(gV2.data.ignored, true);
  assert.equal(gV3.data.ignored, true);
  assert.equal(gV3.data.violation_count, 0);

  // Resume normal security -> subsequent violation IS recorded!
  const gResume = await req('/api/student/exam/google-login-resume', {
    method: 'POST',
    headers: { 'X-Session-Token': gToken },
  });
  assert.equal(gResume.status, 200);
  const gAfter = await req('/api/student/exam/violation', {
    method: 'POST',
    headers: { 'X-Session-Token': gToken },
    body: { violation_type: 'tab_switch', details: 'Pindah tab setelah login Google selesai' },
  });
  assert.equal(gAfter.status, 200);
  assert.equal(gAfter.data.violation_count, 1);

  await req(`/api/admin/sessions/${gSid}`, { method: 'DELETE', headers: adminHeaders });
  console.log('✓ 23. Google Forms login grace mode (0 false violations during Google sign-in, strict resumes after) passed');

  // 24. Google Forms URL/Iframe Embed Normalization & Permissive CSP Headers Check
  const gfCode = `GF-${Date.now().toString(36).toUpperCase()}`;
  const gfCreate = await req('/api/admin/exams', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      exam_code: gfCode,
      title: 'Uji Embed Google Forms',
      subject_id: 1,
      teacher_id: 1,
      exam_date: todayIso,
      start_time: '00:00',
      end_time: '23:59',
      duration_minutes: 60,
      google_form_url:
        '<iframe src="https://docs.google.com/forms/u/0/d/e/1FAIpQLSfTestEmbed123/edit?usp=sf_link#responses" width="640" height="800">Loading...</iframe>',
      exam_mode: 'active',
      class_ids: [1],
    },
  });
  assert.equal(gfCreate.status, 201);
  assert.equal(
    gfCreate.data.embed_url,
    'https://docs.google.com/forms/d/e/1FAIpQLSfTestEmbed123/viewform?embedded=true'
  );
  await req(`/api/admin/exams/${gfCreate.data.id}`, { method: 'DELETE', headers: adminHeaders });

  const homeHeadersRes = await fetch(`${BASE}/`);
  const cspHeader = homeHeadersRes.headers.get('content-security-policy') || '';
  assert.ok(cspHeader.includes('https://*.google.com'));
  assert.equal(homeHeadersRes.headers.get('cross-origin-opener-policy'), null);
  console.log('✓ 24. Google Forms <iframe/u/0/edit> URL normalization & embed-friendly CSP headers passed');

  // Clean up test session (if still exists)
  await req(`/api/admin/sessions/${sessionId}`, { method: 'DELETE', headers: adminHeaders });

  console.log('\nALL 24 GOOGLE-FORMS-EMBED, LOGIN-GRACE, EXAM-MODE, ANTI-BUBBLE & CBT API TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
