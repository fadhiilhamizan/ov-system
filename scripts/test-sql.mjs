// ============================================================
// Runs supabase/setup.sql on a REAL Postgres (PGlite, Postgres compiled to
// WASM - no Docker, no server) and asserts the security model it produces.
//
//   npm run db:test
//
// Why this exists: the anon key is public and the session token lives in the
// user's browser, so RLS is the only real boundary - `can.*` in permissions.ts
// is advisory. A mistake in a policy is therefore a product-wide hole, and it
// is invisible to tsc, eslint and Vitest. It has bitten this project twice:
//   * 0002's profiles_update_own let ANY session (including the credential-less
//     anonymous "Tamu") set its own role to admin.
//   * 0020/0026 gated writes on owns_scope(event_id, division), columns that are
//     always null here - so every coordinator/staff/intern write silently failed
//     in production for weeks.
// Both are asserted below. `npm run db:lint` catches SQL that will not parse;
// this catches SQL that parses and does the wrong thing.
// ============================================================
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SETUP = join(__dirname, "../supabase/setup.sql");

const U = {
  admin: "11111111-1111-1111-1111-111111111111",
  coord: "22222222-2222-2222-2222-222222222222",
  staff: "33333333-3333-3333-3333-333333333333",
  intern: "44444444-4444-4444-4444-444444444444",
  viewer: "55555555-5555-5555-5555-555555555555",
  anon: "66666666-6666-6666-6666-666666666666",
  // Developer = an EMAIL on the allowlist, layered over an ordinary role. This
  // one is deliberately only 'staff' so the tests prove the layer grants the
  // audit trail by itself, not by smuggling in admin rights.
  dev: "77777777-7777-7777-7777-777777777777",
};

const db = await PGlite.create({ extensions: { pgcrypto } });

// Only what Supabase itself provides: the auth schema, auth.users, and the two
// JWT helpers (driven here by session GUCs so the test can play any identity).
// Everything else has to come from setup.sql alone.
await db.exec(`
create role anon;
create role authenticated;
create schema auth;
-- Kolom encrypted_password ada di sini karena trigger 0052 membandingkannya.
-- (Tanpa backtick: seluruh blok ini adalah template literal JavaScript, dan
-- sebuah backtick di dalam komentar SQL tetap menutupnya - kerabat dekat
-- masalah $$ di dalam komentar yang dicatat AGENTS.md.)
-- Tanpa kolomnya, uji "akun bersama tidak bisa ganti kata sandi" lulus karena
-- kolomnya tidak ada, bukan karena trigger-nya menolak: lulus untuk alasan yang
-- salah, yang lebih buruk daripada gagal.
create table auth.users (id uuid primary key, email text, encrypted_password text,
  raw_user_meta_data jsonb default '{}');
create or replace function auth.uid() returns uuid
language sql stable as $fn$ select nullif(current_setting('test.uid', true), '')::uuid $fn$;
create or replace function auth.jwt() returns jsonb
language sql stable as $fn$
  select jsonb_build_object(
    'is_anonymous', coalesce(nullif(current_setting('test.anon', true), ''), 'false')::boolean,
    'email', coalesce(nullif(current_setting('test.email', true), ''), null)) $fn$;
`);

let pass = 0;
let fail = 0;
const ok = (label, good) => {
  console.log(`  ${good ? "PASS" : "FAIL"}  ${label}`);
  good ? pass++ : fail++;
};

const sql = readFileSync(SETUP, "utf8");
try {
  await db.exec(sql);
  ok("setup.sql berjalan di database kosong", true);
} catch (e) {
  console.error(`  FAIL  setup.sql tidak bisa dijalankan:\n${e.message}`);
  process.exit(1);
}
try {
  await db.exec(sql);
  ok("setup.sql aman dijalankan ulang (idempotent)", true);
} catch (e) {
  console.error(`  FAIL  setup.sql tidak idempotent:\n${e.message}`);
  process.exit(1);
}

// Supabase grants these to anon/authenticated by default; setup.sql narrows
// profiles and widens tasks on top, so re-apply its two column rules after.
await db.exec(`
grant usage on schema public, auth to anon, authenticated;
grant select, insert, delete on all tables in schema public to anon, authenticated;
grant update on all tables in schema public to anon, authenticated;
revoke update on public.profiles from authenticated, anon;
grant update (name, avatar_color, avatar) on public.profiles to authenticated;
-- 0039 narrows error_log the same way, so re-apply it after the blanket grant.
revoke insert on public.error_log from authenticated, anon;
grant insert (kind, message, stack, path, user_agent) on public.error_log to authenticated;
-- 0050 narrows broadcast_recipients the same way: the policy lets a recipient
-- UPDATE their own row, the GRANT decides they may only touch read_at.
revoke update on public.broadcast_recipients from authenticated, anon;
grant update (read_at) on public.broadcast_recipients to authenticated;
grant execute on all functions in schema public to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;
`);

await db.exec(`
insert into auth.users (id, email) values
  ('${U.admin}','admin@ov.test'), ('${U.coord}','coord@ov.test'), ('${U.staff}','staff@ov.test'),
  ('${U.intern}','intern@ov.test'), ('${U.viewer}','viewer@ov.test'), ('${U.anon}','anon@ov.test'),
  ('${U.dev}','dev@ov.test');
insert into events (id, code, title) values ('ov-open','OV1','Terbuka'), ('ov-lock','OV2','Terkunci');
update profiles set role='admin'       where id='${U.admin}';
update profiles set role='coordinator' where id='${U.coord}';
update profiles set role='staff'       where id='${U.staff}';
update profiles set role='intern'      where id='${U.intern}';
insert into divisions (event_id, key, name, short, color) values
  ('ov-open','EVENT','Event','EVE','#111'), ('ov-open','CONSUMPTION','Konsumsi','CON','#222');
insert into tasks (id, event_id, division, title) values
  ('aaaaaaaa-0000-0000-0000-000000000001','ov-open','EVENT','Tugas Event'),
  ('aaaaaaaa-0000-0000-0000-000000000002','ov-open','CONSUMPTION','Tugas Konsumsi'),
  ('aaaaaaaa-0000-0000-0000-000000000003','ov-lock','EVENT','Tugas Arsip');
insert into budget_plans (id, name, event_id) values ('bbbbbbbb-0000-0000-0000-000000000001','RAB','ov-open');
insert into links (id, name, url, event_id) values ('cccccccc-0000-0000-0000-000000000001','Doc','https://x.test','ov-open');
insert into rundown (id, event_id, no, activity) values
  ('dddddddd-0000-0000-0000-000000000001','ov-open',1,'Registrasi'),
  ('dddddddd-0000-0000-0000-000000000002','ov-lock',1,'Arsip');
insert into task_links (id, task_id, url) values
  ('eeeeeeee-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','https://y.test'),
  ('eeeeeeee-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000003','https://arsip.test');
insert into prospects (id, event_id, org_name) values
  ('99999999-0000-0000-0000-000000000001','ov-open','HIMA Terbuka'),
  ('99999999-0000-0000-0000-000000000002','ov-lock','HIMA Arsip');
insert into members (event_id, name, nrp, type, year) values
  ('ov-open','Budi Santoso','5026221001','fungsionaris',2022);
insert into teams (event_id, division, coordinator) values ('ov-open','EVENT','Budi');
update events set locked = true where id = 'ov-lock';
`);

const profiles = await db.query(`select count(*)::int as n from profiles`);
ok("trigger handle_new_user membuat profil tiap akun baru", profiles.rows[0].n === 7);

async function as(uid, anon, statement) {
  // is_developer() reads the email out of the JWT, so the harness has to play
  // the whole identity, not just the uid. Looked up here rather than passed in
  // so every existing call site keeps working unchanged.
  const who = await db.query(`select email from auth.users where id = '${uid}'`);
  const email = who.rows[0]?.email ?? "";
  await db.exec(`set role authenticated;`);
  await db.exec(`set test.uid = '${uid}'; set test.anon = '${anon}'; set test.email = '${email}';`);
  try {
    const r = await db.query(statement);
    return { rows: r.rows.length, affected: r.affectedRows ?? 0 };
  } catch (e) {
    return { error: e.message.split("\n")[0] };
  } finally {
    await db.exec(`reset role;`);
  }
}

/**
 * expect:
 *   allow  - the write succeeded AND touched a row
 *   deny   - rejected, or silently filtered to zero rows by a USING clause
 *   rows   - the read returned data
 *   norows - the read returned nothing
 */
async function check(label, uid, anon, statement, expect) {
  const r = await as(uid, anon, statement);
  let good;
  let got;
  if (r.error) { got = `error: ${r.error}`; good = expect === "deny"; }
  else if (expect === "allow") { got = `${r.affected} baris`; good = r.affected > 0; }
  else if (expect === "deny") { got = `${r.affected} baris tersentuh`; good = r.affected === 0; }
  else if (expect === "rows") { got = `${r.rows} baris`; good = r.rows > 0; }
  else { got = `${r.rows} baris`; good = r.rows === 0; }
  console.log(`  ${good ? "PASS" : "FAIL"}  ${label}${good ? "" : `   -> ${got}`}`);
  good ? pass++ : fail++;
}

const T_EVENT = "'aaaaaaaa-0000-0000-0000-000000000001'";
const T_CONS = "'aaaaaaaa-0000-0000-0000-000000000002'";
const T_LOCK = "'aaaaaaaa-0000-0000-0000-000000000003'";
const PLAN = "'bbbbbbbb-0000-0000-0000-000000000001'";
const LINK = "'cccccccc-0000-0000-0000-000000000001'";
const RUN = "'dddddddd-0000-0000-0000-000000000001'";
const TL = "'eeeeeeee-0000-0000-0000-000000000001'";

console.log("\nTugas - hak tulis mengikuti PERAN saja, bukan divisi");
await check("staff mengubah tugas divisi lain", U.staff, false, `update tasks set status='ongoing' where id=${T_CONS}`, "allow");
await check("intern mengubah tugas divisi lain", U.intern, false, `update tasks set result='x' where id=${T_CONS}`, "allow");
await check("staff membuat tugas", U.staff, false, `insert into tasks (event_id,division,title) values ('ov-open','CONSUMPTION','Baru')`, "allow");
await check("staff mengubah kolom non-progres", U.staff, false, `update tasks set title='Judul' where id=${T_CONS}`, "allow");
await check("staff DITOLAK menghapus tugas", U.staff, false, `delete from tasks where id=${T_CONS}`, "deny");
await check("koordinator boleh menghapus tugas", U.coord, false, `delete from tasks where title='Baru'`, "allow");

const numbered = await as(U.admin, false, `insert into tasks (event_id,division,title) values ('ov-open','EVENT','Auto') returning no`);
ok("trigger assign_task_no memberi nomor otomatis", !numbered.error);

console.log("\nKunci arsip");
await check("staff DITOLAK mengubah tugas di arsip", U.staff, false, `update tasks set status='done' where id=${T_LOCK}`, "deny");
await check("koordinator DITOLAK di arsip", U.coord, false, `update tasks set status='done' where id=${T_LOCK}`, "deny");
await check("staff DITOLAK menambah tugas ke arsip", U.staff, false, `insert into tasks (event_id,division,title) values ('ov-lock','EVENT','Nyelip')`, "deny");
await check("staff DITOLAK memindah tugas KE arsip", U.staff, false, `update tasks set event_id='ov-lock' where id=${T_CONS}`, "deny");
await check("staff DITOLAK mengubah rundown arsip", U.staff, false, `update rundown set activity='X' where id='dddddddd-0000-0000-0000-000000000002'`, "deny");
await check("admin TETAP boleh mengubah arsip", U.admin, false, `update tasks set status='done' where id=${T_LOCK}`, "allow");

console.log("\nModul yang hanya boleh disentuh admin");
await check("koordinator DITOLAK menulis anggaran", U.coord, false, `insert into budget_items (plan_id,name) values (${PLAN},'X')`, "deny");
await check("staff DITOLAK menulis anggota", U.staff, false, `insert into members (event_id,name,type) values ('ov-open','X','intern')`, "deny");
await check("staff DITOLAK menulis divisi", U.staff, false, `insert into divisions (event_id,key,name,short,color) values ('ov-open','ZZ','Z','ZZ','#333')`, "deny");
await check("koordinator DITOLAK menulis Reach & Offer", U.coord, false, `insert into prospects (event_id,org_name) values ('ov-open','X')`, "deny");
await check("admin boleh menulis anggaran", U.admin, false, `insert into budget_items (plan_id,name) values (${PLAN},'X')`, "allow");
await check("admin boleh menulis anggota", U.admin, false, `insert into members (event_id,name,type) values ('ov-open','X','intern')`, "allow");

console.log("\nRundown / Hari-H / Super Link");
await check("staff mengubah rundown", U.staff, false, `update rundown set activity='Ubah' where id=${RUN}`, "allow");
await check("intern menambah job Hari-H", U.intern, false, `insert into job_harih (event_id,no,job) values ('ov-open','1','J')`, "allow");
await check("staff mengubah Super Link", U.staff, false, `update links set name='Ubah' where id=${LINK}`, "allow");
await check("staff DITOLAK menghapus Super Link", U.staff, false, `delete from links where id=${LINK}`, "deny");
await check("intern DITOLAK menghapus rundown", U.intern, false, `delete from rundown where id=${RUN}`, "deny");
await check("koordinator boleh menghapus rundown", U.coord, false, `delete from rundown where id=${RUN}`, "allow");
await check("staff mengubah tautan hasil tugas", U.staff, false, `update task_links set label='L' where id=${TL}`, "allow");
await check("Super Link menolak URL yang bukan http(s)", U.admin, false, `insert into links (event_id,name,url) values ('ov-open','X','bukan-url')`, "deny");

console.log("\nRoster = PII, hanya untuk akun berperan");
await check("staff BISA baca anggota (nama+NRP)", U.staff, false, `select * from members`, "rows");
await check("koordinator BISA baca tim", U.coord, false, `select * from teams`, "rows");
await check("Tamu terdaftar TIDAK bisa baca anggota", U.viewer, false, `select * from members`, "norows");
await check("Tamu terdaftar TIDAK bisa baca tim", U.viewer, false, `select * from teams`, "norows");
await check("Tamu anonim TIDAK bisa baca anggota (NRP)", U.anon, true, `select * from members`, "norows");
await check("Tamu anonim TIDAK bisa baca tim", U.anon, true, `select * from teams`, "norows");

console.log("\ntask_links ikut kunci arsip (celah 0025 yang ditambal)");
await check("staff mengubah tautan tugas di edisi terbuka", U.staff, false, `update task_links set label='ok' where id=${TL}`, "allow");
await check("staff DITOLAK mengubah tautan tugas di edisi ARSIP", U.staff, false, `update task_links set label='X' where id='eeeeeeee-0000-0000-0000-000000000002'`, "deny");
await check("koordinator DITOLAK menghapus tautan tugas di ARSIP", U.coord, false, `delete from task_links where id='eeeeeeee-0000-0000-0000-000000000002'`, "deny");
await check("admin TETAP bisa mengubah tautan tugas di ARSIP", U.admin, false, `update task_links set label='fix' where id='eeeeeeee-0000-0000-0000-000000000002'`, "allow");

console.log("\nAkun terdaftar yang belum punya peran");
await check("belum-berperan TIDAK bisa baca anggaran", U.viewer, false, `select * from budget_plans`, "norows");
await check("belum-berperan TIDAK bisa baca Super Link", U.viewer, false, `select * from links`, "norows");
await check("belum-berperan masih bisa baca tugas", U.viewer, false, `select * from tasks`, "rows");
await check("belum-berperan DITOLAK membuat tugas", U.viewer, false, `insert into tasks (event_id,division,title) values ('ov-open','EVENT','X')`, "deny");
await check("staff BISA baca Super Link", U.staff, false, `select * from links`, "rows");
await check("staff BISA baca anggaran", U.staff, false, `select * from budget_plans`, "rows");

console.log("\nTamu anonim (tanpa kredensial)");
await check("tamu anonim TIDAK bisa baca anggaran", U.anon, true, `select * from budget_plans`, "norows");
await check("tamu anonim masih bisa baca tugas", U.anon, true, `select * from tasks`, "rows");
await check("tamu anonim DITOLAK membuat tugas", U.anon, true, `insert into tasks (event_id,division,title) values ('ov-open','EVENT','X')`, "deny");
await check("tamu anonim DITOLAK menulis tautan hasil", U.anon, true, `insert into task_links (task_id,url) values (${T_EVENT},'https://z.test')`, "deny");

console.log("\nCelah angkat-diri-jadi-admin");
await check("staff DITOLAK mengangkat dirinya jadi admin", U.staff, false, `update profiles set role='admin' where id='${U.staff}'`, "deny");
await check("tamu anonim DITOLAK mengangkat dirinya", U.anon, true, `update profiles set role='admin' where id='${U.anon}'`, "deny");
await check("staff tetap boleh mengubah namanya sendiri", U.staff, false, `update profiles set name='Baru' where id='${U.staff}'`, "allow");

console.log("\nKebersihan skema");
const stale = await db.query(`select policyname from pg_policies where schemaname='public'
  and (coalesce(qual,'')||coalesce(with_check,'')) ~ '(owns_scope|auth_event\\()'`);
ok("tidak ada policy yang memakai scoping divisi/edisi lama", stale.rows.length === 0);

// 0054: fungsi identitas dibungkus (select ...) supaya dihitung sekali per
// query, bukan sekali per baris. Semua uji izin di atas sudah berjalan pada
// policy yang terbungkus, jadi bagian ini cukup memastikan bentuknya.
const BARE_CALL = String.raw`(?<!SELECT )(?<![A-Za-z0-9_.])(auth\.uid|auth\.jwt|is_anon|auth_role|has_role|is_developer)\(\)`;
// Pengecualian yang DISENGAJA: policy baca di tabel yang policy-nya membaca
// dirinya sendiri. Membungkusnya membuat Postgres menolak tulisan ke tabel itu
// dengan "infinite recursion detected in policy" (versi pertama 0054 gagal di
// sini: staff tidak bisa mengganti namanya, tidak ada yang bisa melapor error).
const SELF_READING_EXEMPT = ["error_log.error_log_read", "profiles.profiles_read"];
const bareCalls = async () => (await db.query(
  `select tablename || '.' || policyname as p from pg_policies where schemaname = 'public'
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ $1 order by 1`, [BARE_CALL]))
  .rows.map((r) => r.p).filter((p) => !SELF_READING_EXEMPT.includes(p));
{
  const left = await bareCalls();
  ok(`setiap policy menghitung fungsi identitas sekali per query${left.length ? ` - belum: ${left.join(", ")}` : ""}`, left.length === 0);
  // Rekursi juga muncul bila dua tabel saling membaca lewat policy-nya. Hari
  // ini semua rujukan searah (anak ke induk); pastikan tetap begitu.
  const refs = (await db.query(`
    select p.tablename as a, t.tablename as b from pg_policies p
      join pg_tables t on t.schemaname = 'public' and t.tablename <> p.tablename
       and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) ~* ('\\m(from|join)\\s+(public\\.)?' || t.tablename || '\\M')
     where p.schemaname = 'public'`)).rows;
  const edge = new Set(refs.map((r) => `${r.a}>${r.b}`));
  const cycles = refs.filter((r) => edge.has(`${r.b}>${r.a}`)).map((r) => `${r.a}<->${r.b}`);
  ok(`tidak ada dua tabel yang policy-nya saling membaca${cycles.length ? ` - ${cycles.join(", ")}` : ""}`, refs.length > 5 && cycles.length === 0);
  const wrapped = (await db.query(`select count(*)::int as n from pg_policies where schemaname = 'public'
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) like '%( SELECT auth.uid() AS uid)%'`)).rows[0].n;
  ok("bentuk terbungkusnya benar-benar ada (pemeriksaan di atas tidak kosong)", wrapped > 10);
  const fkIdx = (await db.query(`select count(*)::int as n from pg_indexes where schemaname = 'public' and indexname like '%\\_fk\\_idx'`)).rows[0].n;
  ok(`9 index foreign key 0054 terpasang (ada ${fkIdx})`, fkIdx === 9);
}

const cols = await db.query(`select table_name, column_name from information_schema.columns where table_schema='public'`);
const have = new Set(cols.rows.map((r) => `${r.table_name}.${r.column_name}`));
const REQUIRED = [
  "events.locked", "events.plan_start", "events.plan_end",
  "divisions.event_id", "divisions.exclude_from_rundown",
  "members.divisions", "members.event_id",
  "tasks.event_id", "tasks.status", "prospects.is_primary", "prospects.mode",
  "links.event_id", "task_links.link_id", "budget_items.category_color",
  "rundown.division_jobs", "rundown.operator", "teams.coordinator",
  "role_requests.requested_role", "backups.data", "profiles.role",
];
const missing = REQUIRED.filter((c) => !have.has(c));
ok(`semua kolom yang dipakai aplikasi ada${missing.length ? ` - hilang: ${missing.join(", ")}` : ""}`, missing.length === 0);
ok("kolom warisan tasks.source_id sudah dibuang", !have.has("tasks.source_id"));

const noRls = await db.query(`select tablename from pg_tables where schemaname='public' and not rowsecurity`);
ok(`RLS aktif di semua tabel${noRls.rows.length ? ` - kecuali: ${noRls.rows.map((r) => r.tablename).join(", ")}` : ""}`, noRls.rows.length === 0);

// ------------------------------------------------------------------
// Migrasi yang belum tentu sudah dijalankan user, diuji SATU STATEMENT PER
// EKSEKUSI - persis seperti SQL editor menjalankannya.
//
// Ada karena migrasi 0030 pernah gagal di tangan user dengan
//   ERROR: 42P01: relation "dedupe_report" does not exist
// Penyebabnya tabel sementara: ia hanya hidup di satu sesi, sementara SQL
// editor Supabase lewat connection pooler. `db:lint` sekarang menolak
// `create temporary table` secara statis; bagian ini menangkap sisanya -
// statement yang hanya jalan kalau dieksekusi sekaligus dalam satu batch.
// ------------------------------------------------------------------
console.log("\nMigrasi lanjutan - dijalankan per statement");

const PENDING = [
  "0029_performance_measurement.sql",
  "0030_dedupe_rows.sql",
  "0031_rundown_merge_cells.sql",
  "0032_import_superlink_from_sheet.sql",
  "0033_performance_measurement_data.sql",
  "0034_task_links_scope_and_roster_pii.sql",
  "0035_rundown_single_version.sql",
  "0036_prospect_link_notes.sql",
  "0037_task_refs.sql",
  "0051_edition_delete_cascade.sql",
  "0053_task_evaluation_and_ref_lifecycle.sql",
  "0054_rls_initplan_and_fk_indexes.sql",
];

// Jalur migrasi untuk 0054: produksi punya policy yang dibuat migrasi lama
// dengan gaya biasa. Satu policy seperti itu dipasang di sini lebih dulu, lalu
// harus ikut terbungkus setelah 0054 berjalan.
await db.exec(`create policy zz_bare_0054 on faqs for select using (auth.uid() is not null and not is_anon());`);

// The editions the imports target must exist first.
await db.exec(`insert into events (id, code, title) values
  ('ov1-2025','OV1 2025','Edisi 1 2025'), ('ov2-2025','OV2 2025','Edisi 2 2025'),
  ('ov1-2026','OV1 2026','Edisi 1 2026'), ('ov2-2026','OV2 2026','Edisi 2 2026')
  on conflict (id) do nothing;`);

/** Split on top-level semicolons, respecting strings, comments and $tag$ bodies. */
function splitStatements(sql) {
  const out = [];
  let buf = "";
  let i = 0;
  const at = (n) => sql.slice(i, i + n);
  while (i < sql.length) {
    if (at(2) === "--") { const e = sql.indexOf("\n", i); buf += sql.slice(i, e === -1 ? sql.length : e); i = e === -1 ? sql.length : e; continue; }
    if (at(2) === "/*") { const e = sql.indexOf("*/", i + 2); buf += sql.slice(i, e === -1 ? sql.length : e + 2); i = e === -1 ? sql.length : e + 2; continue; }
    if (sql[i] === "'") {
      buf += sql[i++];
      while (i < sql.length) { if (sql[i] === "'" && sql[i + 1] === "'") { buf += "''"; i += 2; continue; } if (sql[i] === "'") { buf += sql[i++]; break; } buf += sql[i++]; }
      continue;
    }
    const dollar = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
    if (dollar) {
      const tag = dollar[0];
      const close = sql.indexOf(tag, i + tag.length);
      const end = close === -1 ? sql.length : close + tag.length;
      buf += sql.slice(i, end);
      i = end;
      continue;
    }
    if (sql[i] === ";") { out.push(buf.trim()); buf = ""; i++; continue; }
    buf += sql[i++];
  }
  if (buf.trim()) out.push(buf.trim());
  // Strip the comment block that precedes a statement rather than discarding the
  // statement: nearly every statement here is introduced by a `--` header, and
  // dropping them silently made the harness "pass" migrations it never ran.
  return out
    .map((s) => s.replace(/^(?:\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/\s*))+/, "").trim())
    .filter((s) => /[A-Za-z]/.test(s));
}

for (const round of ["pertama", "kedua (idempotency)"]) {
  for (const file of PENDING) {
    const statements = splitStatements(readFileSync(join(__dirname, "../supabase/migrations/", file), "utf8"));
    let failedAt = null;
    for (const [n, stmt] of statements.entries()) {
      try {
        await db.exec(stmt);
      } catch (e) {
        failedAt = `statement #${n + 1}: ${e.message.split("\n")[0]} - ${stmt.slice(0, 70).replace(/\s+/g, " ")}`;
        break;
      }
    }
    ok(`${file} (jalan ${round}, ${statements.length} statement terpisah)`, failedAt === null);
    if (failedAt) console.log(`        ${failedAt}`);
  }
}
{
  const left = await bareCalls();
  ok(`0054 membungkus policy gaya lama di jalur migrasi${left.length ? ` - belum: ${left.join(", ")}` : ""}`, left.length === 0);
  const zz = (await db.query(`select qual from pg_policies where policyname = 'zz_bare_0054'`)).rows[0]?.qual ?? "";
  ok("policy uji terbungkus dua-duanya, sekali saja (diulang tidak membungkus lagi)",
    (zz.match(/SELECT auth\.uid\(\)/g) ?? []).length === 1 && (zz.match(/SELECT is_anon\(\)/g) ?? []).length === 1);
  await db.exec(`drop policy zz_bare_0054 on faqs;`);
}

// ------------------------------------------------------------------
// Alur rebuild data (supabase/README.md → "Rebuild data").
//
// Ada karena `seed.sql` memuat 529 INSERT tanpa `on conflict`: menjalankannya
// dua kali menggandakan hampir semua tabel, dan itulah sumber baris kembar yang
// terus muncul. Bagian ini membuktikan tiga hal sekaligus - seed dua kali
// MEMANG menggandakan, reset-data.sql menyembuhkannya, dan akun tidak ikut
// terhapus.
// ------------------------------------------------------------------
console.log("\nAlur rebuild data");

const fresh = await PGlite.create({ extensions: { pgcrypto } });
await fresh.exec(`
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create or replace function auth.uid() returns uuid language sql stable as $fn$ select nullif(current_setting('test.uid', true), '')::uuid $fn$;
create or replace function auth.jwt() returns jsonb language sql stable as $fn$
  select jsonb_build_object('is_anonymous', coalesce(nullif(current_setting('test.anon', true), ''), 'false')::boolean) $fn$;
`);

const sb = (p) => readFileSync(join(__dirname, "../supabase/", p), "utf8");
const rows = async (t) => Number((await fresh.query(`select count(*) c from ${t}`)).rows[0].c);
const shape = async () => ({
  events: await rows("events"), members: await rows("members"), tasks: await rows("tasks"),
  links: await rows("links"), prospects: await rows("prospects"), rundown: await rows("rundown"),
  teams: await rows("teams"), faqs: await rows("faqs"), job_harih: await rows("job_harih"),
});

try {
  await fresh.exec(sb("setup.sql"));
  const hasMerges = (await fresh.query(
    `select 1 from information_schema.columns
      where table_schema='public' and table_name='rundown' and column_name='merges'`,
  )).rows.length === 1;
  ok("setup.sql menyediakan rundown.merges (kolom yang bikin merge gagal)", hasMerges);

  await fresh.exec(sb("seed.sql"));
  const once = await shape();
  ok("seed.sql mengisi data", once.events > 0 && once.tasks > 0);

  await fresh.exec(sb("seed.sql"));
  const twice = await shape();
  ok(`seed dua kali MENGGANDAKAN (tasks ${once.tasks} -> ${twice.tasks}) - inilah sumber duplikat`,
    twice.tasks === once.tasks * 2);

  // An account must outlive the reset; that is why profiles is excluded.
  await fresh.exec(`insert into auth.users (id, email) values ('99999999-9999-9999-9999-999999999999','x@y.z')`);
  await fresh.query(`update profiles set role='admin' where id='99999999-9999-9999-9999-999999999999'`);

  await fresh.exec(sb("reset-data.sql"));
  const emptied = await shape();
  ok("reset-data.sql mengosongkan seluruh data aplikasi",
    Object.values(emptied).every((v) => v === 0), JSON.stringify(emptied));
  const keptAdmin = (await fresh.query(
    `select role from profiles where id='99999999-9999-9999-9999-999999999999'`,
  )).rows[0];
  ok("akun & peran selamat dari reset", keptAdmin?.role === "admin");

  await fresh.exec(sb("seed.sql"));
  const rebuilt = await shape();
  ok("seed ulang menghasilkan jumlah baris yang sama seperti seed pertama",
    JSON.stringify(rebuilt) === JSON.stringify(once), `${JSON.stringify(rebuilt)} vs ${JSON.stringify(once)}`);

  const before = await shape();
  await fresh.exec(sb("migrations/0030_dedupe_rows.sql"));
  ok("0030 tidak menemukan kembar apa pun pada data hasil rebuild",
    JSON.stringify(await shape()) === JSON.stringify(before));

  // ---- isolasi antar-edisi ----
  // `getProspects`/`getMembers` menganggap event_id null milik SEMUA edisi, jadi
  // satu baris tanpa edisi merembes ke mana-mana. Ini yang bikin tiap Ormawa
  // Visit menampilkan 61 prospek padahal miliknya 12-19.
  const nulls = async (t) => Number((await fresh.query(`select count(*) c from ${t} where event_id is null`)).rows[0].c);
  ok("tidak ada prospek tanpa edisi (merembes ke semua Ormawa Visit)", (await nulls("prospects")) === 0);
  ok("tidak ada anggota tanpa edisi", (await nulls("members")) === 0);

  const perEvent = async (t) =>
    (await fresh.query(`select event_id, count(*)::int c from ${t} group by 1 order by 1`)).rows;
  const pros = await perEvent("prospects");
  console.log(`        prospek/edisi: ${pros.map((r) => `${r.event_id}=${r.c}`).join(", ")}`);
  ok("prospek terbagi ke 4 edisi, tidak seragam", pros.length === 4 && new Set(pros.map((r) => r.c)).size > 1);

  await fresh.exec(sb("migrations/0019_real_roster.sql"));
  const mem = await perEvent("members");
  console.log(`        anggota/edisi: ${mem.map((r) => `${r.event_id}=${r.c}`).join(", ")}`);
  ok("0019 mengisi roster asli per edisi", mem.length === 4 && mem.every((r) => r.c > 0));
  ok("masih tidak ada anggota tanpa edisi setelah 0019", (await nulls("members")) === 0);
} catch (e) {
  ok("alur rebuild berjalan tanpa error", false, e.message.split("\n")[0]);
}

// ------------------------------------------------------------------
// 0034 memperbaiki celah JALUR MIGRASI (bukan setup.sql).
//
// Database produksi menjalankan migrasi satu per satu. Migrasi 0025 membuat
// policy `task_links_write` (FOR ALL, tanpa scope edisi); 0028 menambah versi
// ter-scope tapi LUPA men-drop yang lama. Policy permissive di-OR, jadi yang
// longgar tetap mengizinkan tulis di Ormawa Visit yang diarsipkan. Bagian ini
// membangun keadaan cacat itu persis, membuktikan celahnya ADA, lalu bahwa 0034
// menutupnya.
// ------------------------------------------------------------------
console.log("\n0034 - menutup celah task_links jalur migrasi");

const leak = await PGlite.create({ extensions: { pgcrypto } });
await leak.exec(`
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $fn$ select nullif(current_setting('test.uid', true), '')::uuid $fn$;
create or replace function auth.jwt() returns jsonb language sql stable as $fn$
  select jsonb_build_object('is_anonymous', coalesce(nullif(current_setting('test.anon', true), ''), 'false')::boolean) $fn$;
create type app_role as enum ('admin','coordinator','staff','intern','viewer');
`);
try {
  // Minimal slice of the schema + the helper functions 0028 introduced.
  await leak.exec(`
create table profiles (id uuid primary key, role app_role not null default 'viewer');
create table events (id text primary key, locked boolean not null default false);
create table tasks (id uuid primary key default gen_random_uuid(), event_id text references events(id));
create table task_links (id uuid primary key default gen_random_uuid(), task_id uuid references tasks(id), label text);
-- 0034 bagian B menyentuh members & teams juga (read PII), jadi harus ada.
create table members (id uuid primary key default gen_random_uuid(), name text);
create table teams (id uuid primary key default gen_random_uuid(), coordinator text);
alter table members enable row level security;
alter table teams enable row level security;
create or replace function auth_role() returns app_role language sql stable security definer set search_path=public as $fn$ select role from profiles where id=auth.uid() $fn$;
create or replace function is_anon() returns boolean language sql stable as $fn$ select coalesce((auth.jwt()->>'is_anonymous')::boolean,false) $fn$;
create or replace function has_role() returns boolean language sql stable security definer set search_path=public as $fn$
  select coalesce(auth_role()::text in ('admin','coordinator','staff','intern'),false) and not is_anon() $fn$;
create or replace function writable_event(row_event text) returns boolean language sql stable security definer set search_path=public as $fn$
  select auth_role()='admin' or not coalesce((select e.locked from events e where e.id=row_event),false) $fn$;
alter table task_links enable row level security;

-- Keadaan hasil 0025 + 0028: policy lama TIDAK di-drop.
create policy "task_links_write" on task_links for all to authenticated
  using (auth_role()::text in ('admin','coordinator','staff','intern'))
  with check (auth_role()::text in ('admin','coordinator','staff','intern'));
create policy "task_links_update" on task_links for update to authenticated
  using (has_role() and writable_event((select t.event_id from tasks t where t.id=task_links.task_id)))
  with check (has_role() and writable_event((select t.event_id from tasks t where t.id=task_links.task_id)));

grant usage on schema public, auth to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to anon, authenticated;
grant execute on all functions in schema public, auth to anon, authenticated;

insert into events (id, locked) values ('open', false), ('arsip', true);
insert into profiles (id, role) values ('22222222-2222-2222-2222-222222222222','coordinator');
insert into tasks (id, event_id) values ('aaaaaaaa-0000-0000-0000-0000000000aa','arsip');
insert into task_links (id, task_id, label) values ('bbbbbbbb-0000-0000-0000-0000000000bb','aaaaaaaa-0000-0000-0000-0000000000aa','awal');
`);

  const coordWrites = async () => {
    await leak.exec(`set role authenticated; set test.uid='22222222-2222-2222-2222-222222222222'; set test.anon='false';`);
    let affected = 0;
    try {
      const r = await leak.query(`update task_links set label='ubah' where id='bbbbbbbb-0000-0000-0000-0000000000bb'`);
      affected = r.affectedRows ?? 0;
    } catch { /* denied */ }
    await leak.exec(`reset role;`);
    return affected;
  };

  ok("SEBELUM 0034: celah nyata - koordinator bisa tulis tautan di ARSIP", (await coordWrites()) === 1);
  await leak.exec(readFileSync(join(__dirname, "../supabase/migrations/0034_task_links_scope_and_roster_pii.sql"), "utf8"));
  ok("SESUDAH 0034: koordinator DITOLAK menulis tautan di ARSIP", (await coordWrites()) === 0);
  const stale = (await leak.query(
    `select 1 from pg_policies where tablename='task_links' and policyname='task_links_write'`,
  )).rows.length;
  ok("policy task_links_write yang basi sudah dibuang", stale === 0);
} catch (e) {
  ok("uji celah 0034 berjalan", false, e.message.split("\n")[0]);
}

// ------------------------------------------------------------------
// demo-seed.sql menyembuhkan project demo yang skema-nya basi.
//
// Project demo berhenti di migrasi 0018 + 0027 dan tidak pernah dapat kolom
// rundown.merges (0031) - itulah kenapa fitur gabung sel gagal di Mode Demo.
// demo-seed.sql punya "Part 0" yang menambah kolom itu (idempotent), jadi
// menjalankan ulang demo-seed memperbaikinya. Ini membangun rundown TANPA
// merges (seperti demo basi), menjalankan catch-up, lalu membuktikan tulis
// merges berhasil.
// ------------------------------------------------------------------
console.log("\nMode Demo - catch-up kolom merges");
const demo = await PGlite.create({ extensions: { pgcrypto } });
try {
  // A stale demo schema: the tables exist, the newer columns do not. `links`
  // is here because prospects.link_id references it (0036).
  await demo.exec(`
create table events (id text primary key);
create table rundown (id uuid primary key default gen_random_uuid(), event_id text, activity text);
create table links (id uuid primary key default gen_random_uuid(), name text, url text);
create table prospects (id uuid primary key default gen_random_uuid(), event_id text, org_name text);
-- compare_subjects/compare_entries exist so the catch-up's guarded ALTERs
-- (which the extractor picks up as bare statements) have a table to target.
create table compare_subjects (id uuid primary key default gen_random_uuid(), event_id text, org_name text);
create table compare_entries (id uuid primary key default gen_random_uuid(), event_id text, org_name text);
-- budget_plans ada sejak 0001, jadi project demo selalu punya. Ada di sini
-- supaya catch-up kolom is_primary (0048) punya tabel untuk disasar.
create table budget_plans (id uuid primary key default gen_random_uuid(), event_id text, name text);
-- profiles ada sejak 0001 juga. Ada di sini supaya catch-up kolom is_shared
-- dan avatar (0052) punya tabel untuk disasar; tanpanya seluruh blok ini
-- gagal, bukan cuma satu asersinya.
create table profiles (id uuid primary key default gen_random_uuid(), name text);
-- tasks ada sejak 0001 dan task_refs dibuat oleh catch-up 0037 sendiri; di sini
-- supaya catch-up kolom evaluation & link_lost_at (0053) punya tabel sasaran.
create table tasks (id uuid primary key default gen_random_uuid(), event_id text, title text);
create table task_refs (id uuid primary key default gen_random_uuid(), task_id uuid, url text);
insert into events (id) values ('demo-ov');
insert into rundown (event_id, activity) values ('demo-ov','Registrasi');
insert into prospects (event_id, org_name) values ('demo-ov','HIMA X');
`);
  const tryWrite = async (sql) => {
    try { await demo.query(sql); return null; }
    catch (e) { return e.message.split("\n")[0]; }
  };
  const MERGES = `update rundown set merges='{"mc":2}'::jsonb where event_id='demo-ov'`;
  const PLINK = `update prospects set link='https://x.test', notes='n' where event_id='demo-ov'`;

  const beforeErr = await tryWrite(MERGES);
  ok("SEBELUM catch-up: tulis merges GAGAL (kolom tidak ada)", beforeErr !== null && /merges/.test(beforeErr));
  const beforeLink = await tryWrite(PLINK);
  ok("SEBELUM catch-up: tulis link prospek GAGAL (kolom tidak ada)", beforeLink !== null && /link/.test(beforeLink));

  // Jalankan hanya statement Part 0 dari demo-seed (add column if not exists).
  const demoSeed = readFileSync(join(__dirname, "../supabase/demo/demo-seed.sql"), "utf8");
  for (const m of demoSeed.matchAll(/alter table \w+ add column if not exists [^\n;]+;/g)) {
    await demo.exec(m[0]);
  }
  const afterErr = await tryWrite(MERGES);
  ok("SESUDAH catch-up: tulis merges BERHASIL (fitur gabung sel jalan)", afterErr === null);
  const afterLink = await tryWrite(PLINK);
  ok("SESUDAH catch-up: tulis link prospek BERHASIL (Reach & Offer jalan)", afterLink === null);
} catch (e) {
  ok("uji catch-up demo berjalan", false, e.message.split("\n")[0]);
}

// ------------------------------------------------------------------
// demo-seed.sql dijalankan UTUH, dua kali, di skema lengkap.
//
// Isinya dibangkitkan dari src/lib/demo-seed-data.ts (data yang sama dengan
// tombol "Reset data demo") dan tanggalnya berupa ekspresi SQL relatif ke hari
// dijalankan. Bagian ini membuktikan file-nya benar-benar jalan, mengisi semua
// menu, dan bahwa menjalankannya ulang tidak menggandakan baris.
// ------------------------------------------------------------------
console.log("\ndemo-seed.sql utuh");
{
  const full = await PGlite.create({ extensions: { pgcrypto } });
  try {
    await full.exec(`
create role anon; create role authenticated; create schema auth;
create table auth.users (id uuid primary key, email text, encrypted_password text, raw_user_meta_data jsonb default '{}');
create or replace function auth.uid() returns uuid language sql stable as $fn$ select null::uuid $fn$;
create or replace function auth.jwt() returns jsonb language sql stable as $fn$ select '{}'::jsonb $fn$;
`);
    await full.exec(readFileSync(SETUP, "utf8"));
    const seedSql = readFileSync(join(__dirname, "../supabase/demo/demo-seed.sql"), "utf8");
    const counts = async () => (await full.query(`
      select (select count(*) from events)::int ev, (select count(*) from tasks)::int tk,
             (select count(*) from task_comments)::int cm, (select count(*) from fgd_rows)::int fg,
             (select count(*) from compare_entries)::int ce, (select count(*) from broadcast_recipients)::int br,
             (select count(*) from faqs)::int fq, (select count(*) from budget_items)::int bi`)).rows[0];
    await full.exec(seedSql);
    const first = await counts();
    ok("demo-seed.sql berjalan utuh di skema lengkap", true);
    ok("demo-seed mengisi semua menu (edisi, tugas, komentar, FGD, Compare, Kotak Masuk, FAQ, RAB)",
      first.ev === 3 && first.tk > 20 && first.cm > 0 && first.fg > 0 && first.ce > 0 && first.br > 0 && first.fq > 0 && first.bi > 0);
    const hariH = (await full.query(
      `select (event_date - (now() at time zone 'Asia/Jakarta')::date)::int d from events where id = 'demo-ov'`)).rows[0].d;
    ok("Hari-H edisi demo jatuh 14 hari dari hari dijalankan", hariH === 14);
    const overdue = (await full.query(
      `select title from tasks where status not in ('done','overtime') and end_date < (now() at time zone 'Asia/Jakarta')::date`)).rows;
    ok("hanya satu tugas sengaja lewat tenggat", overdue.length === 1 && overdue[0].title === "Plotting pasangan FGD");
    await full.exec(seedSql);
    ok("menjalankan demo-seed dua kali tidak menggandakan baris", JSON.stringify(await counts()) === JSON.stringify(first));
  } catch (e) {
    ok("demo-seed.sql berjalan utuh di skema lengkap", false, e.message.split("\n")[0]);
  }
}

// ------------------------------------------------------------------
// 0035 mengkonsolidasi rundown ke satu versi (buang 'variant B').
//
// Data lama punya baris A DAN B untuk edisi yang sama; halaman rundown yang
// tidak menyaring variant menampilkannya dua kali. Bagian ini membangun tiga
// kasus - edisi dengan A+B, edisi hanya-B, edisi hanya-A - dan membuktikan
// hasilnya: semua jadi variant A, jumlah A dipertahankan, B hilang, dan edisi
// yang tadinya hanya-B tidak jadi kosong.
// ------------------------------------------------------------------
console.log("\n0035 - rundown satu versi");
const rd = await PGlite.create({ extensions: { pgcrypto } });
try {
  await rd.exec(`
create table rundown (id uuid primary key default gen_random_uuid(), event_id text, variant text, no int, activity text);
insert into rundown (event_id, variant, no, activity) values
  ('ov-ab','A',1,'A1'), ('ov-ab','A',2,'A2'), ('ov-ab','B',1,'B1'), ('ov-ab','B',2,'B2'),
  ('ov-bonly','B',1,'Bonly1'), ('ov-bonly','B',2,'Bonly2'),
  ('ov-aonly','A',1,'Aonly1');
`);
  await rd.exec(readFileSync(join(__dirname, "../supabase/migrations/0035_rundown_single_version.sql"), "utf8"));
  const grp = (await rd.query(`select event_id, variant, count(*)::int c from rundown group by 1,2 order by 1,2`)).rows;
  const at = (e, v) => grp.find((r) => r.event_id === e && r.variant === v)?.c ?? 0;
  ok("edisi A+B: B dibuang, A dipertahankan (2)", at("ov-ab", "A") === 2 && at("ov-ab", "B") === 0);
  ok("edisi hanya-B: dipromosikan jadi A, tidak kosong (2)", at("ov-bonly", "A") === 2 && at("ov-bonly", "B") === 0);
  ok("edisi hanya-A: tak berubah (1)", at("ov-aonly", "A") === 1);
  ok("tidak ada lagi baris variant B di mana pun", grp.every((r) => r.variant === "A"));
  // idempotent
  await rd.exec(readFileSync(join(__dirname, "../supabase/migrations/0035_rundown_single_version.sql"), "utf8"));
  const total = Number((await rd.query(`select count(*) c from rundown`)).rows[0].c);
  ok("dijalankan dua kali tidak mengubah jumlah (5)", total === 5);
} catch (e) {
  ok("uji 0035 berjalan", false, e.message.split("\n")[0]);
}

// ------------------------------------------------------------------
// default-accounts.sql membuat tiga akun login siap pakai (koordinator/staff/
// intern). Ia menyisipkan baris auth.users + auth.identities lalu memastikan
// profiles.role benar (trigger handle_new_user membuatnya 'viewer' dulu).
//
// Kita tidak bisa menguji GoTrue di sini, tapi kita BISA membuktikan logikanya:
// akun terbentuk, perannya benar, password ter-hash (bisa diverifikasi crypt),
// dan menjalankan ulang tidak menggandakan apa pun.
// ------------------------------------------------------------------
console.log("\ndefault-accounts - akun default koordinator/staff/intern");
const da = await PGlite.create({ extensions: { pgcrypto } });
try {
  // Skema auth yang lebih lengkap dari yang disediakan Supabase: kolom yang
  // dipakai skrip, plus auth.identities. Helper uid/jwt tidak dibutuhkan di sini.
  await da.exec(`
create role anon;
create role authenticated;
create schema auth;
create table auth.users (
  instance_id uuid, id uuid primary key, aud text, role text, email text unique,
  encrypted_password text, email_confirmed_at timestamptz,
  created_at timestamptz, updated_at timestamptz,
  raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}',
  -- GoTrue's token columns. Nullable with NO default, exactly as Supabase
  -- ships them - that is the whole point: a hand-written INSERT that skips
  -- them leaves NULL, GoTrue scans NULL into a Go string, and login dies with
  -- an empty-bodied 500 that the app renders as "{}".
  confirmation_token varchar(255),
  recovery_token varchar(255),
  email_change varchar(255),
  email_change_token_new varchar(255),
  email_change_token_current varchar(255),
  phone_change varchar(255),
  phone_change_token varchar(255),
  reauthentication_token varchar(255));
create table auth.identities (
  id uuid primary key, user_id uuid references auth.users(id), provider_id text,
  identity_data jsonb, provider text, last_sign_in_at timestamptz,
  created_at timestamptz, updated_at timestamptz,
  unique (provider, provider_id));
create or replace function auth.uid() returns uuid
language sql stable as $fn$ select nullif(current_setting('test.uid', true), '')::uuid $fn$;
create or replace function auth.jwt() returns jsonb
language sql stable as $fn$ select '{}'::jsonb $fn$;
`);
  await da.exec(readFileSync(SETUP, "utf8"));
  await da.exec(readFileSync(join(__dirname, "../supabase/default-accounts.sql"), "utf8"));

  const roleOf = async (email) =>
    (await da.query(`select role from public.profiles where email = $1`, [email])).rows[0]?.role;
  ok("koordinator dibuat dengan peran coordinator", (await roleOf("coordinator@ormawavisit.id")) === "coordinator");
  ok("staff dibuat dengan peran staff", (await roleOf("staff@ormawavisit.id")) === "staff");
  ok("intern dibuat dengan peran intern", (await roleOf("intern@ormawavisit.id")) === "intern");

  const nUsers = Number((await da.query(`select count(*) c from auth.users`)).rows[0].c);
  const nIdent = Number((await da.query(`select count(*) c from auth.identities`)).rows[0].c);
  ok("tepat 3 auth.users + 3 identity email", nUsers === 3 && nIdent === 3);

  const pwOk = (await da.query(
    `select encrypted_password = crypt('OrmawaVisit123', encrypted_password) m
       from auth.users where email = 'staff@ormawavisit.id'`)).rows[0].m;
  ok("password ter-hash bcrypt & cocok dengan default", pwOk === true);

  // ----------------------------------------------------------------
  // Kolom token GoTrue TIDAK BOLEH NULL.
  //
  // Ini bug yang benar-benar terjadi: versi pertama skrip ini tidak mengisi
  // kolom token, GoTrue membacanya sebagai string Go, dan login gagal dengan
  // HTTP 500 tanpa isi - aplikasi menampilkannya sebagai "{}". Postgres sendiri
  // tidak keberatan, jadi hanya assertion inilah yang bisa menangkapnya.
  // ----------------------------------------------------------------
  const TOKEN_COLS = [
    "confirmation_token", "recovery_token", "email_change", "email_change_token_new",
    "email_change_token_current", "phone_change", "phone_change_token", "reauthentication_token",
  ];
  const nullTokens = Number((await da.query(
    `select count(*) c from auth.users where ${TOKEN_COLS.map((c) => `${c} is null`).join(" or ")}`,
  )).rows[0].c);
  ok("tidak ada kolom token yang NULL (penyebab error '{}' saat login)", nullTokens === 0);

  // Baris rusak peninggalan skrip versi lama harus ikut diperbaiki, bukan cuma
  // baris yang dibuat oleh skrip baru.
  await da.exec(`
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
        'lama@ormawavisit.id', crypt('x', gen_salt('bf')), now(), now(), now());
`);
  const brokenBefore = Number((await da.query(
    `select count(*) c from auth.users where confirmation_token is null`)).rows[0].c);
  await da.exec(readFileSync(join(__dirname, "../supabase/default-accounts.sql"), "utf8"));
  const brokenAfter = Number((await da.query(
    `select count(*) c from auth.users where ${TOKEN_COLS.map((c) => `${c} is null`).join(" or ")}`,
  )).rows[0].c);
  ok("akun lama yang rusak ikut diperbaiki, bukan hanya akun baru", brokenBefore === 1 && brokenAfter === 0);

  // Idempotensi: jalankan lagi - jumlah tidak berubah, peran tetap benar.
  const nUsers2 = Number((await da.query(`select count(*) c from auth.users`)).rows[0].c);
  ok("dijalankan dua kali tidak menggandakan akun (tetap 3 + 1 akun lama)", nUsers2 === 4);
  ok("peran tetap benar setelah dijalankan ulang", (await roleOf("intern@ormawavisit.id")) === "intern");

  const ident = Number((await da.query(`select count(*) c from auth.identities`)).rows[0].c);
  ok("identity tidak digandakan saat dijalankan ulang (tetap 3)", ident === 3);
} catch (e) {
  ok("uji default-accounts berjalan", false, e.message.split("\n")[0]);
}

// ------------------------------------------------------------------
// task_refs (0037): tautan RUJUKAN sebuah tugas.
//
// Bedanya dengan task_links harus dijaga: task_links adalah HASIL tugas yang
// diterbitkan ke Super Link, satu baris Super Link milik satu tugas (ada unique
// index). task_refs menunjuk KE Super Link, dan satu baris Super Link memang
// boleh dirujuk banyak tugas. Kalau unique index ikut tersalin ke sini,
// merujuk dokumen yang sama dari dua tugas akan gagal.
// ------------------------------------------------------------------
console.log("\ntask_refs - rujukan tugas");
{
  const REF_A = "'ffffffff-0000-0000-0000-00000000000a'";
  const REF_B = "'ffffffff-0000-0000-0000-00000000000b'";

  await check("koordinator boleh menambah rujukan di edisi terbuka", U.coord, false,
    `insert into task_refs (id, task_id, url, link_id) values (${REF_A}, ${T_EVENT}, 'https://ref.test', ${LINK})`, "allow");

  // The whole point of dropping the unique index: the SAME Super Link row,
  // referenced by a DIFFERENT task.
  await check("satu entri Super Link boleh dirujuk tugas LAIN juga", U.coord, false,
    `insert into task_refs (id, task_id, url, link_id) values (${REF_B}, ${T_CONS}, 'https://ref.test', ${LINK})`, "allow");

  await check("staff boleh menambah rujukan (akses terbatas, bukan hanya-lihat)", U.staff, false,
    `insert into task_refs (task_id, url) values (${T_EVENT}, 'https://manual.test')`, "allow");

  await check("koordinator DITOLAK menambah rujukan di ARSIP", U.coord, false,
    `insert into task_refs (task_id, url) values (${T_LOCK}, 'https://arsip.test')`, "deny");

  await check("koordinator DITOLAK mengubah rujukan milik tugas di ARSIP", U.coord, false,
    `update task_refs set url = 'https://x.test' where task_id = ${T_LOCK}`, "deny");

  await check("Tamu anonim tidak bisa menambah rujukan", U.anon, true,
    `insert into task_refs (task_id, url) values (${T_EVENT}, 'https://tamu.test')`, "deny");

  await check("Tamu tetap boleh MEMBACA rujukan", U.viewer, false,
    `select * from task_refs`, "rows");

  const uniq = (await db.query(
    `select 1 from pg_indexes where tablename = 'task_refs' and indexdef ilike '%unique%' and indexdef ilike '%link_id%'`,
  )).rows.length;
  ok("TIDAK ada unique index pada task_refs.link_id (beda dari task_links)", uniq === 0);

  // Deleting the Super Link entry must not delete the reference: the entry's
  // LAST address survives (copied in by the 0053 trigger, since the reference
  // reads the live URL and its own copy may be stale) and the row is flagged
  // so the task can say its source is gone.
  const lastUrl = (await db.query(`select url from links where id = ${LINK}`)).rows[0].url;
  await db.exec(`delete from links where id = ${LINK};`);
  const survived = Number((await db.query(
    `select count(*) c from task_refs where id in (${REF_A}, ${REF_B}) and link_id is null
       and url = '${lastUrl}' and link_lost_at is not null`)).rows[0].c);
  ok("menghapus entri Super Link menyisakan rujukan (link_id null, alamat terakhir, ditandai)", survived === 2);
}

// ------------------------------------------------------------------
// 0038: banyak tautan per prospek. Policy-nya menumpang pada prospek induknya
// (tabel ini tidak punya event_id sendiri), jadi yang diuji adalah dua hal
// yang tidak bisa dilihat dari kode aplikasi: kunci arsip tetap menular lewat
// prospects.event_id, dan satu baris Super Link tetap hanya boleh dimiliki
// satu tautan prospek.
// ------------------------------------------------------------------
console.log("\nprospect_links - banyak tautan per prospek");
{
  const P_OPEN = "'99999999-0000-0000-0000-000000000001'";
  const P_LOCK = "'99999999-0000-0000-0000-000000000002'";
  const SL = "'cccccccc-0000-0000-0000-000000000009'";
  await db.exec(
    `insert into links (id, name, url, event_id) values (${SL},'Handbook','https://hb.test','ov-open');`,
  );

  await check("koordinator boleh menambah tautan prospek di edisi terbuka", U.coord, false,
    `insert into prospect_links (prospect_id, url) values (${P_OPEN}, 'https://a.test')`, "allow");

  await check("boleh lebih dari satu tautan pada prospek yang sama", U.coord, false,
    `insert into prospect_links (prospect_id, url) values (${P_OPEN}, 'https://b.test')`, "allow");

  await check("staff boleh menambah tautan prospek (akses terbatas)", U.staff, false,
    `insert into prospect_links (prospect_id, url) values (${P_OPEN}, 'https://c.test')`, "allow");

  await check("koordinator DITOLAK menambah tautan pada prospek di ARSIP", U.coord, false,
    `insert into prospect_links (prospect_id, url) values (${P_LOCK}, 'https://arsip.test')`, "deny");

  await check("Tamu anonim tidak bisa menambah tautan prospek", U.anon, true,
    `insert into prospect_links (prospect_id, url) values (${P_OPEN}, 'https://tamu.test')`, "deny");

  await check("Tamu tetap boleh MEMBACA tautan prospek", U.viewer, false,
    `select * from prospect_links`, "rows");

  // One Super Link row, one owner: the same guard task_links has, and the
  // reason re-saving a published link updates it instead of duplicating it.
  await db.exec(
    `insert into prospect_links (prospect_id, url, in_super_link, link_id)
       values (${P_OPEN}, 'https://hb.test', true, ${SL});`,
  );
  let doubled = null;
  try {
    await db.exec(
      `insert into prospect_links (prospect_id, url, in_super_link, link_id)
         values (${P_OPEN}, 'https://hb.test', true, ${SL});`,
    );
  } catch (e) { doubled = e.message.split("\n")[0]; }
  ok("satu entri Super Link hanya boleh dimiliki SATU tautan prospek", doubled !== null);

  // Deleting the Super Link entry must not delete the prospect's link: the URL
  // survives as plain text, same as a task reference.
  await db.exec(`delete from links where id = ${SL};`);
  const kept = Number((await db.query(
    `select count(*) c from prospect_links where url = 'https://hb.test' and link_id is null`)).rows[0].c);
  ok("menghapus entri Super Link menyisakan tautan prospek (link_id jadi null)", kept === 1);

  // The cascade is what keeps orphans out when a prospect goes.
  await db.exec(`delete from prospects where id = ${P_OPEN};`);
  const orphans = Number((await db.query(
    `select count(*) c from prospect_links where prospect_id = ${P_OPEN}`)).rows[0].c);
  ok("menghapus prospek ikut menghapus tautannya (cascade)", orphans === 0);

  // The demo project never runs the migrations, so its catch-up block in
  // demo-seed.sql is the only thing that creates this table there.
  const demoSeedSql = readFileSync(join(__dirname, "../supabase/demo/demo-seed.sql"), "utf8");
  ok(
    "demo-seed Part 0 membuat tabel prospect_links (project demo tidak pernah jalankan 0038)",
    /create table if not exists prospect_links/.test(demoSeedSql),
  );
}

// ------------------------------------------------------------------
// 0039: perkakas developer.
//
// Ini bagian yang paling perlu diuji dari sisi penyerang, karena tiga hal di
// sini tidak bisa dibuktikan dari kode aplikasi sama sekali:
//   * jejak audit dibuat oleh TRIGGER, jadi ia tetap merekam penulisan yang
//     lewat PostgREST langsung tanpa menyentuh aplikasi;
//   * jejak itu tidak boleh bisa ditulis atau dihapus oleh yang diaudit;
//   * "Developer" adalah EMAIL, bukan peran, jadi harus terbukti bahwa Admin
//     sekalipun tidak bisa membacanya, dan Staff yang terdaftar bisa.
// ------------------------------------------------------------------
console.log("\nperkakas developer (0039)");
{
  // Staff, bukan admin: membuktikan bahwa lapisan email yang memberi akses.
  await db.exec(`
    update profiles set role = 'staff' where id = '${U.dev}';
    insert into developers (email, note) values ('dev@ov.test', 'uji') on conflict do nothing;
  `);

  const T = "'aaaaaaaa-0000-0000-0000-000000000002'";

  // --- siapa boleh membaca ---
  await check("developer boleh membaca jejak audit", U.dev, false,
    `select * from activity_log limit 1`, "rows");
  await check("ADMIN pun tidak boleh membaca jejak audit", U.admin, false,
    `select * from activity_log`, "norows");
  await check("staff biasa tidak boleh membaca jejak audit", U.staff, false,
    `select * from activity_log`, "norows");
  await check("tamu anonim tidak boleh membaca jejak audit", U.anon, true,
    `select * from activity_log`, "norows");
  await check("admin tidak boleh membaca daftar kehadiran", U.admin, false,
    `select * from presence`, "norows");
  await check("admin tidak boleh membaca catatan error", U.admin, false,
    `select * from error_log`, "norows");

  // --- daftar developer itu sendiri ---
  await check("orang lain tidak melihat daftar developer", U.admin, false,
    `select * from developers`, "norows");
  await check("developer melihat dirinya di daftar", U.dev, false,
    `select * from developers`, "rows");
  await check("tidak ada yang bisa mengangkat dirinya jadi developer", U.admin, false,
    `insert into developers (email) values ('admin@ov.test')`, "deny");
  await check("developer pun tidak bisa menambah developer lewat aplikasi", U.dev, false,
    `insert into developers (email) values ('lain@ov.test')`, "deny");

  // --- trigger benar-benar merekam ---
  await as(U.coord, false, `update tasks set title = 'Judul Baru' where id = ${T}`);
  const upd = (await db.query(
    `select changed, label, actor_email, action from activity_log
      where table_name = 'tasks' and row_id = ${T} and action = 'update'
      order by id desc limit 1`)).rows[0];
  ok("UPDATE terekam dengan email pelakunya", upd?.actor_email === "coord@ov.test");
  ok("UPDATE menyimpan diff kolom (dari -> jadi), bukan seluruh baris",
    upd?.changed?.title?.dari === "Judul" && upd?.changed?.title?.jadi === "Judul Baru");
  // updated_at berubah pada SETIAP penyimpanan. Kalau ia ikut masuk diff, dua
  // hal rusak sekaligus: tiap baris jejak penuh derau, dan penyimpanan tanpa
  // perubahan tetap tercatat. Trigger membuangnya sebelum membandingkan.
  ok("kolom pembukuan (updated_at) tidak ikut ke dalam diff",
    upd?.changed?.updated_at === undefined);

  const before = Number((await db.query(`select count(*) c from activity_log`)).rows[0].c);
  await as(U.coord, false, `update tasks set title = 'Judul Baru' where id = ${T}`);
  const after = Number((await db.query(`select count(*) c from activity_log`)).rows[0].c);
  ok("menyimpan tanpa mengubah apa pun TIDAK menambah catatan", after === before);

  await as(U.coord, false,
    `insert into tasks (id, event_id, division, title) values
       ('aaaaaaaa-0000-0000-0000-0000000000ff','ov-open','EVENT','Tugas Audit')`);
  const ins = (await db.query(
    `select snapshot, changed, label from activity_log
      where table_name = 'tasks' and action = 'insert' order by id desc limit 1`)).rows[0];
  ok("INSERT menyimpan baris utuh + labelnya",
    ins?.changed === null && ins?.snapshot?.title === "Tugas Audit" && ins?.label === "Tugas Audit");

  await as(U.coord, false, `delete from tasks where id = 'aaaaaaaa-0000-0000-0000-0000000000ff'`);
  const del = (await db.query(
    `select snapshot, label from activity_log
      where table_name = 'tasks' and action = 'delete' order by id desc limit 1`)).rows[0];
  ok("DELETE menyimpan baris yang hilang, jadi isinya masih bisa dilihat",
    del?.snapshot?.title === "Tugas Audit");

  // --- jejaknya tidak bisa dirusak ---
  await check("tidak ada yang bisa menyisipkan jejak palsu", U.dev, false,
    `insert into activity_log (table_name, action) values ('tasks','insert')`, "deny");
  await check("developer sekalipun tidak bisa menghapus satu baris jejak", U.dev, false,
    `delete from activity_log where id = (select min(id) from activity_log)`, "deny");
  await check("yang diaudit tidak bisa menghapus jejaknya sendiri", U.coord, false,
    `delete from activity_log`, "deny");
  await check("pemangkasan ditolak untuk non-developer", U.admin, false,
    `select prune_activity_log(90)`, "deny");

  // --- kehadiran ---
  await check("akun menulis denyutnya sendiri", U.staff, false,
    `insert into presence (user_id, email, path) values ('${U.staff}','staff@ov.test','/tasks')`, "allow");
  await check("tidak bisa menulis denyut atas nama orang lain", U.staff, false,
    `insert into presence (user_id, email, path) values ('${U.admin}','admin@ov.test','/budget')`, "deny");
  await check("developer melihat siapa yang online", U.dev, false,
    `select * from presence`, "rows");
  // 0040 melonggarkan ini SATU baris: kamu boleh melihat denyutmu sendiri,
  // karena tanpa itu upsert-nya ditolak dan tidak ada yang pernah tercatat.
  // Yang penting tetap dijaga: kamu tidak melihat baris orang lain.
  await check("staff tidak melihat denyut orang lain", U.staff, false,
    `select * from presence where user_id <> '${U.staff}'`, "norows");

  // --- catatan error ---
  await check("akun biasa boleh melaporkan error", U.intern, false,
    `insert into error_log (kind, message, path) values ('client','Boom','/tasks')`, "allow");
  const rep = (await db.query(
    `select user_id, user_email from error_log order by id desc limit 1`)).rows[0];
  ok("identitas pelapor diambil dari token, bukan dari payload",
    rep?.user_id === U.intern && rep?.user_email === "intern@ov.test");
  const forged = await as(U.intern, false,
    `insert into error_log (kind, message, user_email) values ('client','Palsu','admin@ov.test')`);
  ok("tidak bisa melaporkan error atas nama orang lain (grant per kolom)", !!forged.error);
  await check("pelapor tidak bisa membaca laporannya sendiri", U.intern, false,
    `select * from error_log`, "norows");
  await check("developer membaca semua laporan error", U.dev, false,
    `select * from error_log`, "rows");
  await check("developer menandai error selesai", U.dev, false,
    `update error_log set resolved = true where message = 'Boom'`, "allow");
  await check("admin tidak bisa menandai error selesai", U.admin, false,
    `update error_log set resolved = false where message = 'Boom'`, "deny");

  // --- ringkasan per akun ---
  const stats = await as(U.dev, false, `select * from activity_by_actor()`);
  ok("ringkasan per akun terbaca oleh developer", stats.rows > 0);
  const blocked = await as(U.staff, false, `select * from activity_by_actor()`);
  ok("ringkasan per akun kosong untuk non-developer", blocked.rows === 0);
  await check("jumlah baris per tabel ditolak untuk non-developer", U.staff, false,
    `select * from table_counts()`, "deny");
  await check("jumlah baris per tabel terbaca oleh developer", U.dev, false,
    `select * from table_counts()`, "rows");

  // --- klep untuk pemuatan massal ---
  const beforeBulk = Number((await db.query(`select count(*) c from activity_log`)).rows[0].c);
  await db.exec(`
    begin;
    set local app.audit = 'off';
    insert into tasks (event_id, division, title) values ('ov-open','EVENT','Seed 1');
    insert into tasks (event_id, division, title) values ('ov-open','EVENT','Seed 2');
    commit;
  `);
  const afterBulk = Number((await db.query(`select count(*) c from activity_log`)).rows[0].c);
  ok("app.audit = off membuat seed massal tidak membanjiri jejak", afterBulk === beforeBulk);
}

// ------------------------------------------------------------------
// 0040: perbaikan kehadiran, penghitung akses, dan menu Himpunan.
//
// Bagian kehadiran adalah regresi yang benar-benar terjadi: daftar online cuma
// pernah berisi developer. Penyebabnya tidak kelihatan dari kode aplikasi sama
// sekali, dan hanya muncul kalau yang diuji adalah bentuk perintah yang
// sesungguhnya dikirim PostgREST, bukan sekadar "boleh insert atau tidak".
// ------------------------------------------------------------------
console.log("\n0040 - kehadiran, penghitung akses, Himpunan");
{
  await db.exec(`delete from presence;`);

  // Ini persis yang dihasilkan .upsert() di repo: bukan INSERT biasa.
  const beat = (uid, email, path) =>
    `insert into presence (user_id, email, name, role, path, last_seen)
       values ('${uid}','${email}','X','staff','${path}', now())
     on conflict (user_id) do update set path = excluded.path, last_seen = excluded.last_seen`;

  // REGRESI: sebelum 0040 keduanya gagal dengan "new row violates row-level
  // security policy", karena on-conflict butuh policy SELECT pada baris sasaran
  // dan policy baca lama berbunyi is_developer().
  await check("denyut PERTAMA akun biasa diterima", U.staff, false,
    beat(U.staff, "staff@ov.test", "/tasks"), "allow");
  await check("denyut BERIKUTNYA akun biasa diterima (on conflict do update)", U.staff, false,
    beat(U.staff, "staff@ov.test", "/budget"), "allow");
  await check("intern juga tercatat, bukan cuma developer", U.intern, false,
    beat(U.intern, "intern@ov.test", "/rundown"), "allow");

  const seen = Number((await db.query(`select count(*) c from presence`)).rows[0].c);
  ok("daftar kehadiran berisi lebih dari satu akun", seen >= 2);

  await check("akun biasa melihat barisnya SENDIRI", U.staff, false,
    `select * from presence where user_id = '${U.staff}'`, "rows");
  await check("akun biasa TIDAK melihat baris orang lain", U.staff, false,
    `select * from presence where user_id <> '${U.staff}'`, "norows");
  await check("developer melihat semuanya", U.dev, false, `select * from presence`, "rows");
  await check("tetap tidak bisa menulis denyut atas nama orang lain", U.staff, false,
    beat(U.admin, "admin@ov.test", "/curang"), "deny");

  // --- penghitung Tamu & Mode Demo ---
  await db.exec(`set role anon; select record_access('guest'); reset role;`);
  await db.exec(`set role anon; select record_access('guest'); reset role;`);
  await db.exec(`set role anon; select record_access('demo'); reset role;`);
  await db.exec(`set role anon; select record_access('bukan-jenis'); reset role;`);
  const counts = (await db.query(
    `select kind, hits from access_counter order by kind`)).rows;
  ok("masuk sebagai Tamu terhitung (2x hari ini)",
    counts.find((c) => c.kind === "guest")?.hits === "2" || counts.find((c) => c.kind === "guest")?.hits === 2);
  ok("masuk Mode Demo terhitung terpisah",
    counts.find((c) => c.kind === "demo")?.hits === "1" || counts.find((c) => c.kind === "demo")?.hits === 1);
  ok("jenis yang tidak dikenal diabaikan, bukan disimpan", counts.length === 2);
  await check("penghitung hanya terbaca developer", U.admin, false,
    `select * from access_counter`, "norows");
  await check("developer membaca penghitung", U.dev, false,
    `select * from access_counter`, "rows");
  await check("penghitung tidak bisa ditulis langsung", U.admin, false,
    `insert into access_counter (day, kind, hits) values (current_date, 'guest', 999)`, "deny");

  // --- Himpunan: full untuk admin/koordinator/staff, sisanya lihat ---
  const PLAN = "'aaaabbbb-0000-0000-0000-000000000001'";
  await check("staff boleh membuat tabel FGD", U.staff, false,
    `insert into fgd_plans (id, event_id, partner_name) values (${PLAN}, 'ov-open', 'HIMA Mitra')`, "allow");
  await check("staff boleh menambah baris FGD", U.staff, false,
    `insert into fgd_rows (plan_id, ours, theirs) values (${PLAN}, 'External Affairs', 'Hubungan Luar')`, "allow");
  await check("koordinator boleh mengubah baris FGD", U.coord, false,
    `update fgd_rows set theirs = 'Eksternal' where plan_id = ${PLAN}`, "allow");
  await check("INTERN hanya lihat: tidak boleh menambah baris FGD", U.intern, false,
    `insert into fgd_rows (plan_id, ours, theirs) values (${PLAN}, 'X', 'Y')`, "deny");
  await check("intern tetap boleh MEMBACA FGD", U.intern, false,
    `select * from fgd_rows`, "rows");
  await check("tamu anonim tidak boleh menulis FGD", U.anon, true,
    `insert into fgd_plans (event_id) values ('ov-open')`, "deny");
  await check("staff DITOLAK membuat tabel FGD di edisi ARSIP", U.staff, false,
    `insert into fgd_plans (event_id) values ('ov-lock')`, "deny");
  await check("staff boleh menghapus tabel FGD (akses penuh)", U.staff, false,
    `delete from fgd_plans where id = ${PLAN}`, "allow");
  const cascaded = Number((await db.query(
    `select count(*) c from fgd_rows where plan_id = ${PLAN}`)).rows[0].c);
  ok("menghapus tabel FGD ikut menghapus barisnya (cascade)", cascaded === 0);

  await check("staff boleh menulis penilaian Compare", U.staff, false,
    `insert into compare_entries (event_id, org_name, aspect) values ('ov-open','HIMA A','Keaktifan')`, "allow");
  await check("intern hanya lihat pada Compare", U.intern, false,
    `insert into compare_entries (event_id, org_name) values ('ov-open','HIMA B')`, "deny");
  await check("Compare ikut terkunci di edisi arsip", U.staff, false,
    `insert into compare_entries (event_id, org_name) values ('ov-lock','HIMA C')`, "deny");

  // Menu baru wajib ikut terekam jejaknya, sama seperti menu lain.
  const audited = Number((await db.query(
    `select count(*) c from activity_log where table_name in ('fgd_plans','fgd_rows','compare_entries')`)).rows[0].c);
  ok("perubahan di menu Himpunan ikut masuk jejak audit", audited > 0);
}

// ------------------------------------------------------------------
// 0041: subjek perbandingan eksplisit + no-duplikat.
// ------------------------------------------------------------------
console.log("0041 - compare_subjects");
{
  const S1 = "'ccccdddd-0000-0000-0000-000000000001'";
  await check("staff membuat subjek perbandingan", U.staff, false,
    `insert into compare_subjects (id, event_id, org_name) values (${S1}, 'ov-open', 'HIMA Bagus')`, "allow");
  await check("nama himpunan yang sama DITOLAK (per edisi)", U.staff, false,
    `insert into compare_subjects (event_id, org_name) values ('ov-open', 'hima bagus')`, "deny");
  await check("intern hanya lihat: tidak boleh membuat subjek", U.intern, false,
    `insert into compare_subjects (event_id, org_name) values ('ov-open', 'HIMA X')`, "deny");
  await check("penilaian menempel pada subjek", U.staff, false,
    `insert into compare_entries (event_id, subject_id, org_name, aspect) values ('ov-open', ${S1}, 'HIMA Bagus', 'Jarak')`, "allow");
  await db.exec(`set role authenticated; set test.uid='${U.staff}'; set test.email='staff@ov.test'; delete from compare_subjects where id = ${S1}; reset role;`);
  const left = Number((await db.query(`select count(*) c from compare_entries where subject_id = ${S1}`)).rows[0].c);
  ok("menghapus subjek ikut menghapus penilaiannya (cascade)", left === 0);
  await check("subjek ikut terkunci di edisi arsip", U.staff, false,
    `insert into compare_subjects (event_id, org_name) values ('ov-lock', 'HIMA Arsip')`, "deny");
}

// ------------------------------------------------------------------
// 0043: restore_snapshot() - satu transaksi.
//
// HARUS PALING AKHIR: berhasil atau gagal, blok ini menghapus seluruh data uji,
// jadi tidak ada tes lain yang boleh berjalan setelahnya.
//
// Yang dibuktikan bukan "restore bisa jalan" - itu mudah. Yang dibuktikan
// adalah restore yang GAGAL DI TENGAH tidak meninggalkan apa pun: dulu 16
// DELETE dan 16 INSERT dikirim satu per satu dari aplikasi, jadi kegagalan di
// perintah ke-sembilan berarti setengah tabel sudah kosong dan tidak ada jalan
// kembali.
// ------------------------------------------------------------------
// ------------------------------------------------------------------
// 0044: reorder_rows() + sequence untuk kolom "order".
//
// Ditaruh SEBELUM blok restore, karena restore menghapus seluruh data uji.
// ------------------------------------------------------------------
console.log("0044 - reorder_rows + sequence urutan");
{
  const callAs = async (uid, anon, kind, ids) => {
    await db.exec(`set role authenticated;`);
    await db.exec(`set test.uid = '${uid}'; set test.anon = '${anon}'; set test.email = 'x@ov.test';`);
    try {
      const r = await db.query(`select reorder_rows($1, $2::uuid[]) as n`, [kind, ids]);
      return { n: Number(r.rows[0].n) };
    } catch (e) {
      return { error: e.message.split("\n")[0] };
    } finally {
      await db.exec(`reset role;`);
    }
  };

  // Three FAQs, deliberately inserted without an "order" so the sequence
  // assigns it - that is the create path the app now uses.
  await db.exec(`
    set role authenticated; set test.uid='${U.admin}'; set test.anon='false'; set test.email='admin@ov.test';
    insert into faqs (id, question, answer) values
      ('f0000000-0000-0000-0000-000000000001','A','a'),
      ('f0000000-0000-0000-0000-000000000002','B','b'),
      ('f0000000-0000-0000-0000-000000000003','C','c');
    reset role;`);

  /** Full ids, in stored order. */
  const faqOrder = async () =>
    (await db.query(`select id from faqs order by "order"`)).rows.map((r) => r.id);

  const seeded = (await db.query(`select count(distinct "order") c, count(*) t from faqs`)).rows[0];
  ok("sequence memberi nomor urut yang BERBEDA tanpa max()+1",
    Number(seeded.c) === Number(seeded.t));

  const before = await faqOrder();
  const reversed = [...before].reverse();

  const r = await callAs(U.admin, false, "faqs", reversed);
  ok("admin boleh mengurutkan ulang", !r.error && r.n === 3);
  if (r.error) console.log(`      -> ${r.error}`);
  const after = await faqOrder();
  ok("urutannya benar-benar terbalik", after.join(",") === reversed.join(","));

  const denied = await callAs(U.intern, false, "faqs", reversed);
  ok("intern DITOLAK mengurutkan FAQ (faqs admin-only)", !denied.error && denied.n === 0);

  const bogus = await callAs(U.admin, false, "tabel_karangan", reversed);
  ok("jenis daftar yang tidak dikenal ditolak", !!bogus.error);

  const empty = await callAs(U.admin, false, "faqs", []);
  ok("daftar kosong tidak melakukan apa-apa", !empty.error && empty.n === 0);

  await db.exec(`set role authenticated; set test.uid='${U.admin}'; set test.email='admin@ov.test'; delete from faqs; reset role;`);
}

// ------------------------------------------------------------------
// 0045: create_fgd_plan() - satu tabel plotting FGD + baris awalnya dalam SATU
// transaksi. Yang dibuktikan di sini adalah bagian yang tidak bisa dilihat dari
// aplikasi: kalau insert barisnya gagal, plan-nya TIDAK ikut tertinggal.
// ------------------------------------------------------------------
console.log("0045 - create_fgd_plan (transaksional)");
{
  const DEPTS = ["PSDM", "RISTEK", "MEDFO", "KWU"];

  const callAs = async (uid, anon, eventId, rows = DEPTS) => {
    await db.exec(`set role authenticated;`);
    await db.exec(`set test.uid = '${uid}'; set test.anon = '${anon}'; set test.email = 'x@ov.test';`);
    try {
      const r = await db.query(
        `select create_fgd_plan($1, $2, $3, $4::text[]) as id`,
        [eventId, "Sesi pagi", "HIMA Mitra", rows],
      );
      return { id: r.rows[0].id };
    } catch (e) {
      return { error: e.message.split("\n")[0] };
    } finally {
      await db.exec(`reset role;`);
    }
  };
  const plans = async () => Number((await db.query(`select count(*) c from fgd_plans`)).rows[0].c);
  const rowsOf = async (id) =>
    (await db.query(`select ours from fgd_rows where plan_id = $1 order by "order"`, [id]))
      .rows.map((r) => r.ours);

  await db.exec(`insert into events (id, code, title, locked) values
    ('fgd-open','FGD1','FGD terbuka', false),
    ('fgd-lock','FGD2','FGD terkunci', true)
    on conflict (id) do nothing;`);

  const first = await callAs(U.admin, false, "fgd-open");
  ok("admin boleh membuat tabel FGD", !first.error && !!first.id);
  if (first.error) console.log(`      -> ${first.error}`);
  ok("...beserta baris departemennya, urut", (await rowsOf(first.id)).join(",") === DEPTS.join(","));

  const second = await callAs(U.staff, false, "fgd-open");
  ok("staff juga boleh (menu Himpunan = full untuk admin/koordinator/staff)", !second.error);
  const orders = (await db.query(
    `select "order" from fgd_plans where event_id='fgd-open' order by "order"`)).rows.map((r) => Number(r.order));
  ok("tabel kedua mendarat di AKHIR daftar", orders.join(",") === "0,1");

  const denied = await callAs(U.intern, false, "fgd-open");
  ok("intern DITOLAK membuat tabel FGD", !!denied.error);
  const deniedAnon = await callAs(U.anon, true, "fgd-open");
  ok("sesi anonim DITOLAK", !!deniedAnon.error);

  const locked = await callAs(U.staff, false, "fgd-lock");
  ok("edisi terkunci menolak staff (kunci arsip tetap berlaku di dalam RPC)", !!locked.error);
  const lockedAdmin = await callAs(U.admin, false, "fgd-lock");
  ok("...tapi admin tetap boleh, seperti di tempat lain", !lockedAdmin.error);

  // Kegagalan di tengah. Constraint sementara membuat insert BARIS meledak
  // setelah plan-nya masuk - persis bentuk kegagalan yang dulu meninggalkan
  // kartu FGD kosong ketika ini masih dua perintah terpisah.
  const before = await plans();
  await db.exec(`alter table fgd_rows add constraint fgd_rows_boom check (ours <> 'MELEDAK');`);
  const halfway = await callAs(U.admin, false, "fgd-open", ["PSDM", "MELEDAK"]);
  await db.exec(`alter table fgd_rows drop constraint fgd_rows_boom;`);
  ok("baris yang ditolak membuat seluruh pemanggilan gagal", !!halfway.error);
  ok("...dan TIDAK meninggalkan tabel FGD kosong (rollback)", (await plans()) === before);

  await db.exec(`delete from fgd_plans where event_id in ('fgd-open','fgd-lock');
    delete from events where id in ('fgd-open','fgd-lock');`);
}

console.log("0047 - pindah kategori RAB + urutkan baris FGD");
{
  const asRole = async (uid, anon, sql, params = []) => {
    await db.exec(`set role authenticated;`);
    await db.exec(`set test.uid = '${uid}'; set test.anon = '${anon}'; set test.email = 'x@ov.test';`);
    try {
      return { rows: (await db.query(sql, params)).rows };
    } catch (e) {
      return { error: e.message.split("\n")[0] };
    } finally {
      await db.exec(`reset role;`);
    }
  };

  await db.exec(`insert into events (id, code, title, locked) values
    ('mv-open','MV1','Pindah terbuka', false),
    ('mv-lock','MV2','Pindah terkunci', true)
    on conflict (id) do nothing;
    insert into budget_plans (id, event_id, name) values
      ('cccccccc-1111-1111-1111-111111111111','mv-open','RAB Uji'),
      ('cccccccc-2222-2222-2222-222222222222','mv-lock','RAB Terkunci')
    on conflict (id) do nothing;`);

  // Dua kategori, tiga item. KONSUMSI sudah punya warna; item yang pindah ke
  // sana harus mengambil warna itu, bukan membawa warnanya sendiri.
  const seedItems = async () => {
    await db.exec(`delete from budget_items where plan_id = 'cccccccc-1111-1111-1111-111111111111';
      insert into budget_items (id, plan_id, category, name, qty, unit, unit_price, total, category_color, "order") values
        ('aaaaaaaa-0000-0000-0000-000000000001','cccccccc-1111-1111-1111-111111111111','KONSUMSI','Nasi kotak',10,'kotak',15000,150000,'#f97316',0),
        ('aaaaaaaa-0000-0000-0000-000000000002','cccccccc-1111-1111-1111-111111111111','KONSUMSI','Air mineral',2,'dus',30000,60000,'#f97316',1),
        ('aaaaaaaa-0000-0000-0000-000000000003','cccccccc-1111-1111-1111-111111111111','LAIN-LAIN','Cetak banner',1,'lembar',80000,80000,'#64748b',2);`);
  };
  const layout = async () =>
    (await db.query(
      `select category, name, category_color from budget_items
        where plan_id = 'cccccccc-1111-1111-1111-111111111111' order by "order"`)).rows;

  await seedItems();
  // Pindahkan "Cetak banner" ke KONSUMSI dan taruh di posisi kedua.
  const moved = await asRole(U.admin, false,
    `select move_budget_item($1::uuid, $2, $3::uuid[]) as n`,
    ["aaaaaaaa-0000-0000-0000-000000000003", "KONSUMSI", [
      "aaaaaaaa-0000-0000-0000-000000000001",
      "aaaaaaaa-0000-0000-0000-000000000003",
      "aaaaaaaa-0000-0000-0000-000000000002",
    ]]);
  ok("admin boleh memindahkan item RAB antar kategori", !moved.error);
  if (moved.error) console.log(`      -> ${moved.error}`);
  const after = await layout();
  ok("kategorinya benar-benar berubah",
    after.map((r) => r.name).join(",") === "Nasi kotak,Cetak banner,Air mineral"
    && after.every((r) => r.category === "KONSUMSI"));
  ok("...dan warnanya ikut kategori tujuan, bukan kategori asal",
    after.every((r) => r.category_color === "#f97316"));

  // Item yang tidak ada: gagal utuh, bukan diam-diam tidak melakukan apa-apa.
  const ghost = await asRole(U.admin, false,
    `select move_budget_item($1::uuid, $2, $3::uuid[]) as n`,
    ["aaaaaaaa-0000-0000-0000-00000000dead", "KONSUMSI", []]);
  ok("item yang tidak ada ditolak, bukan no-op senyap", !!ghost.error);

  // Anggaran = admin saja (MODULE_ACCESS_LEVEL), dan policy-nya yang menegakkan.
  await seedItems();
  const byCoord = await asRole(U.coord, false,
    `select move_budget_item($1::uuid, $2, $3::uuid[]) as n`,
    ["aaaaaaaa-0000-0000-0000-000000000003", "KONSUMSI", []]);
  const stillLain = (await layout()).find((r) => r.name === "Cetak banner").category === "LAIN-LAIN";
  ok("koordinator tidak bisa memindahkan item (Anggaran admin saja)", byCoord.error || stillLain);

  // Kunci arsip: RLS di dalam RPC, sama seperti create_fgd_plan.
  await db.exec(`insert into budget_items (id, plan_id, category, name, "order") values
    ('bbbbbbbb-0000-0000-0000-000000000001','cccccccc-2222-2222-2222-222222222222','KONSUMSI','Terkunci',0)
    on conflict (id) do nothing;`);
  const lockedMove = await asRole(U.coord, false,
    `select move_budget_item($1::uuid, $2, $3::uuid[]) as n`,
    ["bbbbbbbb-0000-0000-0000-000000000001", "LAIN-LAIN", []]);
  const lockedCat = (await db.query(
    `select category from budget_items where id = 'bbbbbbbb-0000-0000-0000-000000000001'`)).rows[0].category;
  ok("edisi terkunci menolak pemindahan", lockedMove.error || lockedCat === "KONSUMSI");

  // reorder_rows kenal fgd_rows sekarang.
  const plan = await asRole(U.admin, false,
    `select create_fgd_plan('mv-open', '', 'Mitra', $1::text[]) as id`, [["A", "B", "C"]]);
  ok("tabel FGD uji terbuat", !plan.error);
  const ids = (await db.query(
    `select id from fgd_rows where plan_id = $1 order by "order"`, [plan.rows[0].id])).rows.map((r) => r.id);
  const flipped = await asRole(U.staff, false,
    `select reorder_rows('fgd_rows', $1::uuid[]) as n`, [[ids[2], ids[1], ids[0]]]);
  ok("staff boleh mengurutkan ulang baris FGD", !flipped.error);
  if (flipped.error) console.log(`      -> ${flipped.error}`);
  const seq = (await db.query(
    `select ours from fgd_rows where plan_id = $1 order by "order"`, [plan.rows[0].id])).rows.map((r) => r.ours);
  ok("urutan baris FGD benar-benar terbalik", seq.join(",") === "C,B,A");
  const internDrag = await asRole(U.intern, false,
    `select reorder_rows('fgd_rows', $1::uuid[]) as n`, [[ids[0], ids[1], ids[2]]]);
  const stillFlipped = (await db.query(
    `select ours from fgd_rows where plan_id = $1 order by "order"`, [plan.rows[0].id]))
    .rows.map((r) => r.ours).join(",") === "C,B,A";
  ok("intern DITOLAK mengurutkan baris FGD", internDrag.error || stillFlipped);

  await db.exec(`delete from fgd_plans where event_id = 'mv-open';
    delete from budget_items where plan_id in ('cccccccc-1111-1111-1111-111111111111','cccccccc-2222-2222-2222-222222222222');
    delete from budget_plans where id in ('cccccccc-1111-1111-1111-111111111111','cccccccc-2222-2222-2222-222222222222');
    delete from events where id in ('mv-open','mv-lock');`);
}

console.log("0048 - rencana anggaran utama");
{
  await db.exec(`insert into events (id, code, title, locked) values
    ('pri-a','PRI1','Punya dua rencana', false),
    ('pri-b','PRI2','Punya satu rencana', false)
    on conflict (id) do nothing;
    delete from budget_items where plan_id in
      (select id from budget_plans where event_id in ('pri-a','pri-b'));
    delete from budget_plans where event_id in ('pri-a','pri-b');
    insert into budget_plans (id, event_id, name, is_primary) values
      ('dddddddd-0000-0000-0000-000000000001','pri-a','RAB Minimal', false),
      ('dddddddd-0000-0000-0000-000000000002','pri-a','RAB Maksimal', false),
      ('dddddddd-0000-0000-0000-000000000003','pri-b','RAB Tunggal', false);
    insert into budget_items (plan_id, category, name, total) values
      ('dddddddd-0000-0000-0000-000000000001','KONSUMSI','Kecil', 400000),
      ('dddddddd-0000-0000-0000-000000000002','KONSUMSI','Besar', 900000),
      ('dddddddd-0000-0000-0000-000000000003','KONSUMSI','Satu', 100000);`);

  // Backfill: sama persis dengan yang ada di setup.sql / 0048.
  const backfill = `with ranked as (
      select p.id, row_number() over (
               partition by p.event_id
               order by coalesce(s.total, 0) desc, p.name asc, p.id asc) as rn
        from budget_plans p
        left join (select plan_id, sum(coalesce(total,0)) as total
                     from budget_items group by plan_id) s on s.plan_id = p.id
       where not exists (select 1 from budget_plans q
                          where q.is_primary and q.event_id is not distinct from p.event_id))
    update budget_plans b set is_primary = true from ranked r
     where b.id = r.id and r.rn = 1;`;
  await db.exec(backfill);

  const primaryOf = async (ev) =>
    (await db.query(`select name from budget_plans where event_id = $1 and is_primary`, [ev]))
      .rows.map((r) => r.name);

  ok("edisi dengan dua rencana: yang totalnya terbesar jadi utama",
    (await primaryOf("pri-a")).join(",") === "RAB Maksimal");
  ok("edisi dengan satu rencana: rencana itu yang jadi utama",
    (await primaryOf("pri-b")).join(",") === "RAB Tunggal");

  // Idempotency: jalan kedua tidak boleh memindahkan pilihan yang sudah ada.
  await db.exec(`update budget_plans set is_primary = false where event_id = 'pri-a';
    update budget_plans set is_primary = true where id = 'dddddddd-0000-0000-0000-000000000001';`);
  await db.exec(backfill);
  ok("backfill kedua TIDAK menimpa rencana utama yang sudah dipilih orang",
    (await primaryOf("pri-a")).join(",") === "RAB Minimal");

  // Partial unique index: "hanya satu utama" ditegakkan database, bukan aplikasi.
  let dup = null;
  try {
    await db.exec(`update budget_plans set is_primary = true
      where id = 'dddddddd-0000-0000-0000-000000000002';`);
  } catch (e) { dup = e.message.split("\n")[0]; }
  ok("dua rencana utama pada satu edisi DITOLAK database", !!dup);
  ok("...dan yang lama tetap utuh",
    (await primaryOf("pri-a")).join(",") === "RAB Minimal");

  // Melepas dulu lalu menunjuk yang baru adalah urutan yang dipakai repo.ts.
  await db.exec(`update budget_plans set is_primary = false
      where event_id = 'pri-a' and is_primary;
    update budget_plans set is_primary = true
      where id = 'dddddddd-0000-0000-0000-000000000002';`);
  ok("mengganti rencana utama melepas yang sebelumnya",
    (await primaryOf("pri-a")).join(",") === "RAB Maksimal");

  // Dua edisi boleh sama-sama punya rencana utamanya sendiri.
  ok("index-nya per edisi, bukan global",
    (await db.query(`select count(*) c from budget_plans where is_primary`)).rows[0].c >= 2);

  await db.exec(`delete from budget_items where plan_id in
      (select id from budget_plans where event_id in ('pri-a','pri-b'));
    delete from budget_plans where event_id in ('pri-a','pri-b');
    delete from events where id in ('pri-a','pri-b');`);
}

console.log("0043 - restore_snapshot (transaksional)");
{
  const callAs = async (uid, anon, payload) => {
    await db.exec(`set role authenticated;`);
    await db.exec(`set test.uid = '${uid}'; set test.anon = '${anon}'; set test.email = 'x@ov.test';`);
    try {
      const r = await db.query(`select restore_snapshot($1) as report`, [JSON.stringify(payload)]);
      return { report: r.rows[0].report };
    } catch (e) {
      return { error: e.message.split("\n")[0] };
    } finally {
      await db.exec(`reset role;`);
    }
  };
  const count = async (t) => Number((await db.query(`select count(*) c from ${t}`)).rows[0].c);

  const auditCount = async () =>
    Number((await db.query(
      `select count(*) c from activity_log where table_name in ('events','tasks','divisions')`
    )).rows[0].c);
  const before = {
    events: await count("events"),
    tasks: await count("tasks"),
    audit: await auditCount(),
  };

  const denied = await callAs(U.staff, false, { events: [] });
  ok("staff DITOLAK memanggil restore", !!denied.error);
  const deniedAnon = await callAs(U.anon, true, { events: [] });
  ok("sesi anonim DITOLAK memanggil restore", !!deniedAnon.error);
  ok("penolakan tidak menghapus apa pun", (await count("tasks")) === before.tasks);

  // Gagal di tengah: events valid, lalu satu task menunjuk edisi yang tidak
  // ada. Insert berjalan induk-dulu, jadi events sudah masuk saat FK tasks
  // meledak - persis bentuk kegagalan yang dulu merusak database.
  const halfway = await callAs(U.admin, false, {
    events: [{ id: "ov-restored", code: "R1", title: "Hasil restore" }],
    tasks: [{ id: "aaaaaaaa-0000-0000-0000-00000000dead", event_id: "edisi-yang-tidak-ada", division: "EVENT", title: "Yatim" }],
  });
  ok("restore yang gagal di tengah melempar error", !!halfway.error);
  ok("...dan events LAMA masih utuh (rollback)", (await count("events")) === before.events);
  ok("...dan tasks LAMA masih utuh (rollback)", (await count("tasks")) === before.tasks);
  const survivors = await db.query(`select count(*) c from events where id = 'ov-restored'`);
  ok("...dan baris dari berkas gagal itu tidak tertinggal", Number(survivors.rows[0].c) === 0);

  // Jalur bahagia, sekaligus membuktikan kunci tak dikenal dibuang oleh
  // jsonb_populate_recordset, bukan oleh pemeriksaan di JavaScript.
  const good = await callAs(U.admin, false, {
    events: [{ id: "ov-restored", code: "R1", title: "Hasil restore", kolom_asing: "diabaikan" }],
    divisions: [{ event_id: "ov-restored", key: "EVENT", name: "Event", short: "EVE", color: "#111" }],
    tasks: [{ event_id: "ov-restored", division: "EVENT", title: "Tugas hasil restore" }],
  });
  ok("admin boleh restore", !good.error && !!good.report);
  // A restore failure is a wall of constraint text; print it or the next
  // person debugging this spends ten minutes getting back to it.
  if (good.error) console.log(`      -> ${good.error}`);
  ok("data lama tergantikan sepenuhnya", (await count("events")) === 1 && (await count("tasks")) === 1);
  const restored = await db.query(`select title from events where id = 'ov-restored'`);
  ok("isi snapshot benar-benar masuk", restored.rows[0]?.title === "Hasil restore");
  ok("laporan menyebut jumlah per tabel", !!good.report?.events && good.report.events.inserted === 1);

  // Restore mematikan audit per baris supaya ribuan hapus/tulis miliknya
  // sendiri tidak mengubur riwayat asli.
  // Diukur sebagai PERTAMBAHAN, bukan jumlah mutlak: 200-an asersi di atas
  // sudah meninggalkan jejak auditnya sendiri di tabel yang sama.
  ok("restore tidak membanjiri jejak audit", (await auditCount()) === before.audit);
}

// ------------------------------------------------------------------
// 0046: kunci arsip HARUS ada di setiap policy tulis yang menyentuh data
// berlingkup edisi.
//
// Ini pemeriksaan STRUKTURAL, bukan perilaku, dan itu disengaja. Tidak ada satu
// pun peran yang bisa membuktikan klausa ini dari kursi penyerang hari ini:
// writable_event() berbunyi "admin, ATAU tidak terkunci", jadi bagi admin - satu
// satunya peran yang lolos policy tabel-tabel ini - nilainya selalu true. Yang
// menghapus kunci arsip bukan penyerang, melainkan satu baris di
// MODULE_ACCESS_LEVEL yang menaikkan sebuah modul dari "admin saja" ke
// "limited". Saat itu terjadi, policy-nya ditulis ulang dengan daftar peran
// baru, dan klausa yang tidak pernah ada di sana tidak akan diingat siapa pun.
//
// Jadi yang dijaga di sini adalah bentuknya: setiap tabel berlingkup edisi
// wajib menyebut writable_event di SEMUA policy tulisnya, dan tabel yang TIDAK
// menyebutnya harus terdaftar sebagai pengecualian beserta alasannya. Tabel
// baru yang tidak ada di kedua daftar juga gagal, supaya keputusan itu tidak
// bisa dilewati diam-diam.
// ------------------------------------------------------------------
console.log("0046 - kunci arsip di setiap policy tulis");
{
  /** Tabel yang barisnya milik satu Ormawa Visit, langsung atau lewat induk. */
  const SCOPED = [
    "divisions", "members", "teams", "prospects", "budget_plans", "budget_items",
    "tasks", "task_links", "task_refs", "task_comments", "prospect_links", "links",
    "rundown", "job_harih",
    "fgd_plans", "fgd_rows", "compare_subjects", "compare_entries",
  ];

  /** Pengecualian yang DISENGAJA, beserta alasannya. */
  const EXEMPT = {
    events: "kolom `locked` ada di tabel ini; inilah tempat admin membuka kuncinya",
    faqs: "tidak punya event_id, FAQ berlaku untuk seluruh sistem",
    profiles: "akun, bukan data satu edisi",
    role_requests: "pengajuan peran bersifat global (event_id sudah usang, lihat 0024)",
    backups: "berkas snapshot, bukan baris milik satu edisi",
    presence: "kehadiran satu tab",
    error_log: "laporan error",
    activity_log: "jejak audit, tidak punya policy tulis sama sekali",
    developers: "daftar allowlist developer",
    broadcasts: "siaran ditujukan ke AKUN, dan akun tidak terikat Ormawa Visit mana pun",
    broadcast_recipients: "penerima siaran adalah akun, bukan baris milik satu edisi",
  };

  // Hanya policy PERMISSIVE. Yang restrictive (keluarga "%_no_anon_%" di 5.6)
  // di-AND-kan, jadi ia hanya bisa mempersempit; menuntut writable_event di sana
  // tidak menambah jaminan apa pun, dan justru menyembunyikan tabel yang policy
  // permissive-nya memang kehilangan klausa itu di balik keributan.
  const rows = (await db.query(`
    select tablename, policyname, cmd, permissive,
           coalesce(qual, '') || ' ' || coalesce(with_check, '') as body
      from pg_policies
     where schemaname = 'public' and cmd <> 'SELECT'
     order by tablename, policyname`)).rows;
  const permissive = rows.filter((r) => r.permissive === 'PERMISSIVE');

  // Keluarga itu ADALAH restrictive, dan harus tetap begitu: satu saja yang
  // dibuat permissive akan berubah dari "sesi anonim tidak boleh menulis"
  // menjadi "siapa pun yang bukan anonim boleh menulis", yaitu kebalikannya.
  const anonPolicies = rows.filter((r) => /_no_anon_/.test(r.policyname));
  ok("policy penghalang sesi anonim semuanya masih RESTRICTIVE",
    anonPolicies.length > 0 && anonPolicies.every((r) => r.permissive === 'RESTRICTIVE'));

  const tables = [...new Set(permissive.map((r) => r.tablename))];
  const unclassified = tables.filter((t) => !SCOPED.includes(t) && !(t in EXEMPT));
  ok("setiap tabel dengan policy tulis sudah diputuskan berlingkup edisi atau tidak",
    unclassified.length === 0);
  if (unclassified.length) console.log(`      -> belum terdaftar: ${unclassified.join(", ")}`);

  const missing = permissive
    .filter((r) => SCOPED.includes(r.tablename) && !/writable_event/.test(r.body))
    .map((r) => `${r.tablename}.${r.policyname} (${r.cmd})`);
  ok("setiap policy tulis pada tabel berlingkup edisi menyebut writable_event",
    missing.length === 0);
  if (missing.length) console.log(`      -> tanpa kunci arsip: ${missing.join(", ")}`);

  // Tiap tabel berlingkup edisi harus benar-benar PUNYA policy tulis. Tanpa ini
  // pemeriksaan di atas lulus dengan sempurna untuk tabel yang policy-nya
  // hilang seluruhnya.
  const withPolicies = new Set(permissive.map((r) => r.tablename));
  const bare = SCOPED.filter((t) => !withPolicies.has(t));
  ok("tidak ada tabel berlingkup edisi yang kehilangan policy tulisnya", bare.length === 0);
  if (bare.length) console.log(`      -> tanpa policy tulis: ${bare.join(", ")}`);

  // Alasan pengecualian wajib ditulis, bukan string kosong.
  ok("setiap pengecualian punya alasan tertulis",
    Object.values(EXEMPT).every((why) => typeof why === "string" && why.trim().length > 10));

  // budget_items adalah satu-satunya tabel di sini yang mencari kuncinya lewat
  // INDUK (tidak punya event_id sendiri), jadi jalur itu benar-benar dijalankan,
  // bukan cuma dibaca. Kalau subquery-nya salah, seluruh menu Anggaran diam-diam
  // berhenti bisa ditulis.
  await db.exec(`insert into events (id, code, title, locked) values ('rab-open','RAB1','RAB terbuka', false)
    on conflict (id) do nothing;`);
  await db.exec(`set role authenticated; set test.uid='${U.admin}'; set test.anon='false'; set test.email='admin@ov.test';
    insert into budget_plans (id, event_id, name) values ('bbbbbbbb-0000-0000-0000-00000000b001','rab-open','RAB Uji');
    reset role;`);

  const NL = String.fromCharCode(10);
  const asRole = async (uid, sql) => {
    await db.exec(`set role authenticated;`);
    await db.exec(`set test.uid = '${uid}'; set test.anon = 'false'; set test.email = 'x@ov.test';`);
    try { await db.exec(sql); return {}; } catch (e) { return { error: String(e.message).split(NL)[0] }; }
    finally { await db.exec(`reset role;`); }
  };
  const items = async () => Number((await db.query(
    `select count(*) c from budget_items where plan_id = 'bbbbbbbb-0000-0000-0000-00000000b001'`)).rows[0].c);

  const ins = await asRole(U.admin, `insert into budget_items (plan_id, name, qty) values
    ('bbbbbbbb-0000-0000-0000-00000000b001','Snack',10);`);
  ok("admin boleh menulis item RAB lewat pencarian rencana induknya", !ins.error && (await items()) === 1);
  if (ins.error) console.log(`      -> ${ins.error}`);

  const coord = await asRole(U.coord, `insert into budget_items (plan_id, name, qty) values
    ('bbbbbbbb-0000-0000-0000-00000000b001','Selundupan',1);`);
  ok("koordinator tetap DITOLAK (Anggaran masih admin saja)", !!coord.error);

  // Kunci arsip dinyalakan di INDUKNYA. Admin memang dikecualikan - itu
  // definisi writable_event - jadi yang dibuktikan di sini adalah subquery-nya
  // benar-benar membaca induk, bukan sekadar selalu true.
  await db.exec(`update events set locked = true where id = 'rab-open';`);
  const lockedAdmin = await asRole(U.admin, `insert into budget_items (plan_id, name, qty) values
    ('bbbbbbbb-0000-0000-0000-00000000b001','Tambahan',2);`);
  ok("admin tetap bisa menulis di edisi terkunci, lewat induk yang sama", !lockedAdmin.error);

  await db.exec(`delete from budget_items where plan_id = 'bbbbbbbb-0000-0000-0000-00000000b001';
    delete from budget_plans where id = 'bbbbbbbb-0000-0000-0000-00000000b001';
    delete from events where id = 'rab-open';`);
}

// ------------------------------------------------------------------
// 0049: komentar tugas.
//
// Dua hal yang tidak bisa dijaga TypeScript. Pertama, tabel ini tidak punya
// event_id sendiri, jadi kunci arsipnya harus ditemukan lewat subquery ke
// tugas induknya - sama seperti task_links dan task_refs, dan sama rapuhnya.
// Kedua, "resolved hanya di akar" adalah CHECK, bukan aturan aplikasi: kalau
// hilang, satu balasan yang resolved akan membuat hitungan notifikasi salah
// tanpa ada yang melihatnya.
//
// Aturan PERAN (intern boleh membalas, tidak boleh memulai) sengaja TIDAK ada
// di RLS: policy-nya cuma tahu "punya peran". Itu ditegakkan di aksi server
// dan dipagari src/lib/actions/task-comments.test.ts.
// ------------------------------------------------------------------
console.log("0049 - komentar tugas");
{
  // Fikstur sendiri: blok 0043 di atas menjalankan restore sungguhan, yang
  // mengosongkan `tasks` beserta seluruh isi database. Apa pun yang dibuat di
  // bagian atas berkas ini sudah tidak ada lagi di sini.
  const OPEN = "'cm-open'";
  const LOCK = "'cm-lock'";
  const TASK = "'aaaaaaaa-0000-0000-0000-0000000000d1'";
  const TASK_LOCK = "'aaaaaaaa-0000-0000-0000-0000000000d2'";
  const ROOT = "'ffffffff-0000-0000-0000-000000000001'";
  await db.exec(`insert into events (id, code, title) values
      (${OPEN}, 'CM1', 'Komentar terbuka'), (${LOCK}, 'CM2', 'Komentar arsip');
    insert into divisions (event_id, key, name, short, color)
      values (${OPEN}, 'EVENT', 'Event', 'EVE', '#111');
    insert into tasks (id, event_id, division, title) values
      (${TASK}, ${OPEN}, 'EVENT', 'Tugas berkomentar'),
      (${TASK_LOCK}, ${LOCK}, 'EVENT', 'Tugas arsip');
    update events set locked = true where id = ${LOCK};
    insert into task_comments (id, task_id, body, author_name)
      values (${ROOT}, ${TASK}, 'Tolong revisi anggaran', 'Koordinator');`);

  await check("staff boleh memulai catatan di edisi terbuka", U.staff, false,
    `insert into task_comments (task_id, body, author_name)
       values (${TASK}, 'Catatan staff', 'Staff')`, "allow");
  // Peran, bukan divisi: intern menulis di tugas divisi mana pun.
  await check("intern boleh membalas", U.intern, false,
    `insert into task_comments (task_id, parent_id, body, author_name)
       values (${TASK}, ${ROOT}, 'Siap', 'Intern')`, "allow");
  await check("viewer (Tamu terdaftar) DITOLAK menulis", U.viewer, false,
    `insert into task_comments (task_id, body, author_name)
       values (${TASK}, 'Nyelonong', 'Viewer')`, "deny");
  await check("sesi anonim DITOLAK menulis", U.anon, true,
    `insert into task_comments (task_id, body, author_name)
       values (${TASK}, 'Nyelonong', 'Anon')`, "deny");

  await check("semua sesi boleh MEMBACA komentar", U.intern, false,
    `select * from task_comments where task_id = ${TASK}`, "rows");

  // Kunci arsip, lewat induknya.
  await check("koordinator DITOLAK menulis di tugas edisi terkunci", U.coord, false,
    `insert into task_comments (task_id, body, author_name)
       values (${TASK_LOCK}, 'Catatan arsip', 'Koordinator')`, "deny");
  await check("admin tetap boleh, walau edisinya terkunci", U.admin, false,
    `insert into task_comments (task_id, body, author_name)
       values (${TASK_LOCK}, 'Perbaikan admin', 'Admin')`, "allow");

  await check("koordinator boleh menandai catatan selesai", U.coord, false,
    `update task_comments set resolved = true where id = ${ROOT}`, "allow");
  await check("koordinator boleh menghapus catatan", U.coord, false,
    `delete from task_comments where task_id = ${TASK} and body = 'Catatan staff'`, "allow");

  // CHECK: balasan tidak boleh punya centangnya sendiri.
  let checkHeld = false;
  try {
    await db.exec(`insert into task_comments (task_id, parent_id, body, resolved, author_name)
      values (${TASK}, ${ROOT}, 'Balasan resolved', true, 'X');`);
  } catch { checkHeld = true; }
  ok("balasan tidak bisa ditandai selesai sendiri (CHECK)", checkHeld);

  // Balasan ikut terhapus bersama akarnya, dan semuanya ikut terhapus bersama
  // tugasnya. Kalau salah satu cascade hilang, yang tertinggal adalah baris
  // yatim yang tidak terlihat di UI mana pun.
  await db.exec(`delete from task_comments where id = ${ROOT};`);
  const orphanReplies = await db.query(
    `select count(*)::int as n from task_comments where parent_id = ${ROOT}`);
  ok("menghapus catatan utama ikut menghapus balasannya", orphanReplies.rows[0].n === 0);

  await db.exec(`insert into tasks (id, event_id, division, title)
      values ('aaaaaaaa-0000-0000-0000-0000000000c1', ${OPEN}, 'EVENT', 'Tugas sementara');
    insert into task_comments (task_id, body, author_name)
      values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'Ikut terhapus', 'X');
    delete from tasks where id = 'aaaaaaaa-0000-0000-0000-0000000000c1';`);
  const orphans = await db.query(`select count(*)::int as n from task_comments
    where task_id = 'aaaaaaaa-0000-0000-0000-0000000000c1'`);
  ok("menghapus tugas ikut menghapus komentarnya", orphans.rows[0].n === 0);

  await db.exec(`delete from task_comments;
    delete from tasks where id in (${TASK}, ${TASK_LOCK});
    delete from divisions where event_id = ${OPEN};
    delete from events where id in (${OPEN}, ${LOCK});`);
}


// ------------------------------------------------------------------
// 0050: Kotak Masuk.
//
// Yang dijaga di sini bukan "apakah tombolnya jalan", tapi apakah sebuah
// siaran yang ditujukan ke SATU akun benar-benar tidak terbaca akun lain.
// Tabel operasional lain sengaja dibaca siapa saja yang punya sesi; kalau pola
// itu ikut tercopy ke sini, seluruh gunanya hilang dan tidak ada satu pun test
// TypeScript yang bisa melihatnya - anon key itu publik.
//
// Yang kedua: penerima harus bisa menandai pesannya sendiri sudah dibaca,
// TANPA bisa memindahkan pesan itu ke akun lain. Itu dijaga GRANT per-kolom,
// bukan policy, jadi harus diuji dari kursi pemakainya.
// ------------------------------------------------------------------
console.log("0050 - Kotak Masuk (siaran & penerima)");
{
  const B = "'abcdef00-0000-0000-0000-000000000001'";
  await db.exec(`insert into broadcasts (id, title, body, audience, created_by_name)
      values (${B}, 'Rapat dimajukan', 'Rapat koordinasi maju jadi jam 7.', 'accounts', 'Admin');
    insert into broadcast_recipients (broadcast_id, user_id)
      values (${B}, '${U.staff}');`);

  await check("penerima boleh membaca siarannya", U.staff, false,
    `select * from broadcasts where id = ${B}`, "rows");
  // Inti fiturnya: bukan penerima tidak boleh tahu isinya sama sekali.
  await check("BUKAN penerima tidak bisa membaca siaran itu", U.intern, false,
    `select * from broadcasts where id = ${B}`, "norows");
  await check("BUKAN penerima juga tidak bisa membaca baris penerimanya", U.intern, false,
    `select * from broadcast_recipients where broadcast_id = ${B}`, "norows");
  await check("koordinator pun tidak bisa mengintip siaran yang bukan untuknya", U.coord, false,
    `select * from broadcasts where id = ${B}`, "norows");
  await check("admin boleh membaca semuanya", U.admin, false,
    `select * from broadcasts where id = ${B}`, "rows");

  await check("staff DITOLAK membuat siaran", U.staff, false,
    `insert into broadcasts (title, body, audience) values ('Palsu', 'Isi', 'all')`, "deny");
  await check("koordinator DITOLAK membuat siaran", U.coord, false,
    `insert into broadcasts (title, body, audience) values ('Palsu', 'Isi', 'all')`, "deny");
  await check("sesi anonim DITOLAK membuat siaran", U.anon, true,
    `insert into broadcasts (title, body, audience) values ('Palsu', 'Isi', 'all')`, "deny");
  await check("admin boleh membuat siaran", U.admin, false,
    `insert into broadcasts (title, body, audience, created_by_name)
       values ('Pengumuman', 'Isi pengumuman', 'all', 'Admin')`, "allow");

  await check("staff DITOLAK menambah dirinya sebagai penerima", U.staff, false,
    `insert into broadcast_recipients (broadcast_id, user_id) values (${B}, '${U.intern}')`, "deny");

  await check("penerima boleh menandai pesannya sendiri sudah dibaca", U.staff, false,
    `update broadcast_recipients set read_at = now() where broadcast_id = ${B}`, "allow");
  await check("akun lain tidak bisa menandai pesan milik orang lain", U.intern, false,
    `update broadcast_recipients set read_at = now() where broadcast_id = ${B}`, "deny");

  // GRANT per-kolom, bukan policy: tanpa ini penerima bisa memindahkan pesan
  // ke akun lain lewat baris yang memang miliknya.
  const steal = await as(U.staff, false,
    `update broadcast_recipients set user_id = '${U.intern}' where broadcast_id = ${B}`);
  ok("penerima TIDAK bisa mengubah kolom selain read_at", !!steal.error);

  await check("staff DITOLAK menghapus siaran", U.staff, false,
    `delete from broadcasts where id = ${B}`, "deny");

  // Menghapus siaran harus ikut membawa penerimanya; kalau tidak, yang
  // tertinggal adalah baris yatim yang tetap dihitung sebagai belum dibaca.
  await db.exec(`delete from broadcasts where id = ${B};`);
  const orphans = await db.query(
    `select count(*)::int as n from broadcast_recipients where broadcast_id = ${B}`);
  ok("menghapus siaran ikut menghapus penerimanya", orphans.rows[0].n === 0);

  await db.exec(`delete from broadcast_recipients; delete from broadcasts;`);
}


// ------------------------------------------------------------------
// 0051: menghapus edisi ikut menghapus datanya.
//
// members, links, prospects dan budget_plans dulu ON DELETE SET NULL, dan
// aplikasi membaca event_id NULL sebagai "milik semua edisi". Jadi menghapus
// satu Ormawa Visit menumpahkan roster, prospek dan Super Link-nya ke setiap
// edisi lain. Dua keadaan diuji: hasil akhir setup.sql, dan database LAMA yang
// kuncinya masih SET NULL lalu diperbaiki oleh berkas migrasinya.
// ------------------------------------------------------------------
console.log("0051 - menghapus edisi ikut menghapus datanya");
{
  const seedEdition = (id) => db.exec(`
    insert into events (id, code, title) values ('${id}', 'X', 'Hapus saya');
    insert into members (event_id, name, nrp, type, year) values ('${id}', 'Anggota ${id}', '1', 'fungsionaris', 2024);
    insert into links (event_id, name, url) values ('${id}', 'Tautan ${id}', 'https://z.test');
    insert into prospects (event_id, org_name) values ('${id}', 'HIMA ${id}');
    insert into budget_plans (name, event_id) values ('RAB ${id}', '${id}');`);
  const leftovers = async (id) => {
    const r = await db.query(`select
      (select count(*) from members where name = 'Anggota ${id}')
      + (select count(*) from links where name = 'Tautan ${id}')
      + (select count(*) from prospects where org_name = 'HIMA ${id}')
      + (select count(*) from budget_plans where name = 'RAB ${id}') as n`);
    return Number(r.rows[0].n);
  };

  await seedEdition("ov-hapus-1");
  await db.exec(`delete from events where id = 'ov-hapus-1';`);
  ok("setup.sql: menghapus edisi tidak meninggalkan anggota/tautan/prospek/RAB tanpa edisi",
    (await leftovers("ov-hapus-1")) === 0);

  // Keadaan database produksi sebelum 0051: kunci asingnya masih SET NULL.
  await db.exec(`
    alter table members drop constraint members_event_id_fkey;
    alter table members add constraint members_event_id_fkey
      foreign key (event_id) references events(id) on delete set null;
    alter table links drop constraint links_event_id_fkey;
    alter table links add constraint links_event_id_fkey
      foreign key (event_id) references events(id) on delete set null;`);
  await seedEdition("ov-hapus-2");
  await db.exec(`delete from events where id = 'ov-hapus-2';`);
  ok("kondisi lama memang bocor (dua baris tertinggal dengan event_id NULL)",
    (await leftovers("ov-hapus-2")) === 2);
  await db.exec(`delete from members where name = 'Anggota ov-hapus-2';
    delete from links where name = 'Tautan ov-hapus-2';`);

  for (const stmt of splitStatements(readFileSync(join(__dirname, "../supabase/migrations/0051_edition_delete_cascade.sql"), "utf8"))) {
    await db.exec(stmt);
  }
  await seedEdition("ov-hapus-3");
  await db.exec(`delete from events where id = 'ov-hapus-3';`);
  ok("0051 memperbaiki database lama: data edisi ikut terhapus", (await leftovers("ov-hapus-3")) === 0);

  const fks = await db.query(`select count(*)::int as n from pg_constraint
    where contype = 'f' and confrelid = 'public.events'::regclass
      and conrelid in ('public.members'::regclass, 'public.links'::regclass,
                       'public.prospects'::regclass, 'public.budget_plans'::regclass)
      and confdeltype <> 'c'`);
  ok("tidak ada lagi kunci asing SET NULL ke events di keempat tabel itu", fks.rows[0].n === 0);
}

// ------------------------------------------------------------------
// 0052: akun bersama + foto profil karakter.
//
// Mengubah kata sandi TIDAK lewat Server Action mana pun - browser memanggil
// supabase.auth.updateUser() langsung dengan anon key yang publik. Jadi
// menyembunyikan menunya di aplikasi tidak menahan siapa pun, dan satu-satunya
// tempat yang benar-benar menolak adalah trigger di database. Itu yang diuji
// di sini, dari kursi pemakainya.
//
// Yang kedua: pemilik akun boleh mengganti nama dan avatarnya sendiri, tapi
// tidak boleh menyentuh `role` maupun `is_shared`. Kalau `is_shared` bisa
// dimatikan sendiri, seluruh perlindungan di atas tinggal dilewati dengan satu
// UPDATE.
// ------------------------------------------------------------------
console.log("0052 - akun bersama & foto profil");
{
  await db.exec(`update profiles set is_shared = true where id = '${U.staff}';`);

  // Dijalankan SEBAGAI DATABASE, bukan lewat `as(U.staff)`. Itu bukan
  // kemudahan: mengganti kata sandi tidak dikerjakan PostgREST melainkan
  // GoTrue, lewat koneksi databasenya sendiri tanpa klaim JWT. Mengujinya
  // dengan sesi pengguna akan lulus karena `authenticated` memang tidak punya
  // GRANT di auth.users - lulus tanpa pernah menyentuh trigger-nya.
  const tryUpdate = async (sql) => {
    try { await db.exec(sql); return null; } catch (e) { return e.message; }
  };

  const blocked = await tryUpdate(
    `update auth.users set encrypted_password = 'baru' where id = '${U.staff}';`);
  ok("kata sandi akun bersama DITOLAK, siapa pun yang mengubahnya", !!blocked);
  if (blocked) console.log(`      -> ${blocked.slice(0, 90)}`);

  // Akun biasa tidak tersentuh aturan itu.
  const normal = await tryUpdate(
    `update auth.users set encrypted_password = 'baru' where id = '${U.intern}';`);
  ok("akun biasa tetap bisa berganti kata sandi", normal === null);

  // Satu-satunya pintu keluar, dan harus disebut secara sadar. Tanpa ini,
  // "tidak bisa diganti" berarti juga "tidak bisa dirotasi selamanya".
  const rotated = await tryUpdate(`
    begin;
    set local app.rotate_shared_password = 'on';
    update auth.users set encrypted_password = 'rotasi' where id = '${U.staff}';
    commit;`);
  ok("admin bisa merotasinya lewat pintu keluar yang disengaja", rotated === null);

  // Dan pintunya menutup lagi sesudahnya: `set local` hanya berlaku di dalam
  // transaksinya sendiri.
  const afterRotate = await tryUpdate(
    `update auth.users set encrypted_password = 'lagi' where id = '${U.staff}';`);
  ok("pintu keluarnya tidak menganga setelah transaksinya selesai", !!afterRotate);

  await check("pemilik akun boleh mengganti nama & avatarnya", U.staff, false,
    `update profiles set name = 'Nama Baru', avatar = 'panda' where id = '${U.staff}'`, "allow");

  const unshare = await as(U.staff, false,
    `update profiles set is_shared = false where id = '${U.staff}'`);
  ok("pemilik akun TIDAK bisa mencabut tanda akun bersama", !!unshare.error);

  const promote = await as(U.staff, false,
    `update profiles set role = 'admin' where id = '${U.staff}'`);
  ok("pemilik akun TIDAK bisa menaikkan perannya sendiri", !!promote.error);

  await check("akun lain tidak bisa mengubah profil orang", U.intern, false,
    `update profiles set name = 'Dibajak' where id = '${U.staff}'`, "deny");

  await db.exec(`update profiles set is_shared = false, avatar = null where id = '${U.staff}';`);
}

// ------------------------------------------------------------------
// 0053: referensi yang sumber Super Link-nya dihapus, dan hasil tugas yang
// wajib terbit.
//
// Tugas A merujuk entri Super Link yang diterbitkan tugas B. Kalau B
// menghapus tautan hasilnya, entrinya ikut terhapus dan kunci asing SET NULL
// mengosongkan link_id di referensi A tanpa jejak. Trigger BEFORE DELETE harus
// menyalin alamat & judul terakhirnya dan mencap link_lost_at SEBELUM itu,
// termasuk ketika tugas A berada di edisi yang DIARSIPKAN (penghapusnya tidak
// boleh menulis ke sana, jadi trigger-nya security definer).
//
// Fixture sendiri: blok 0043 di atas mengosongkan seluruh database.
// ------------------------------------------------------------------
console.log("0053 - referensi yang sumbernya dihapus & hasil tugas wajib terbit");
{
  const TB = "cccc0053-0000-0000-0000-000000000001"; // pemilik entri (edisi terbuka)
  const TA = "cccc0053-0000-0000-0000-000000000002"; // perujuk (edisi diarsipkan)
  const LK = "dddd0053-0000-0000-0000-000000000001";
  await db.exec(`
    insert into events (id, code, title, locked) values
      ('ov-ref-open', 'REF1', 'Edisi Ref Terbuka', false),
      ('ov-ref-lock', 'REF2', 'Edisi Ref Arsip', false)
      on conflict (id) do nothing;
    insert into tasks (id, event_id, division, title) values
      ('${TB}', 'ov-ref-open', 'EVENT', 'Susun proposal B'),
      ('${TA}', 'ov-ref-lock', 'EVENT', 'Tugas perujuk A');
    insert into links (id, event_id, division, section, name, url, source) values
      ('${LK}', 'ov-ref-open', 'EVENT', 'Hasil Tugas', 'Proposal B', 'https://b.example/v2', 'task');
    insert into task_links (task_id, url, label, in_super_link, link_id) values
      ('${TB}', 'https://b.example/v2', 'Proposal B', true, '${LK}');
    insert into task_refs (task_id, url, label, link_id, "order") values
      ('${TA}', 'https://b.example/v1', '', '${LK}', 0),
      ('${TA}', 'https://b.example/v1', 'Nama sendiri', '${LK}', 1);
    update events set locked = true where id = 'ov-ref-lock';
  `);

  await check("koordinator menghapus entri Super Link milik tugas B", U.coord, false,
    `delete from links where id = '${LK}'`, "allow");

  const refs = (await db.query(
    `select label, url, link_id, link_lost_at from task_refs where task_id = '${TA}' order by "order"`)).rows;
  ok("referensi tugas A tidak ikut hilang", refs.length === 2);
  ok("link_id-nya kosong (kunci asing SET NULL tetap bekerja)", refs.every((r) => r.link_id === null));
  ok("alamat TERBARU entrinya disalin, bukan salinan lama", refs.every((r) => r.url === "https://b.example/v2"));
  ok("referensi yang mengikuti judul entri mewarisi judul terakhirnya", refs[0]?.label === "Proposal B");
  ok("judul yang diubah sendiri tidak ditimpa", refs[1]?.label === "Nama sendiri");
  ok("keduanya dicap link_lost_at, termasuk di edisi yang diarsipkan", refs.every((r) => r.link_lost_at !== null));

  // Backfill: tautan hasil lama yang belum terbit dibuatkan entrinya.
  await db.exec(`
    update events set locked = false where id = 'ov-ref-lock';
    insert into task_links (task_id, url, label, in_super_link, link_id) values
      ('${TB}', 'https://b.example/lampiran', '', false, null);
  `);
  for (const stmt of splitStatements(readFileSync(join(__dirname, "../supabase/migrations/0053_task_evaluation_and_ref_lifecycle.sql"), "utf8"))) {
    await db.exec(stmt);
  }
  const pub = (await db.query(`
    select tl.label, tl.in_super_link, l.name, l.source, l.section
      from task_links tl left join links l on l.id = tl.link_id
     where tl.task_id = '${TB}' and tl.url = 'https://b.example/lampiran'`)).rows[0];
  ok("0053 menerbitkan tautan hasil lama ke Super Link", !!pub?.name && pub.in_super_link === true);
  ok("tautan tanpa judul diberi judul tugasnya", pub?.label === "Susun proposal B" && pub?.name === "Susun proposal B");
  ok("entrinya dimiliki tugas (source 'task', kelompok Hasil Tugas)", pub?.source === "task" && pub?.section === "Hasil Tugas");
  const again = (await db.query(`select count(*)::int as n from links where url = 'https://b.example/lampiran'`)).rows[0].n;
  for (const stmt of splitStatements(readFileSync(join(__dirname, "../supabase/migrations/0053_task_evaluation_and_ref_lifecycle.sql"), "utf8"))) {
    await db.exec(stmt);
  }
  const after = (await db.query(`select count(*)::int as n from links where url = 'https://b.example/lampiran'`)).rows[0].n;
  ok("menjalankan 0053 dua kali tidak menggandakan entri", again === 1 && after === 1);

  await db.exec(`
    delete from events where id in ('ov-ref-open', 'ov-ref-lock');
  `);
}


console.log(`\n${pass} lulus, ${fail} gagal`);
process.exit(fail ? 1 : 0);
