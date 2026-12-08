// ============================================================
// The demo sandbox's dataset: the ONE source for both
//   - resetDemoDataAction (src/lib/actions/demo.ts), which writes it through
//     PostgREST when someone presses "Reset data demo" in Pengaturan, and
//   - scripts/gen-demo-seed.mjs, which renders it into supabase/demo/demo-seed.sql.
//
// Every date is RELATIVE to the day it is built. A fixed calendar used to be
// written here, so a few weeks after it was typed every task was past its
// deadline and the whole board turned "Overtime" (effectiveStatus promotes any
// overdue, unfinished task). Now the active edition's Hari-H is always two
// weeks away: finished work sits in the past, ongoing work spans today, and the
// rest is still ahead. Exactly ONE task is deliberately overdue so the Overtime
// state is still there to look at.
//
// Dependency-free on purpose: the node script imports this file directly
// (Node strips the types), so it must not import anything, and must only use
// TypeScript syntax that can be erased (no enums, no namespaces).
//
// All people, associations and links here are fictional.
// ============================================================

/** A calendar date `offset` days from the build day, as yyyy-mm-dd. */
export type DayFn = (offset: number) => string;
/** An instant `hours` hours before the build moment, as an ISO timestamp. */
export type AgoFn = (hours: number) => string;

export type DemoRow = Record<string, unknown>;

/**
 * Insert order (parents before children). The wipe runs the reverse.
 * `links` comes before tasks/prospects because task_links, task_refs and
 * prospect_links point at Super Link entries by id.
 */
export const DEMO_TABLES = [
  "events", "divisions", "members", "teams", "links",
  "tasks", "task_links", "task_refs", "task_comments",
  "budget_plans", "budget_items", "rundown", "job_harih",
  "prospects", "prospect_links",
  "fgd_plans", "fgd_rows", "compare_subjects", "compare_entries",
  "broadcasts", "broadcast_recipients", "faqs",
] as const;
export type DemoTable = (typeof DEMO_TABLES)[number];
export type DemoSeed = Record<DemoTable, DemoRow[]>;

export const DEMO_EVENT_ID = "demo-ov";
const PAST = "demo-ov-lalu";
const NEXT = "demo-ov-berikutnya";

/** The active edition's Hari-H, in days from the build day. */
export const DEMO_HARI_H = 14;

/**
 * A stable uuid per (table tag, n). Stable ids let rows reference each other
 * (a comment's task, a Super Link entry's owner) without a round trip, and keep
 * the SQL file and the reset byte-for-byte the same dataset.
 */
export function demoId(tag: number, n: number): string {
  const t = tag.toString(16).padStart(2, "0");
  return `de${t}0000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}
const T_TASK = 1, T_LINK = 2, T_PROSPECT = 3, T_PLAN = 4, T_FGD = 5,
  T_SUBJECT = 6, T_BROADCAST = 7, T_COMMENT = 8;

/** Building `day`/`ago` for a real moment, in the committee's own timezone. */
export function demoClock(now: Date = new Date()): { day: DayFn; ago: AgoFn } {
  // en-CA formats as yyyy-mm-dd. Asia/Jakarta so a reset at 01.00 WIB does not
  // build "yesterday" from the server's UTC clock.
  const base = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
  const [y, m, d] = base.split("-").map(Number);
  return {
    day: (offset) => new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10),
    ago: (hours) => new Date(now.getTime() - hours * 3_600_000).toISOString(),
  };
}

export const angkatanFromNrpNum = (nrp: string) => 2000 + parseInt(nrp.slice(4, 6), 10);

// ------------------------------------------------------------------
// Static building blocks
// ------------------------------------------------------------------

// [key, name, short, color, exclude_from_rundown]
const DIVISIONS = [
  ["PIC", "PIC Ormawa Visit", "PIC", "#6366f1", true],
  ["COORDINATOR", "Coordinator", "CORD", "#8b5cf6", true],
  ["SECRETARY", "Secretary", "SEC", "#ec4899", true],
  ["TREASURER", "Treasurer", "TRE", "#f59e0b", true],
  ["LO", "Liaison Officer", "LO", "#0ea5e9", false],
  ["EVENT", "Event", "EVE", "#10b981", false],
  ["CONSUMPTION", "Consumption", "CON", "#f97316", false],
  ["OPERATIONAL", "Operational", "OPR", "#64748b", false],
  ["CREATIVE", "Creative", "CRE", "#d946ef", false],
  ["MARKETING", "Marketing", "MRT", "#f43f5e", false],
  ["OUTSOURCE", "Outsource", "OUT", "#14b8a6", false],
] as const;

// [name, nickname, nrp, type, divisions] - the first division is the primary.
// Dewi and Hendra sit in two divisions, which the roster shows off.
const MEMBERS = [
  ["Nadia Putri Maharani", "Nadia", "5026221001", "fungsionaris", ["PIC"]],
  ["Arif Rahman Hakim", "Arif", "5026221002", "fungsionaris", ["COORDINATOR"]],
  ["Siti Rahma", "Siti", "5026221003", "fungsionaris", ["SECRETARY"]],
  ["Kevin Halim", "Kevin", "5026221004", "fungsionaris", ["TREASURER"]],
  ["Andi Wijaya", "Andi", "5026231005", "fungsionaris", ["LO"]],
  ["Budi Santoso", "Budi", "5026231006", "fungsionaris", ["EVENT"]],
  ["Rina Oktaviani", "Rina", "5026231007", "fungsionaris", ["CONSUMPTION"]],
  ["Yoga Prasetyo", "Yoga", "5026231008", "fungsionaris", ["OPERATIONAL"]],
  ["Dewi Lestari", "Dewi", "5026231009", "fungsionaris", ["CREATIVE", "MARKETING"]],
  ["Rizky Pratama", "Rizky", "5026231010", "fungsionaris", ["MARKETING"]],
  ["Hendra Gunawan", "Hendra", "5026231011", "fungsionaris", ["OUTSOURCE", "OPERATIONAL"]],
  ["Laras Ayu Pertiwi", "Laras", "5026241012", "intern", ["SECRETARY"]],
  ["Bagas Saputra", "Bagas", "5026241013", "intern", ["LO"]],
  ["Maya Kusuma", "Maya", "5026241014", "intern", ["EVENT"]],
  ["Putri Anggraini", "Putri", "5026241015", "intern", ["CONSUMPTION"]],
  ["Fajar Nugroho", "Fajar", "5026241016", "intern", ["OPERATIONAL"]],
  ["Salsa Amelia", "Salsa", "5026241017", "intern", ["CREATIVE"]],
] as const;

// [division, coordinator]: the roster is derived from members.divisions, so a
// team row only names its coordinator (a fungsionaris of the same division).
const TEAMS = [
  ["PIC", "Nadia"], ["COORDINATOR", "Arif"], ["SECRETARY", "Siti"], ["TREASURER", "Kevin"],
  ["LO", "Andi"], ["EVENT", "Budi"], ["CONSUMPTION", "Rina"], ["OPERATIONAL", "Yoga"],
  ["CREATIVE", "Dewi"], ["MARKETING", "Rizky"], ["OUTSOURCE", "Hendra"],
] as const;

const FAQS = [
  ["Apa itu Ormawa Visit?", "Ormawa Visit adalah kegiatan kunjungan antar Organisasi Mahasiswa untuk berbagi informasi, benchmarking sistem organisasi dan program kerja, memperluas relasi, serta membuka peluang kolaborasi antar himpunan."],
  ["Berapa kali Ormawa Visit dalam satu kabinet?", "Untuk saat ini minimal 2 kali: satu ke himpunan di luar ITS dan satu ke himpunan dalam ITS. Jumlah ini bisa berubah."],
  ["Divisi apa saja yang bekerja di Ormawa Visit?", "Liaison Officer, Event, Consumption, Operational, dan Creative. Tiap Ormawa Visit bisa punya susunan divisi yang sedikit berbeda."],
  ["Apa itu FGD (Focus Group Discussion)?", "FGD adalah agenda kecil saat hari pelaksanaan yang memasangkan departemen HMSI dengan departemen himpunan partner yang mirip, untuk menjalin relasi serta bertukar insight."],
  ["Apa itu Creative Corner?", "Media untuk peserta menuangkan sisi seninya saat acara. Peserta boleh menulis atau menggambar apa saja selama tidak mengandung SARA. Biasanya berupa papan tulis dengan spidol dan sticky notes."],
  ["Bagaimana cara update status dan mengisi hasil tugasku?", "Buka menu Work Breakdown, cari tugasmu, lalu klik label status untuk mengubahnya. Untuk mengisi hasil, buka tugasnya dan isi bagian Hasil. Hasil berupa link (Google Drive, Docs, foto) sangat disarankan."],
  ["Peran apa saja yang ada di sistem ini?", "Admin/PIC (akses penuh), Koordinator (kelola tugas, rundown, dan Hari-H), Staff dan Intern (mengisi dan memperbarui tugas tanpa menghapus), serta Tamu (hanya melihat)."],
  ["Bagaimana cara fokus ke tugas divisiku saja?", "Di Work Breakdown, pakai filter Divisi di toolbar. Centang divisimu untuk menyaring tampilan, atau kosongkan centang untuk melihat semuanya."],
  ["Bagaimana cara ganti Ormawa Visit yang sedang dilihat?", "Gunakan pemilih Ormawa Visit di bagian atas. Semua menu otomatis menampilkan data untuk Ormawa Visit yang kamu pilih saja."],
  ["Kenapa data di Mode Demo berubah sendiri?", "Mode Demo adalah ruang coba-coba. Admin bisa menekan Reset data demo di Pengaturan, dan semua data kembali ke contoh awal dengan tanggal yang disesuaikan ke hari itu."],
  ["Aku menemukan bug atau punya saran, ke mana?", "Sampaikan langsung ke PIC Ormawa Visit. Masukan sangat diharapkan agar sistem terus membaik."],
] as const;

// ------------------------------------------------------------------
// The builder
// ------------------------------------------------------------------

type TaskSpec = {
  div: string; title: string; pic: string;
  status: "todo" | "ongoing" | "done" | "overtime";
  start: number; end: number;
  notes?: string; result?: string; evaluation?: string;
};

export function buildDemoSeed(day: DayFn, ago: AgoFn): DemoSeed {
  const s: DemoSeed = Object.fromEntries(DEMO_TABLES.map((t) => [t, []])) as unknown as DemoSeed;
  const EV = DEMO_EVENT_ID;
  const H = DEMO_HARI_H;

  // --- editions ---------------------------------------------------
  // `order` is left out on events/divisions/faqs/budget_items: those columns
  // draw from a sequence (0044), so rows number themselves in insert order and
  // a row the visitor adds afterwards lands at the end instead of colliding.
  s.events.push(
    {
      id: PAST, code: "DEMO-25", title: "Ormawa Visit Demo 2025", partner: "HIMA Arsip",
      campus: "Universitas Arsip", type: "external", mode: "offline", cabinet: "Sandbox Lama",
      event_date: day(-120), plan_start: day(-165), plan_end: day(-121),
      location: "Aula Universitas Arsip", status: "done", locked: true,
      attendance_hmsi: 38, feedback_hmsi_count: 30, feedback_hmsi_rating: 4.6,
      feedback_partner_count: 25, feedback_partner_rating: 4.4,
      report_url: "https://example.com/demo/lpj-ov-2025",
    },
    {
      id: EV, code: "DEMO", title: "Ormawa Visit Demo", partner: "Himpunan Demo",
      campus: "Universitas Contoh", type: "external", mode: "offline", cabinet: "Sandbox",
      event_date: day(H), plan_start: day(-35), plan_end: day(H - 1),
      location: "Ruang Demo, Gedung Contoh", status: "active", locked: false,
    },
    {
      id: NEXT, code: "DEMO-INT", title: "Ormawa Visit Internal Demo", partner: "",
      campus: "", type: "internal", mode: "offline", cabinet: "Sandbox",
      event_date: day(90), plan_start: day(40), plan_end: day(89),
      location: "", status: "planning", locked: false,
    },
  );

  const addDivisions = (event: string, keys: readonly string[]) => {
    for (const [key, name, short, color, excl] of DIVISIONS) {
      if (!keys.includes(key)) continue;
      s.divisions.push({ event_id: event, key, name, short, color, exclude_from_rundown: excl });
    }
  };
  addDivisions(EV, DIVISIONS.map((d) => d[0]));
  addDivisions(PAST, ["PIC", "SECRETARY", "TREASURER", "LO", "EVENT", "CONSUMPTION", "CREATIVE"]);
  addDivisions(NEXT, ["PIC", "SECRETARY", "LO", "EVENT", "CREATIVE"]);

  const addMembers = (event: string, nicknames?: readonly string[]) => {
    for (const [name, nickname, nrp, type, divisions] of MEMBERS) {
      if (nicknames && !nicknames.includes(nickname)) continue;
      s.members.push({
        event_id: event, name, nickname, nrp, type, year: angkatanFromNrpNum(nrp),
        divisions: [...divisions], division: divisions[0],
      });
    }
  };
  addMembers(EV);
  // Last year's committee: the fungsionaris who were already around.
  addMembers(PAST, ["Nadia", "Siti", "Kevin", "Andi", "Budi", "Rina", "Dewi"]);

  for (const [division, coordinator] of TEAMS)
    s.teams.push({ event_id: EV, division, coordinator, fungsionaris: "", intern: "" });
  for (const [division, coordinator] of [["PIC", "Nadia"], ["SECRETARY", "Siti"], ["LO", "Andi"], ["EVENT", "Budi"], ["CREATIVE", "Dewi"]])
    s.teams.push({ event_id: PAST, division, coordinator, fungsionaris: "", intern: "" });

  // --- Super Link (manual entries) ---------------------------------
  let linkN = 0;
  const link = (event: string, section: string, division: string, name: string, url: string, note = "", source = "demo") => {
    const id = demoId(T_LINK, ++linkN);
    s.links.push({ id, event_id: event, section, division, name, url, note, source });
    return id;
  };
  link(EV, "Proposal", "SECRETARY", "Proposal Ormawa Visit Demo", "https://example.com/demo/proposal", "Versi final yang dikirim ke partner");
  link(EV, "Surat", "SECRETARY", "Surat Undangan Resmi", "https://example.com/demo/surat-undangan");
  link(EV, "Surat", "SECRETARY", "Surat Peminjaman Ruangan", "https://example.com/demo/surat-ruangan");
  const L_RAB = link(EV, "Keuangan", "TREASURER", "Spreadsheet RAB", "https://example.com/demo/rab");
  const L_CONTACT = link(EV, "Kontak", "LO", "Kontak Himpunan Partner", "https://example.com/demo/kontak-partner", "CP humas tiap himpunan");
  const L_TEMPLATE = link(EV, "Template", "EVENT", "Template Rundown", "https://example.com/demo/template-rundown");
  link(EV, "Formulir", "EVENT", "Form Pendaftaran Peserta", "https://example.com/demo/form-peserta");
  link(EV, "Formulir", "EVENT", "Form Feedback Peserta", "https://example.com/demo/form-feedback");
  link(EV, "Desain", "CREATIVE", "Folder Aset Desain", "https://example.com/demo/aset-desain");
  link(EV, "Dokumentasi", "CREATIVE", "Drive Dokumentasi", "https://example.com/demo/dokumentasi");
  link(EV, "Publikasi", "MARKETING", "Kalender Konten Instagram", "https://example.com/demo/kalender-konten");
  link(EV, "Vendor", "OUTSOURCE", "Daftar Vendor Percetakan", "https://example.com/demo/vendor");
  link(PAST, "Proposal", "SECRETARY", "Proposal Ormawa Visit 2025", "https://example.com/demo/proposal-2025");
  link(PAST, "Dokumentasi", "CREATIVE", "Album Dokumentasi 2025", "https://example.com/demo/album-2025");
  link(PAST, "Laporan", "PIC", "LPJ Ormawa Visit 2025", "https://example.com/demo/lpj-ov-2025");

  // --- tasks -------------------------------------------------------
  let taskN = 0;
  const noByScope: Record<string, number> = {};
  const taskId: Record<string, string> = {};
  const addTasks = (event: string, specs: TaskSpec[]) => {
    for (const t of specs) {
      const scope = `${event}/${t.div}`;
      noByScope[scope] = (noByScope[scope] ?? 0) + 1;
      const id = demoId(T_TASK, ++taskN);
      taskId[`${event}/${t.title}`] = id;
      s.tasks.push({
        id, event_id: event, division: t.div, no: String(noByScope[scope]), pic: t.pic, title: t.title,
        start_date: day(t.start), start_raw: "", end_date: day(t.end), end_raw: "",
        notes: t.notes ?? "", result: t.result ?? "", evaluation: t.evaluation ?? "", status: t.status,
      });
    }
  };

  // Today is 0 and Hari-H is +14. Past = done, spanning today = ongoing,
  // ahead = todo. "Plotting pasangan FGD" is the one deliberate exception.
  addTasks(EV, [
    { div: "PIC", title: "Tetapkan target & timeline Ormawa Visit", pic: "Nadia", status: "done", start: -35, end: -30, result: "Timeline disepakati di rapat perdana.", evaluation: "Target jelas sejak awal, jadi tiap divisi bisa menyusun jadwalnya sendiri." },
    { div: "PIC", title: "Rapat koordinasi mingguan", pic: "Nadia", status: "ongoing", start: -28, end: H - 1, notes: "Setiap Jumat pukul 19.00 lewat Zoom." },
    { div: "PIC", title: "Briefing seluruh panitia H-1", pic: "Nadia", status: "todo", start: H - 1, end: H - 1 },
    { div: "COORDINATOR", title: "Pantau progres tiap divisi", pic: "Arif", status: "ongoing", start: -21, end: H - 2, notes: "Cek Work Breakdown tiap Senin, tandai yang tertinggal." },
    { div: "COORDINATOR", title: "Evaluasi akhir & laporan pertanggungjawaban", pic: "Arif", status: "todo", start: H + 1, end: H + 11 },
    { div: "SECRETARY", title: "Buat proposal kegiatan", pic: "Siti", status: "done", start: -33, end: -26, result: "Proposal final sudah dikirim ke himpunan partner.", evaluation: "Revisi dua kali karena anggaran berubah, lain kali tunggu RAB final dulu." },
    { div: "SECRETARY", title: "Surat undangan resmi ke himpunan partner", pic: "Laras", status: "done", start: -20, end: -15, result: "Surat bernomor sudah ditandatangani ketua." },
    { div: "SECRETARY", title: "Notulensi rapat koordinasi", pic: "Laras", status: "ongoing", start: -7, end: 3 },
    { div: "SECRETARY", title: "Absensi & notulensi Hari-H", pic: "Siti", status: "todo", start: H, end: H },
    { div: "TREASURER", title: "Susun RAB", pic: "Kevin", status: "done", start: -30, end: -24, result: "RAB utama dan RAB alternatif (online) sudah ada di menu Anggaran." },
    { div: "TREASURER", title: "Ajukan pencairan dana", pic: "Kevin", status: "ongoing", start: -3, end: 4 },
    { div: "TREASURER", title: "Laporan keuangan akhir", pic: "Kevin", status: "todo", start: H + 1, end: H + 7 },
    { div: "LO", title: "Hubungi calon himpunan partner", pic: "Andi", status: "done", start: -32, end: -22, result: "Enam himpunan dihubungi, dua menerima. Rinciannya di Reach & Offer." },
    { div: "LO", title: "Koordinasi teknis dengan himpunan partner", pic: "Andi", status: "ongoing", start: -10, end: 10, notes: "Bahas jumlah peserta, ruang FGD, dan parkir bus." },
    { div: "LO", title: "Follow up konfirmasi kehadiran", pic: "Bagas", status: "todo", start: 5, end: 11 },
    { div: "EVENT", title: "Susun konsep acara", pic: "Budi", status: "done", start: -28, end: -21, result: "Konsep: sharing session, FGD per departemen, lalu games." },
    { div: "EVENT", title: "Buat rundown acara", pic: "Maya", status: "ongoing", start: -6, end: 5 },
    { div: "EVENT", title: "Siapkan materi sharing session", pic: "Budi", status: "todo", start: 2, end: 10 },
    { div: "EVENT", title: "Plotting pasangan FGD", pic: "Maya", status: "ongoing", start: -9, end: -2, notes: "Contoh tugas yang lewat tenggat: statusnya otomatis jadi Overtime." },
    { div: "CONSUMPTION", title: "Survei vendor konsumsi", pic: "Rina", status: "done", start: -14, end: -9, result: "Tiga vendor dibandingkan, dipilih Katering Contoh." },
    { div: "CONSUMPTION", title: "Pesan konsumsi peserta", pic: "Putri", status: "todo", start: 6, end: 12 },
    { div: "OPERATIONAL", title: "Booking ruangan & perlengkapan", pic: "Yoga", status: "done", start: -18, end: -12 },
    { div: "OPERATIONAL", title: "Cek kesiapan sound system & proyektor", pic: "Fajar", status: "todo", start: H - 3, end: H - 1 },
    { div: "CREATIVE", title: "Desain feeds & poster publikasi", pic: "Dewi", status: "done", start: -16, end: -10, result: "Feeds 3 slide dan poster A3 sudah terbit." },
    { div: "CREATIVE", title: "Desain cinderamata / plakat", pic: "Salsa", status: "ongoing", start: -4, end: 6 },
    { div: "CREATIVE", title: "Dokumentasi Hari-H", pic: "Salsa", status: "todo", start: H, end: H },
    { div: "MARKETING", title: "Publikasi di media sosial", pic: "Rizky", status: "ongoing", start: -9, end: H - 1 },
    { div: "MARKETING", title: "Buat aftermovie & recap", pic: "Dewi", status: "todo", start: H + 1, end: H + 10 },
    { div: "OUTSOURCE", title: "Hubungi vendor percetakan banner", pic: "Hendra", status: "done", start: -12, end: -8 },
    { div: "OUTSOURCE", title: "Ambil pesanan cetak", pic: "Hendra", status: "todo", start: H - 5, end: H - 2 },
  ]);
  addTasks(PAST, [
    { div: "PIC", title: "Tetapkan target Ormawa Visit 2025", pic: "Nadia", status: "done", start: -165, end: -160 },
    { div: "SECRETARY", title: "Proposal & surat undangan", pic: "Siti", status: "done", start: -158, end: -150 },
    { div: "TREASURER", title: "Susun dan cairkan RAB", pic: "Kevin", status: "done", start: -155, end: -140 },
    { div: "LO", title: "Koordinasi dengan HIMA Arsip", pic: "Andi", status: "done", start: -150, end: -122 },
    { div: "EVENT", title: "Rundown & konsep acara", pic: "Budi", status: "done", start: -145, end: -125 },
    { div: "CONSUMPTION", title: "Konsumsi peserta", pic: "Rina", status: "done", start: -130, end: -121 },
    { div: "CREATIVE", title: "Publikasi & dokumentasi", pic: "Dewi", status: "done", start: -140, end: -118 },
    { div: "PIC", title: "Laporan pertanggungjawaban", pic: "Nadia", status: "done", start: -119, end: -110, result: "LPJ sudah diterima BPH." },
  ]);
  addTasks(NEXT, [
    { div: "PIC", title: "Tentukan himpunan sasaran internal", pic: "", status: "todo", start: 40, end: 47 },
    { div: "SECRETARY", title: "Draft proposal Ormawa Visit internal", pic: "", status: "todo", start: 45, end: 55 },
    { div: "LO", title: "Hubungi himpunan internal", pic: "", status: "todo", start: 48, end: 60 },
    { div: "EVENT", title: "Konsep acara internal", pic: "", status: "todo", start: 55, end: 70 },
  ]);

  // Task results are always published to Super Link (taskLinkSchema forces it),
  // so each one owns a "Hasil Tugas" entry with source "task".
  const taskResult = (title: string, division: string, label: string, url: string) => {
    const task_id = taskId[`${EV}/${title}`];
    const link_id = link(EV, "Hasil Tugas", division, label, url, title, "task");
    s.task_links.push({ task_id, url, label, in_super_link: true, link_id, order: 0 });
  };
  taskResult("Buat proposal kegiatan", "SECRETARY", "Proposal final (PDF)", "https://example.com/demo/hasil/proposal-final");
  taskResult("Surat undangan resmi ke himpunan partner", "SECRETARY", "Surat undangan bertanda tangan", "https://example.com/demo/hasil/surat-undangan");
  taskResult("Susun RAB", "TREASURER", "RAB final", "https://example.com/demo/hasil/rab-final");
  taskResult("Desain feeds & poster publikasi", "CREATIVE", "Feeds & poster", "https://example.com/demo/hasil/feeds-poster");
  taskResult("Survei vendor konsumsi", "CONSUMPTION", "Perbandingan vendor konsumsi", "https://example.com/demo/hasil/vendor-konsumsi");

  // References point AT Super Link entries. An empty label follows the entry's
  // name, which is how the app stores a picked reference.
  s.task_refs.push(
    { task_id: taskId[`${EV}/Buat rundown acara`], url: "https://example.com/demo/template-rundown", label: "", link_id: L_TEMPLATE, order: 0 },
    { task_id: taskId[`${EV}/Koordinasi teknis dengan himpunan partner`], url: "https://example.com/demo/kontak-partner", label: "", link_id: L_CONTACT, order: 0 },
    { task_id: taskId[`${EV}/Ajukan pencairan dana`], url: "https://example.com/demo/rab", label: "", link_id: L_RAB, order: 0 },
  );

  // --- comments (authors are the demo identities from demo-users.ts) -------
  let commentN = 0;
  const comment = (title: string, author: [string, string, string], body: string, hoursAgo: number, opts: { parent?: string; resolvedBy?: string; resolvedAgo?: number } = {}) => {
    const id = demoId(T_COMMENT, ++commentN);
    s.task_comments.push({
      id, task_id: taskId[`${EV}/${title}`], parent_id: opts.parent ?? null, body,
      author_id: author[0], author_name: author[1], author_role: author[2],
      resolved: !!opts.resolvedBy, resolved_at: opts.resolvedBy ? ago(opts.resolvedAgo ?? 1) : null,
      resolved_by: opts.resolvedBy ?? "", created_at: ago(hoursAgo),
    });
    return id;
  };
  const ADMIN: [string, string, string] = ["u-admin", "Admin", "admin"];
  const COORD: [string, string, string] = ["u-coord", "Koordinator", "coordinator"];
  const STAFF: [string, string, string] = ["u-staff", "Staff", "staff"];
  const INTERN: [string, string, string] = ["u-intern", "Intern", "intern"];
  const c1 = comment("Buat rundown acara", COORD, "Durasi FGD tolong ditambah 15 menit, kemarin partner minta waktu diskusi lebih panjang.", 50, { resolvedBy: "Koordinator", resolvedAgo: 20 });
  comment("Buat rundown acara", INTERN, "Siap, sudah aku ubah jadi 1 jam 15 menit dan games digeser.", 30, { parent: c1 });
  const c2 = comment("Publikasi di media sosial", ADMIN, "Jadwal posting countdown H-7 sampai H-1 sudah ada belum?", 26);
  comment("Publikasi di media sosial", STAFF, "Sudah ada di Kalender Konten Instagram (Super Link), tinggal finalisasi caption.", 22, { parent: c2 });
  comment("Plotting pasangan FGD", ADMIN, "Tugas ini sudah lewat tenggat. Ada kendala dari pihak partner?", 6);
  comment("Ajukan pencairan dana", COORD, "Lampirkan RAB final waktu pengajuan ya, supaya tidak bolak-balik.", 12);

  // --- budget --------------------------------------------------------
  const P_MAIN = demoId(T_PLAN, 1), P_ONLINE = demoId(T_PLAN, 2), P_PAST = demoId(T_PLAN, 3);
  s.budget_plans.push(
    { id: P_MAIN, name: "RAB Ormawa Visit Demo", event_id: EV, is_primary: true },
    { id: P_ONLINE, name: "RAB Alternatif (Online)", event_id: EV, is_primary: false },
    { id: P_PAST, name: "RAB Ormawa Visit 2025", event_id: PAST, is_primary: true },
  );
  const COLORS: Record<string, string> = {
    KONSUMSI: "#f97316", ACARA: "#10b981", KESEKRETARIATAN: "#ec4899", KREATIF: "#d946ef",
    OPERASIONAL: "#64748b", DARING: "#0ea5e9",
  };
  const items = (plan_id: string, rows: [string, string, number, string, number][]) =>
    rows.forEach(([category, name, qty, unit, unit_price], i) =>
      s.budget_items.push({
        plan_id, category, no: i + 1, name, qty, unit, unit_price,
        total: qty * unit_price, category_color: COLORS[category] ?? null,
      }));
  items(P_MAIN, [
    ["KONSUMSI", "Snack peserta", 60, "box", 15000],
    ["KONSUMSI", "Makan siang", 60, "box", 25000],
    ["KONSUMSI", "Air mineral", 6, "dus", 45000],
    ["ACARA", "Plakat / cinderamata", 2, "buah", 150000],
    ["ACARA", "Hadiah games", 5, "paket", 30000],
    ["ACARA", "Sertifikat peserta", 60, "lembar", 2000],
    ["KESEKRETARIATAN", "Cetak proposal", 3, "eksemplar", 25000],
    ["KESEKRETARIATAN", "ATK & map", 1, "paket", 75000],
    ["KREATIF", "Cetak banner", 1, "buah", 120000],
    ["KREATIF", "Cetak poster A3", 5, "lembar", 10000],
    ["KREATIF", "Name tag panitia", 25, "buah", 3000],
    ["OPERASIONAL", "Sewa sound system", 1, "paket", 350000],
    ["OPERASIONAL", "Transport perlengkapan", 1, "paket", 150000],
  ]);
  items(P_ONLINE, [
    ["DARING", "Langganan Zoom", 1, "bulan", 200000],
    ["DARING", "Kuota internet panitia", 10, "orang", 50000],
    ["ACARA", "Hadiah games (e-wallet)", 5, "orang", 25000],
    ["KREATIF", "Desain e-sertifikat", 1, "paket", 50000],
  ]);
  items(P_PAST, [
    ["KONSUMSI", "Snack & makan siang", 45, "box", 35000],
    ["ACARA", "Plakat", 1, "buah", 150000],
    ["KREATIF", "Cetak banner", 1, "buah", 110000],
    ["OPERASIONAL", "Sewa bus", 1, "hari", 1500000],
  ]);

  // --- rundown (Hari-H) ------------------------------------------------
  // [start, end, duration, activity, catatan, mc, operator, division_jobs, merges]
  type RundownRow = [string, string, string, string, string, string, string, Record<string, string>, Record<string, number>?];
  const rundown = (event: string, rows: RundownRow[]) =>
    rows.forEach(([time_start, time_end, duration, activity, keterangan, mc, operator, division_jobs, merges], i) =>
      s.rundown.push({
        event_id: event, variant: "A", no: i + 1, time_start, time_end, duration, activity,
        keterangan, mc, operator, division_jobs, merges: merges ?? {},
      }));
  rundown(EV, [
    ["07.00", "07.30", "30'", "Persiapan & briefing panitia", "Semua panitia hadir 06.45", "", "Cek sound & proyektor",
      { LO: "Standby di gerbang", EVENT: "Briefing alur acara", CONSUMPTION: "Tata meja konsumsi", OPERATIONAL: "Setting ruangan", CREATIVE: "Cek kamera & baterai" }],
    ["07.30", "08.00", "30'", "Kedatangan himpunan partner", "", "", "",
      { LO: "Menjemput & mengarahkan rombongan", EVENT: "Siapkan meja registrasi", MARKETING: "Story kedatangan" }, { LO: 2 }],
    ["08.00", "08.30", "30'", "Registrasi peserta", "Pakai Form Pendaftaran Peserta", "", "Musik latar",
      { EVENT: "Registrasi & absensi", CONSUMPTION: "Bagikan snack", CREATIVE: "Foto registrasi" }],
    ["08.30", "08.45", "15'", "Pembukaan", "", "Maya", "Video opening",
      { EVENT: "Standby panggung", OPERATIONAL: "Lampu & mic" }, { mc: 2 }],
    ["08.45", "09.00", "15'", "Sambutan ketua himpunan & partner", "", "", "Mic podium",
      { LO: "Dampingi ketua partner", CREATIVE: "Dokumentasi sambutan" }],
    ["09.00", "10.00", "1j", "Sharing session organisasi", "Tanya jawab 15 menit terakhir", "Maya", "https://example.com/demo/slide-sharing",
      { EVENT: "Moderator", MARKETING: "Live story", CREATIVE: "Dokumentasi" }],
    ["10.00", "11.15", "1j 15'", "FGD per departemen", "Ruang FGD dibagi per bidang, lihat menu Himpunan", "", "",
      { LO: "Antar peserta ke ruang FGD", EVENT: "Fasilitator FGD", OPERATIONAL: "Siapkan 6 ruang FGD", OUTSOURCE: "Standby teknisi" }],
    ["11.15", "11.45", "30'", "Ishoma", "", "", "Musik latar",
      { CONSUMPTION: "Distribusi makan siang", OPERATIONAL: "Arahkan ke mushola" }],
    ["11.45", "12.15", "30'", "Games & networking", "", "Maya", "Timer games",
      { EVENT: "Pandu games", CREATIVE: "Dokumentasi games" }],
    ["12.15", "12.30", "15'", "Penyerahan cinderamata & foto bersama", "", "Maya", "",
      { LO: "Siapkan plakat", CREATIVE: "Foto bersama", MARKETING: "Upload foto bersama" }],
    ["12.30", "13.00", "30'", "Penutupan & beres-beres", "Cek barang tertinggal", "", "Matikan peralatan",
      { LO: "Antar rombongan pulang", OPERATIONAL: "Beres-beres ruangan", OUTSOURCE: "Kembalikan sewaan" }],
  ]);
  rundown(PAST, [
    ["08.00", "08.30", "30'", "Registrasi", "", "", "", { EVENT: "Registrasi" }],
    ["08.30", "09.00", "30'", "Pembukaan & sambutan", "", "Budi", "", { LO: "Dampingi partner" }],
    ["09.00", "10.30", "1j 30'", "Sharing & FGD", "", "", "", { EVENT: "Moderator" }],
    ["10.30", "11.30", "1j", "Games", "", "Budi", "", { EVENT: "Pandu games" }],
    ["11.30", "12.00", "30'", "Penutupan", "", "", "", { CREATIVE: "Foto bersama" }],
  ]);

  // --- Hari-H job desk -------------------------------------------------
  const jobs = (event: string, rows: [string, string, string][]) =>
    rows.forEach(([job, pic, notes], i) => s.job_harih.push({ event_id: event, no: String(i + 1), job, pic, notes }));
  jobs(EV, [
    ["Penanggung jawab acara", "Nadia", "Pegang HT channel 1"],
    ["MC", "Maya", "Naskah MC dibagikan H-3"],
    ["Registrasi & absensi", "Siti, Laras", "Meja registrasi di lobi"],
    ["LO rombongan partner", "Andi, Bagas", "Jemput di gerbang depan"],
    ["Fasilitator FGD", "Budi", "6 ruang, 1 fasilitator per ruang"],
    ["Konsumsi", "Rina, Putri", "Snack 08.00, makan siang 11.15"],
    ["Perlengkapan & ruangan", "Yoga, Fajar", "Kunci ruangan ambil di TU jam 06.30"],
    ["Dokumentasi", "Dewi, Salsa", "Foto + video untuk aftermovie"],
    ["Live media sosial", "Rizky", "Story setiap sesi"],
    ["Teknisi sewaan", "Hendra", "Kontak vendor di Super Link"],
  ]);
  jobs(PAST, [
    ["MC", "Budi", ""],
    ["LO", "Andi", ""],
    ["Dokumentasi", "Dewi", ""],
  ]);

  // --- Reach & Offer ---------------------------------------------------
  // [org, campus, location, pic, contact, mode, contact_status, their, ours, done, primary, notes, contactedDay]
  type ProspectRow = [string, string, string, string, string, string, string, string, string, boolean, boolean, string, number];
  let prospectN = 0;
  const prospectId: Record<string, string> = {};
  const prospects = (event: string, rows: ProspectRow[]) =>
    rows.forEach(([org_name, campus, location, pic, contact, mode, contact_status, their_response, our_response, done, is_primary, notes, contacted], i) => {
      const id = demoId(T_PROSPECT, ++prospectN);
      prospectId[`${event}/${org_name}`] = id;
      s.prospects.push({
        id, event_id: event, batch: "", no: String(i + 1), date_text: day(contacted), month: "",
        contact, org_name, campus, location, pic, mode, contact_status, their_response,
        our_response, done, is_primary, notes, source: "demo",
      });
    });
  prospects(EV, [
    ["Himpunan Demo", "Universitas Contoh", "Malang", "Andi", "@himpunandemo (IG)", "offline", "DIHUBUNGI", "DITERIMA", "TERIMA", true, true, "Partner utama, jadwal sudah fix.", -30],
    ["HM Informatika Sample", "Institut Sample", "Surabaya", "Bagas", "0812-0000-0001 (Humas)", "offline", "DIHUBUNGI", "DITERIMA", "TUNGGU", false, false, "Menerima, sedang dibandingkan di menu Himpunan.", -28],
    ["Himpunan Teknik Uji", "Politeknik Uji", "Bandung", "Andi", "@hmtu.uji (IG)", "online", "DIHUBUNGI", "DITOLAK", "", true, false, "Bentrok jadwal UAS mereka.", -27],
    ["KM Sistem Contoh", "Universitas Placeholder", "Yogyakarta", "Bagas", "0812-0000-0002", "offline", "MENGHUBUNGI", "DITUNGGU", "", false, false, "Menunggu rapat internal mereka.", -20],
    ["HIMA Data Fiktif", "Universitas Fiktif", "Jakarta", "Andi", "@himadatafiktif (IG)", "", "MENGHUBUNGI", "", "", false, false, "", -5],
    ["Himpunan Mahasiswa Dummy", "Universitas Dummy", "Semarang", "", "", "", "", "", "", false, false, "Calon untuk dihubungi.", 0],
  ]);
  prospects(PAST, [
    ["HIMA Arsip", "Universitas Arsip", "Surabaya", "Andi", "@himaarsip (IG)", "offline", "DIHUBUNGI", "DITERIMA", "TERIMA", true, true, "", -160],
    ["Himpunan Lama", "Institut Lama", "Sidoarjo", "Andi", "", "offline", "DIHUBUNGI", "DITOLAK", "", true, false, "", -158],
  ]);
  prospects(NEXT, [
    ["HIMA Internal Satu", "ITS", "Surabaya", "", "", "offline", "MENGHUBUNGI", "", "", false, false, "", 0],
  ]);

  const P1 = prospectId[`${EV}/Himpunan Demo`], P2 = prospectId[`${EV}/HM Informatika Sample`];
  {
    const url = "https://example.com/demo/cp-himpunan-demo";
    const link_id = link(EV, "Reach & Offer", "", "CP Himpunan Demo", url, "Himpunan Demo", "prospect");
    s.prospect_links.push({ prospect_id: P1, url, label: "CP Himpunan Demo", in_super_link: true, link_id, order: 0 });
    s.prospect_links.push({ prospect_id: P2, url: "https://example.com/demo/balasan-hm-informatika", label: "Surat balasan", in_super_link: false, link_id: null, order: 0 });
  }

  // --- Himpunan: FGD plotting + Compare --------------------------------
  const fgd = (n: number, title: string, partner_name: string, order: number, rows: [string, string][]) => {
    const id = demoId(T_FGD, n);
    s.fgd_plans.push({ id, event_id: EV, title, partner_name, order });
    rows.forEach(([ours, theirs], i) => s.fgd_rows.push({ plan_id: id, ours, theirs, order: i }));
  };
  fgd(1, "Plotting FGD", "Himpunan Demo", 0, [
    ["Internal Affairs", "Kesekretariatan"],
    ["External Affairs", "Hubungan Luar"],
    ["Media & Branding", "Kominfo"],
    ["Entrepreneurship", "Kewirausahaan"],
    ["Academic & Research", "Keilmuan"],
    ["Human Resource Development", "PSDM"],
  ]);
  fgd(2, "Plotting FGD (cadangan)", "HM Informatika Sample", 1, [
    ["Internal Affairs", "Dalam Negeri"],
    ["External Affairs", "Luar Negeri"],
    ["Media & Branding", "Medinfo"],
    ["Human Resource Development", ""],
  ]);

  const subject = (n: number, prospect_id: string, org_name: string, order: number, rows: [string, string, string, string, string, string][]) => {
    const id = demoId(T_SUBJECT, n);
    s.compare_subjects.push({ id, event_id: EV, prospect_id, org_name, order });
    rows.forEach(([section, no, aspect, indicator, plus, minus], i) =>
      s.compare_entries.push({ event_id: EV, subject_id: id, prospect_id, org_name, section, no, aspect, indicator, plus, minus, order: i }));
  };
  const A = "A. ASPEK PELAKSANAAN KEGIATAN", B = "B. ASPEK HIMPUNAN PARTNER";
  subject(1, P1, "Himpunan Demo", 0, [
    [A, "1", "Pemetaan Partner FGD", "Kesesuaian pasangan departemen", "Semua departemen HMSI punya pasangan yang relevan.", "Satu departemen digabung karena jumlah orang tidak seimbang."],
    [A, "2", "Logistik & Tempat", "Kesiapan ruang FGD", "Enam ruang terpisah sudah disiapkan.", "Kapasitas tiap ruang belum dikonfirmasi."],
    [A, "3", "Akses & Transportasi", "Jarak tempuh", "Bisa ditempuh dengan bus dalam 2 jam.", "Perlu izin parkir bus di kampus mereka."],
    [B, "4", "Responsivitas", "Kecepatan membalas", "Membalas di hari yang sama.", ""],
    [B, "5", "Program Kerja", "Relevansi untuk benchmarking", "Punya program kaderisasi yang ingin kita pelajari.", ""],
  ]);
  subject(2, P2, "HM Informatika Sample", 1, [
    [A, "1", "Pemetaan Partner FGD", "Kesesuaian pasangan departemen", "Struktur departemen mirip dengan HMSI.", "Belum ada departemen setara HRD."],
    [A, "2", "Logistik & Tempat", "Kesiapan ruang FGD", "Bisa memakai aula besar.", "Hanya satu ruang, FGD jadi paralel di satu tempat."],
    [A, "3", "Akses & Transportasi", "Jarak tempuh", "Satu kota, cukup 30 menit.", ""],
    [B, "4", "Responsivitas", "Kecepatan membalas", "", "Balasan butuh 3 sampai 4 hari."],
    [B, "5", "Program Kerja", "Relevansi untuk benchmarking", "Kuat di program keilmuan.", "Program eksternal masih sedikit."],
  ]);

  // --- Kotak Masuk -----------------------------------------------------
  const broadcast = (n: number, title: string, body: string, audience: string, roles: string[], hoursAgo: number, readers: [string, number | null][]) => {
    const id = demoId(T_BROADCAST, n);
    s.broadcasts.push({
      id, title, body, audience, roles, created_by: "u-admin", created_by_name: "Admin",
      created_at: ago(hoursAgo), updated_at: null,
    });
    for (const [user_id, readAgo] of readers)
      s.broadcast_recipients.push({ broadcast_id: id, user_id, read_at: readAgo === null ? null : ago(readAgo), created_at: ago(hoursAgo) });
  };
  broadcast(1, "Selamat datang di Mode Demo", "Semua data di sini contoh. Silakan coba semua menu: ubah status tugas, geser rundown, isi anggaran. Admin bisa mengembalikan semuanya lewat Reset data demo di Pengaturan.", "all", [], 72,
    [["u-coord", 70], ["u-staff", 60], ["u-intern", null]]);
  broadcast(2, "Rapat koordinasi Jumat ini", "Rapat koordinasi mingguan pukul 19.00 lewat Zoom. Tiap koordinator divisi siapkan update progres singkat.", "role", ["coordinator", "staff"], 26,
    [["u-coord", 20], ["u-staff", null]]);
  broadcast(3, "Tenggat plotting FGD lewat", "Plotting pasangan FGD sudah lewat tenggat. Mohon diselesaikan hari ini dan kabari di kolom komentar tugasnya.", "role", ["intern"], 4,
    [["u-intern", null]]);

  // --- FAQ (global, no edition) ------------------------------------------
  for (const [question, answer] of FAQS) s.faqs.push({ question, answer });

  return s;
}
