import { db, getSetting, initSchema, setSetting } from './db.js';
import { hashPassword } from './security.js';

export function seedDatabase({ force = false } = {}) {
  initSchema();

  // 1. Seed default Admin accounts ONLY when admins table is completely empty (0 rows)
  // This ensures renaming/deleting the default 'admin' account is NEVER overwritten on app updates!
  const adminCount = db.prepare('SELECT COUNT(*) as c FROM admins').get().c;
  if (adminCount === 0) {
    db.prepare(`
      INSERT INTO admins (username, password_hash, full_name, role)
      VALUES (?, ?, ?, ?)
    `).run('admin', hashPassword('admin123'), 'Administrator Utama SMA Khairul Ulum', 'superadmin');

    db.prepare(`
      INSERT OR IGNORE INTO admins (username, password_hash, full_name, role)
      VALUES (?, ?, ?, ?)
    `).run('proktor', hashPassword('proktor123'), 'Proktor Ujian Ruang 1', 'proktor');
  }

  // Never overwrite or re-seed sample school data once initial seed has already run
  // or if ANY user data already exists in the database!
  const alreadySeeded = getSetting('initial_seed_completed', '') === '1';
  const existingCounts =
    db.prepare('SELECT COUNT(*) as c FROM classes').get().c +
    db.prepare('SELECT COUNT(*) as c FROM students').get().c +
    db.prepare('SELECT COUNT(*) as c FROM teachers').get().c +
    db.prepare('SELECT COUNT(*) as c FROM subjects').get().c +
    db.prepare('SELECT COUNT(*) as c FROM exams').get().c;

  if ((alreadySeeded || existingCounts > 0) && !force) {
    if (!alreadySeeded) setSetting('initial_seed_completed', '1');
    return { seeded: false, message: 'Database sudah memiliki data; data pengguna tetap dipertahankan.' };
  }

  // 2. Seed Classes
  const classesData = [
    ['X IPA 1', 'X', 'Dra. Siti Aminah, M.Pd.', '2026/2027'],
    ['X IPA 2', 'X', 'Budi Santoso, S.Pd.', '2026/2027'],
    ['XI MIPA 1', 'XI', 'H. Ahmad Fauzi, M.Si.', '2026/2027'],
    ['XI IPS 1', 'XI', 'Nurul Hidayah, S.Pd.', '2026/2027'],
    ['XII MIPA 1', 'XII', 'Dr. Rahmat Hidayat, M.Pd.', '2026/2027'],
    ['XII IPS 1', 'XII', 'Rina Kusuma, S.E., M.M.', '2026/2027'],
  ];
  const insertClass = db.prepare(`
    INSERT OR IGNORE INTO classes (name, grade_level, homeroom_teacher, academic_year)
    VALUES (?, ?, ?, ?)
  `);
  for (const c of classesData) insertClass.run(...c);

  const classMap = {};
  for (const row of db.prepare('SELECT id, name FROM classes').all()) {
    classMap[row.name] = row.id;
  }

  // 3. Seed Teachers
  const teachersData = [
    ['198204152008011001', 'Dr. Rahmat Hidayat, M.Pd.', 'rahmat.hidayat@smakhairululum.sch.id', '081234567801'],
    ['198509202010012004', 'Dra. Siti Aminah, M.Pd.', 'siti.aminah@smakhairululum.sch.id', '081234567802'],
    ['198811032012011007', 'H. Ahmad Fauzi, M.Si.', 'ahmad.fauzi@smakhairululum.sch.id', '081234567803'],
    ['199002182015012009', 'Nurul Hidayah, S.Pd.', 'nurul.hidayah@smakhairululum.sch.id', '081234567804'],
    ['199107252016011011', 'Budi Santoso, S.Pd.', 'budi.santoso@smakhairululum.sch.id', '081234567805'],
  ];
  const insertTeacher = db.prepare(`
    INSERT OR IGNORE INTO teachers (nip, full_name, email, phone)
    VALUES (?, ?, ?, ?)
  `);
  for (const t of teachersData) insertTeacher.run(...t);

  const teacherMap = {};
  for (const row of db.prepare('SELECT id, full_name FROM teachers').all()) {
    teacherMap[row.full_name] = row.id;
  }

  // 4. Seed Subjects
  const subjectsData = [
    ['MTK-W', 'Matematika Wajib', 'Aljabar, Kalkulus Dasar, Statistika, dan Peluang'],
    ['FIS-P', 'Fisika', 'Mekanika, Termodinamika, Gelombang, dan Listrik Magnet'],
    ['BIN-W', 'Bahasa Indonesia', 'Literasi, Pemahaman Bacaan, dan Tata Bahasa Baku'],
    ['BIG-W', 'Bahasa Inggris', 'Reading Comprehension, Grammar, and Academic Vocabulary'],
    ['PAI-W', 'Pendidikan Agama Islam', 'Akidah, Akhlak, Fikih, dan Sejarah Kebudayaan Islam'],
    ['INF-P', 'Informatika', 'Algoritma, Struktur Data, Jaringan Komputer, dan Keamanan Siber'],
  ];
  const insertSubject = db.prepare(`
    INSERT OR IGNORE INTO subjects (code, name, description)
    VALUES (?, ?, ?)
  `);
  for (const s of subjectsData) insertSubject.run(...s);

  const subjectMap = {};
  for (const row of db.prepare('SELECT id, code FROM subjects').all()) {
    subjectMap[row.code] = row.id;
  }

  // 5. Seed Students (realistic Indonesian names + 10-digit NISN)
  const studentsData = [
    ['0081234501', 'Ahmad Zaki Pratama', 'XII MIPA 1', 'L'],
    ['0081234502', 'Aisyah Putri Ramadhani', 'XII MIPA 1', 'P'],
    ['0081234503', 'Muhammad Rizky Fadillah', 'XII MIPA 1', 'L'],
    ['0081234504', 'Nabila Zahra Salsabila', 'XII MIPA 1', 'P'],
    ['0081234505', 'Fajar Nugroho', 'XII IPS 1', 'L'],
    ['0081234506', 'Siti Nurhaliza', 'XII IPS 1', 'P'],
    ['0091234507', 'Dimas Aditya Saputra', 'XI MIPA 1', 'L'],
    ['0091234508', 'Putri Maulida Hasanah', 'XI MIPA 1', 'P'],
    ['0091234509', 'Rafi Akbar Ramadhan', 'XI IPS 1', 'L'],
    ['0091234510', 'Dewi Anggraini', 'XI IPS 1', 'P'],
    ['0101234511', 'Reza Mahendra', 'X IPA 1', 'L'],
    ['0101234512', 'Kirana Larasati', 'X IPA 1', 'P'],
    ['0101234513', 'Bagas Dwi Kurniawan', 'X IPA 2', 'L'],
    ['0101234514', 'Syifa Azzahra', 'X IPA 2', 'P'],
  ];
  const insertStudent = db.prepare(`
    INSERT OR IGNORE INTO students (nisn, full_name, class_id, gender, photo_url)
    VALUES (?, ?, ?, ?, '')
  `);
  for (const [nisn, fullName, className, gender] of studentsData) {
    insertStudent.run(nisn, fullName, classMap[className], gender);
  }

  // 6. Seed Active Exams (scheduled for today so immediate testing works seamlessly)
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const todayStr = `${yyyy}-${mm}-${dd}`;

  const examsData = [
    {
      exam_code: 'PAS-MTK-2026',
      title: 'Penilaian Akhir Semester — Matematika Wajib',
      subject_id: subjectMap['MTK-W'],
      teacher_id: teacherMap['Dr. Rahmat Hidayat, M.Pd.'],
      exam_date: todayStr,
      start_time: '00:00',
      end_time: '23:59',
      duration_minutes: 90,
      google_form_url: '/demo-form?exam=PAS-MTK-2026',
      embed_url: '/demo-form?exam=PAS-MTK-2026',
      is_active: 1,
      max_violations: 3,
      classes: ['XII MIPA 1', 'XII IPS 1', 'XI MIPA 1', 'X IPA 1'],
      instructions: 'Gunakan kode ujian PAS-MTK-2026 dan NISN Anda pada formulir ujian. Pastikan menekan tombol KIRIM di bagian bawah formulir.'
    },
    {
      exam_code: 'PAS-INF-2026',
      title: 'Ujian Akhir Semester — Informatika & Keamanan Siber',
      subject_id: subjectMap['INF-P'],
      teacher_id: teacherMap['Budi Santoso, S.Pd.'],
      exam_date: todayStr,
      start_time: '00:00',
      end_time: '23:59',
      duration_minutes: 60,
      google_form_url: 'https://docs.google.com/forms/d/e/1FAIpQLSfD_DEMO_FORM_SMA_KHAIRUL_ULUM/viewform?embedded=true',
      embed_url: 'https://docs.google.com/forms/d/e/1FAIpQLSfD_DEMO_FORM_SMA_KHAIRUL_ULUM/viewform?embedded=true',
      is_active: 1,
      max_violations: 3,
      classes: ['XII MIPA 1', 'XI MIPA 1', 'X IPA 1', 'X IPA 2'],
      instructions: 'Ganti URL Google Forms di Dashboard Admin dengan tautan Google Forms asli sekolah Anda agar soal Google Forms tampil langsung di dalam iframe.'
    },
    {
      exam_code: 'PAS-BIN-2026',
      title: 'Penilaian Akhir Semester — Bahasa Indonesia',
      subject_id: subjectMap['BIN-W'],
      teacher_id: teacherMap['Dra. Siti Aminah, M.Pd.'],
      exam_date: todayStr,
      start_time: '00:00',
      end_time: '23:59',
      duration_minutes: 75,
      google_form_url: '/demo-form?exam=PAS-BIN-2026',
      embed_url: '/demo-form?exam=PAS-BIN-2026',
      is_active: 1,
      max_violations: 3,
      classes: ['XII IPS 1', 'XI IPS 1', 'X IPA 2'],
      instructions: 'Bacalah setiap teks dengan saksama sebelum memilih jawaban yang paling tepat.'
    }
  ];

  const insertExam = db.prepare(`
    INSERT OR IGNORE INTO exams (
      exam_code, title, subject_id, teacher_id, exam_date, start_time, end_time,
      duration_minutes, google_form_url, embed_url, is_active, max_violations, instructions
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertExamClass = db.prepare(`
    INSERT OR IGNORE INTO exam_classes (exam_id, class_id) VALUES (?, ?)
  `);

  for (const ex of examsData) {
    insertExam.run(
      ex.exam_code,
      ex.title,
      ex.subject_id,
      ex.teacher_id,
      ex.exam_date,
      ex.start_time,
      ex.end_time,
      ex.duration_minutes,
      ex.google_form_url,
      ex.embed_url,
      ex.is_active,
      ex.max_violations,
      ex.instructions
    );
    const examRow = db.prepare('SELECT id FROM exams WHERE exam_code = ?').get(ex.exam_code);
    if (examRow) {
      for (const cName of ex.classes) {
        if (classMap[cName]) {
          insertExamClass.run(examRow.id, classMap[cName]);
        }
      }
    }
  }

  setSetting('initial_seed_completed', '1');
  return { seeded: true, message: 'Data awal SMA KHAIRUL ULUM berhasil dibuat.' };
}

// Run directly via `npm run seed`
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const res = seedDatabase();
  console.log(res.message);
}
