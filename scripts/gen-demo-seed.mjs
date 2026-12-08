// Generates the SEED for the SEPARATE demo Supabase project.
// The demo lives in its own database (its own project + env vars), fully
// isolated from real data. This writes:
//   supabase/demo/demo-seed.sql          (mockup: 3 demo editions + data for every menu)
//   supabase/demo/demo-open-access.sql   (disable RLS so the anon key can CRUD)
// Run: node scripts/gen-demo-seed.mjs   (or: npm run db:demo)
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { assertSqlSane } from "./sql-lint.mjs";
import { buildDemoSeed, DEMO_TABLES } from "../src/lib/demo-seed-data.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, "../supabase/demo");
mkdirSync(outDir, { recursive: true });

// The dataset is src/lib/demo-seed-data.ts, the SAME one the in-app "Reset data
// demo" writes (Node strips its types on import). Dates come out as SQL
// relative to the moment this file is RUN, not the day it was generated, so
// pasting it next month still gives a board where most work is on schedule.
const MARK = "@@demo-clock:";
const seed = buildDemoSeed((o) => `${MARK}day:${o}`, (h) => `${MARK}ago:${h}`);
const TODAY = "(now() at time zone 'Asia/Jakarta')::date";

function sqlValue(v) {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.length ? `array[${v.map(sqlValue).join(",")}]::text[]` : "'{}'::text[]";
  if (typeof v === "object") return `${sqlValue(JSON.stringify(v))}::jsonb`;
  const s = String(v);
  if (s.startsWith(MARK)) {
    const [kind, n] = s.slice(MARK.length).split(":");
    if (!/^-?\d+(\.\d+)?$/.test(n)) throw new Error("bad demo clock value " + s);
    return kind === "day" ? `(${TODAY} + ${n})` : `(now() - interval '${n} hours')`;
  }
  return `'${s.replace(/'/g, "''")}'`;
}

/** One multi-row insert. A key missing from a row is written as DEFAULT. */
function insertSql(table, rows) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const values = rows.map((r) => `(${cols.map((c) => (c in r ? sqlValue(r[c]) : "default")).join(",")})`);
  return `insert into ${table} (${cols.map((c) => `"${c}"`).join(",")}) values\n  ${values.join(",\n  ")};\n`;
}

let out = `-- ============================================================
-- MOCKUP SEED for the SEPARATE demo Supabase project.
-- Run this ONLY on the demo project (never on production), AFTER the schema
-- migrations and demo-open-access.sql.
--
-- Which migrations the demo needs: 0001-0018 and 0027, but NOT 0019 (it wipes
-- the roster and inserts HMSI's real people - production only). 0027 adds the
-- teams.coordinator column that 0019 would otherwise have provided. Columns
-- from 0029/0031 are added by the "Part 0" catch-up below, so the demo never
-- needs to run those migrations by hand.
--
-- RE-RUNNABLE: this script first deletes EVERY demo row (the demo database
-- holds nothing else), so running it again is the same as "Reset data demo" in
-- Pengaturan. Dates are relative to the day you run it.
-- All data here is fictional/example data - safe to modify freely.
-- ============================================================
begin;

-- ------------------------------------------------------------------
-- Part 0: schema catch-up. The demo project is at migrations 0001-0018 + 0027
-- and never runs 0028+, but the APP has kept adding columns since (perf
-- measurement in 0029, rundown.merges in 0031, prospect link/notes in 0036, task_refs in 0037, prospect_links in 0038, menu Himpunan in 0040-0041, task evaluation + reference lifecycle in 0053). Without them the demo's own
-- Ormawa Visit form and rundown merge fail with "Could not find the '…' column".
-- These add-column statements are idempotent no-ops on a caught-up schema, so
-- re-running demo-seed silently heals an out-of-date demo project.
-- ------------------------------------------------------------------
alter table events add column if not exists attendance_hmsi int;
alter table events add column if not exists feedback_hmsi_count int;
alter table events add column if not exists feedback_hmsi_rating numeric(3, 2);
alter table events add column if not exists feedback_partner_count int;
alter table events add column if not exists feedback_partner_rating numeric(3, 2);
alter table events add column if not exists report_url text;
alter table rundown add column if not exists merges jsonb not null default '{}'::jsonb;
-- 0036: Reach & Offer link + notes.
alter table prospects add column if not exists link text default '';
alter table prospects add column if not exists link_label text default '';
alter table prospects add column if not exists notes text default '';
alter table prospects add column if not exists link_in_super_link boolean not null default false;
alter table prospects add column if not exists link_id uuid references links(id) on delete set null;
-- 0048: rencana anggaran utama. Dashboard membaca rencana ini saja, jadi tanpa
-- kolomnya halaman Anggaran demo gagal dengan "Could not find the 'is_primary'
-- column". Backfill-nya ada di bawah, setelah data seed masuk.
alter table budget_plans add column if not exists is_primary boolean not null default false;
create unique index if not exists budget_plans_primary_uniq
  on budget_plans(event_id) where is_primary;
-- 0037: tabel referensi tugas (tidak ada sama sekali di project demo lama).
create table if not exists task_refs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  url text not null,
  label text default '',
  link_id uuid references links(id) on delete set null,
  "order" int not null default 0,
  created_at timestamptz not null default now()
);
-- 0052: kolom profil baru. Tanpa keduanya, menyimpan lewat "Ubah Informasi
-- Akun" di Mode Demo gagal dengan "Could not find the 'avatar' column".
alter table profiles add column if not exists is_shared boolean not null default false;
alter table profiles add column if not exists avatar text;

-- 0049: komentar tugas (Work Breakdown), juga belum pernah ada di project demo.
-- author_id sengaja text: Mode Demo tidak punya auth.users sama sekali.
create table if not exists task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  parent_id uuid references task_comments(id) on delete cascade,
  body text not null,
  author_id text not null default '',
  author_name text not null default '',
  author_role text not null default '',
  resolved boolean not null default false,
  resolved_at timestamptz,
  resolved_by text not null default '',
  created_at timestamptz not null default now(),
  constraint task_comments_reply_not_resolved check (parent_id is null or resolved = false)
);
create index if not exists task_comments_task_idx on task_comments(task_id, created_at);
create index if not exists task_comments_parent_idx on task_comments(parent_id);

-- 0050: Kotak Masuk (siaran admin). Belum pernah ada di project demo, dan
-- id-nya sengaja text karena demo berjalan tanpa auth.
create table if not exists broadcasts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  audience text not null default 'all' check (audience in ('all', 'role', 'accounts')),
  roles text[] not null default '{}',
  created_by text not null default '',
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create table if not exists broadcast_recipients (
  id uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references broadcasts(id) on delete cascade,
  user_id text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists broadcast_recipients_uniq
  on broadcast_recipients(broadcast_id, user_id);

-- 0053: kolom Evaluasi tugas dan tanda "sumber Super Link-nya dihapus" pada
-- referensi. Tanpa keduanya, menyimpan tugas di mode demo gagal dengan
-- "Could not find the 'evaluation' column".
alter table tasks add column if not exists evaluation text default '';
alter table task_refs add column if not exists link_lost_at timestamptz;
create or replace function release_link_refs()
returns trigger
language plpgsql security definer set search_path = public as $rl$
begin
  update public.task_refs
     set url = case when old.url ~* '^https?://' then old.url else url end,
         label = case when coalesce(btrim(label), '') = '' then coalesce(old.name, '') else label end,
         link_lost_at = coalesce(link_lost_at, now())
   where link_id = old.id;
  return old;
end; $rl$;
drop trigger if exists links_release_refs on links;
create trigger links_release_refs
  before delete on links
  for each row execute function release_link_refs();
-- 0038: banyak tautan per prospek, juga belum pernah ada di project demo.
create table if not exists prospect_links (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references prospects(id) on delete cascade,
  url text not null,
  label text default '',
  in_super_link boolean not null default false,
  link_id uuid references links(id) on delete set null,
  "order" int not null default 0,
  created_at timestamptz not null default now()
);
-- 0040 (menu Himpunan) + 0041 (subjek Compare): tabel-tabel ini tidak pernah
-- ada di project demo lama. Dibuat tanpa RLS di sini karena demo memang berjalan
-- dengan RLS dimatikan (demo-open-access.sql).
create table if not exists fgd_plans (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references events(id) on delete cascade,
  title text default '',
  partner_name text default '',
  "order" int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists fgd_rows (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references fgd_plans(id) on delete cascade,
  ours text default '',
  theirs text default '',
  "order" int not null default 0
);
create table if not exists compare_subjects (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references events(id) on delete cascade,
  prospect_id uuid references prospects(id) on delete set null,
  org_name text not null default '',
  "order" int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists compare_entries (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references events(id) on delete cascade,
  subject_id uuid references compare_subjects(id) on delete cascade,
  prospect_id uuid references prospects(id) on delete cascade,
  org_name text default '',
  section text default '',
  "no" text default '',
  aspect text default '',
  indicator text default '',
  plus text default '',
  minus text default '',
  "order" int not null default 0
);
-- If compare_entries predates 0041 in the demo, add the newer columns. Wrapped
-- in a DO block (not bare ALTERs) so it only runs when the table is already
-- there, and so the demo catch-up self-test does not try it in isolation.
do $ce$ begin
  if to_regclass('public.compare_entries') is not null then
    alter table compare_entries add column if not exists subject_id uuid references compare_subjects(id) on delete cascade;
    alter table compare_entries add column if not exists section text default '';
    alter table compare_entries add column if not exists "no" text default '';
  end if;
end $ce$;

-- 0044: mengurutkan ulang lewat satu perintah, dan sequence untuk nomor urut.
-- Wajib ada di sini: FAQ, Hari-H dan RAB semuanya bisa dibuka dan diseret di
-- mode demo, jadi tanpa fungsi ini menyeret satu baris gagal dengan
-- "Could not find the function public.reorder_rows".
create or replace function reorder_rows(kind text, ids uuid[])
returns integer
language plpgsql security invoker set search_path = public as $rr$
declare touched integer := 0;
begin
  if ids is null or array_length(ids, 1) is null then return 0; end if;
  if kind = 'budget_items' then
    update budget_items b set "order" = i.pos - 1
      from unnest(ids) with ordinality as i(id, pos) where b.id = i.id;
  elsif kind = 'faqs' then
    update faqs f set "order" = i.pos
      from unnest(ids) with ordinality as i(id, pos) where f.id = i.id;
  elsif kind = 'job_harih' then
    update job_harih j set no = i.pos::text
      from unnest(ids) with ordinality as i(id, pos) where j.id = i.id;
  elsif kind = 'fgd_rows' then
    update fgd_rows r set "order" = i.pos - 1
      from unnest(ids) with ordinality as i(id, pos) where r.id = i.id;
  else
    raise exception 'unknown reorder kind: %', kind using errcode = '22023';
  end if;
  get diagnostics touched = row_count;
  return touched;
end; $rr$;
grant execute on function reorder_rows(text, uuid[]) to authenticated, anon;

-- 0047: memindahkan item RAB ke kategori lain sekaligus menulis ulang urutan
-- rencananya. Anggaran bisa diseret di mode demo, jadi tanpa fungsi ini
-- menyeret item ke kategori lain gagal dengan
-- "Could not find the function public.move_budget_item".
create or replace function move_budget_item(
  p_item_id uuid, p_category text, p_ids uuid[] default '{}'
) returns integer
language plpgsql security invoker set search_path = public as $mbi$
declare v_plan uuid; v_colour text; touched integer := 0;
begin
  select plan_id into v_plan from budget_items where id = p_item_id;
  if v_plan is null then
    raise exception 'item anggaran tidak ditemukan' using errcode = '22023';
  end if;
  select b.category_color into v_colour from budget_items b
   where b.plan_id = v_plan and b.category = p_category
     and b.id <> p_item_id and b.category_color is not null limit 1;
  update budget_items set category = p_category, category_color = v_colour
   where id = p_item_id;
  if p_ids is not null and array_length(p_ids, 1) is not null then
    update budget_items b set "order" = i.pos - 1
      from unnest(p_ids) with ordinality as i(id, pos)
     where b.id = i.id and b.plan_id = v_plan;
    get diagnostics touched = row_count;
  end if;
  return touched;
end; $mbi$;
grant execute on function move_budget_item(uuid, text, uuid[]) to authenticated, anon;

-- 0045: membuat tabel plotting FGD dalam satu transaksi. Menu Himpunan hidup di
-- mode demo (tabelnya dibuat di atas), jadi tanpa fungsi ini tombol "Tambah
-- tabel" gagal dengan "Could not find the function public.create_fgd_plan".
create or replace function create_fgd_plan(
  p_event_id text, p_title text default '', p_partner text default '',
  p_rows text[] default '{}'
) returns uuid
language plpgsql security invoker set search_path = public as $cfp$
declare new_id uuid; next_order int;
begin
  select coalesce(max("order") + 1, 0) into next_order
    from fgd_plans where event_id = p_event_id;
  insert into fgd_plans (event_id, title, partner_name, "order")
  values (p_event_id, coalesce(p_title, ''), coalesce(p_partner, ''), next_order)
  returning id into new_id;
  if p_rows is not null and array_length(p_rows, 1) is not null then
    insert into fgd_rows (plan_id, ours, theirs, "order")
    select new_id, d.name, '', d.pos - 1
      from unnest(p_rows) with ordinality as d(name, pos);
  end if;
  return new_id;
end; $cfp$;
grant execute on function create_fgd_plan(text, text, text, text[]) to authenticated, anon;

-- The create paths stopped sending "order" once it came from a sequence, so the
-- demo needs the same defaults or new rows all land on 0.
do $seq$
declare t text; seq text; hi bigint;
begin
  foreach t in array array['faqs', 'events', 'divisions', 'budget_items']
  loop
    seq := t || '_order_seq';
    execute format('create sequence if not exists %I', seq);
    execute format('alter table %I alter column "order" set default nextval(%L)', t, seq);
    execute format('select coalesce(max("order"), 0) from %I', t) into hi;
    execute format('select setval(%L, greatest(%s, (select last_value from %I)) + 1, false)', seq, hi, seq);
    execute format('grant usage, select on sequence %I to authenticated, anon', seq);
  end loop;
end $seq$;

-- 0025: tautan hasil tugas. Project demo lama bisa belum memilikinya, dan
-- seed di bawah mengisinya.
create table if not exists task_links (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  url text not null,
  label text default '',
  in_super_link boolean not null default false,
  link_id uuid references links(id) on delete set null,
  "order" int not null default 0,
  created_at timestamptz not null default now()
);

-- Wipe every demo row, children first, then re-insert parents first.
`;
for (const t of [...DEMO_TABLES].reverse()) out += `delete from ${t};\n`;
for (const t of DEMO_TABLES) {
  if (!seed[t].length) continue;
  out += `\n-- ${t}\n` + insertSql(t, seed[t]);
}

out += `\ncommit;\n`;

// Fail loudly here rather than in the user's SQL editor.
assertSqlSane(out, "demo-seed.sql");
writeFileSync(join(outDir, "demo-seed.sql"), out, "utf8");

// --- open access: the demo uses the anon key with no login, so disable RLS ---
const tablesForRls = [
  "divisions", "events", "members", "tasks", "task_links", "task_refs", "task_comments", "broadcasts", "broadcast_recipients", "prospects", "prospect_links", "links",
  "budget_plans", "budget_items", "rundown", "job_harih", "faqs", "teams",
  "fgd_plans", "fgd_rows", "compare_subjects", "compare_entries",
];
let openSql = `-- ============================================================
-- Demo project ONLY: the demo runs with the anon key and NO login, so the
-- public anon role must be able to read AND write. This disables Row Level
-- Security on the app tables AND grants the anon role write access (Supabase
-- grants anon SELECT by default, so without this UPDATE/INSERT would fail with
-- "permission denied for table …"). NEVER run this on the production project.
-- ============================================================
`;
// Guarded per table: a demo project that hasn't caught up on every migration
// (task_links arrived in 0025, for example) would otherwise abort the whole
// script on the first missing table.
for (const t of tablesForRls)
  openSql += `do $$ begin if to_regclass('public.${t}') is not null then execute 'alter table public.${t} disable row level security'; end if; end $$;\n`;
// Grants: without these, disabling RLS still leaves the anon role read-only.
openSql += `\ngrant usage on schema public to anon;\n`;
openSql += `grant select, insert, update, delete on all tables in schema public to anon;\n`;
openSql += `alter default privileges in schema public grant select, insert, update, delete on tables to anon;\n`;
assertSqlSane(openSql, "demo-open-access.sql");
writeFileSync(join(outDir, "demo-open-access.sql"), openSql, "utf8");

console.log("Wrote supabase/demo/demo-seed.sql and supabase/demo/demo-open-access.sql");
