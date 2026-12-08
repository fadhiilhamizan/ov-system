-- ============================================================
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
delete from faqs;
delete from broadcast_recipients;
delete from broadcasts;
delete from compare_entries;
delete from compare_subjects;
delete from fgd_rows;
delete from fgd_plans;
delete from prospect_links;
delete from prospects;
delete from job_harih;
delete from rundown;
delete from budget_items;
delete from budget_plans;
delete from task_comments;
delete from task_refs;
delete from task_links;
delete from tasks;
delete from links;
delete from teams;
delete from members;
delete from divisions;
delete from events;

-- events
insert into events ("id","code","title","partner","campus","type","mode","cabinet","event_date","plan_start","plan_end","location","status","locked","attendance_hmsi","feedback_hmsi_count","feedback_hmsi_rating","feedback_partner_count","feedback_partner_rating","report_url") values
  ('demo-ov-lalu','DEMO-25','Ormawa Visit Demo 2025','HIMA Arsip','Universitas Arsip','external','offline','Sandbox Lama',((now() at time zone 'Asia/Jakarta')::date + -120),((now() at time zone 'Asia/Jakarta')::date + -165),((now() at time zone 'Asia/Jakarta')::date + -121),'Aula Universitas Arsip','done',true,38,30,4.6,25,4.4,'https://example.com/demo/lpj-ov-2025'),
  ('demo-ov','DEMO','Ormawa Visit Demo','Himpunan Demo','Universitas Contoh','external','offline','Sandbox',((now() at time zone 'Asia/Jakarta')::date + 14),((now() at time zone 'Asia/Jakarta')::date + -35),((now() at time zone 'Asia/Jakarta')::date + 13),'Ruang Demo, Gedung Contoh','active',false,default,default,default,default,default,default),
  ('demo-ov-berikutnya','DEMO-INT','Ormawa Visit Internal Demo','','','internal','offline','Sandbox',((now() at time zone 'Asia/Jakarta')::date + 90),((now() at time zone 'Asia/Jakarta')::date + 40),((now() at time zone 'Asia/Jakarta')::date + 89),'','planning',false,default,default,default,default,default,default);

-- divisions
insert into divisions ("event_id","key","name","short","color","exclude_from_rundown") values
  ('demo-ov','PIC','PIC Ormawa Visit','PIC','#6366f1',true),
  ('demo-ov','COORDINATOR','Coordinator','CORD','#8b5cf6',true),
  ('demo-ov','SECRETARY','Secretary','SEC','#ec4899',true),
  ('demo-ov','TREASURER','Treasurer','TRE','#f59e0b',true),
  ('demo-ov','LO','Liaison Officer','LO','#0ea5e9',false),
  ('demo-ov','EVENT','Event','EVE','#10b981',false),
  ('demo-ov','CONSUMPTION','Consumption','CON','#f97316',false),
  ('demo-ov','OPERATIONAL','Operational','OPR','#64748b',false),
  ('demo-ov','CREATIVE','Creative','CRE','#d946ef',false),
  ('demo-ov','MARKETING','Marketing','MRT','#f43f5e',false),
  ('demo-ov','OUTSOURCE','Outsource','OUT','#14b8a6',false),
  ('demo-ov-lalu','PIC','PIC Ormawa Visit','PIC','#6366f1',true),
  ('demo-ov-lalu','SECRETARY','Secretary','SEC','#ec4899',true),
  ('demo-ov-lalu','TREASURER','Treasurer','TRE','#f59e0b',true),
  ('demo-ov-lalu','LO','Liaison Officer','LO','#0ea5e9',false),
  ('demo-ov-lalu','EVENT','Event','EVE','#10b981',false),
  ('demo-ov-lalu','CONSUMPTION','Consumption','CON','#f97316',false),
  ('demo-ov-lalu','CREATIVE','Creative','CRE','#d946ef',false),
  ('demo-ov-berikutnya','PIC','PIC Ormawa Visit','PIC','#6366f1',true),
  ('demo-ov-berikutnya','SECRETARY','Secretary','SEC','#ec4899',true),
  ('demo-ov-berikutnya','LO','Liaison Officer','LO','#0ea5e9',false),
  ('demo-ov-berikutnya','EVENT','Event','EVE','#10b981',false),
  ('demo-ov-berikutnya','CREATIVE','Creative','CRE','#d946ef',false);

-- members
insert into members ("event_id","name","nickname","nrp","type","year","divisions","division") values
  ('demo-ov','Nadia Putri Maharani','Nadia','5026221001','fungsionaris',2022,array['PIC']::text[],'PIC'),
  ('demo-ov','Arif Rahman Hakim','Arif','5026221002','fungsionaris',2022,array['COORDINATOR']::text[],'COORDINATOR'),
  ('demo-ov','Siti Rahma','Siti','5026221003','fungsionaris',2022,array['SECRETARY']::text[],'SECRETARY'),
  ('demo-ov','Kevin Halim','Kevin','5026221004','fungsionaris',2022,array['TREASURER']::text[],'TREASURER'),
  ('demo-ov','Andi Wijaya','Andi','5026231005','fungsionaris',2023,array['LO']::text[],'LO'),
  ('demo-ov','Budi Santoso','Budi','5026231006','fungsionaris',2023,array['EVENT']::text[],'EVENT'),
  ('demo-ov','Rina Oktaviani','Rina','5026231007','fungsionaris',2023,array['CONSUMPTION']::text[],'CONSUMPTION'),
  ('demo-ov','Yoga Prasetyo','Yoga','5026231008','fungsionaris',2023,array['OPERATIONAL']::text[],'OPERATIONAL'),
  ('demo-ov','Dewi Lestari','Dewi','5026231009','fungsionaris',2023,array['CREATIVE','MARKETING']::text[],'CREATIVE'),
  ('demo-ov','Rizky Pratama','Rizky','5026231010','fungsionaris',2023,array['MARKETING']::text[],'MARKETING'),
  ('demo-ov','Hendra Gunawan','Hendra','5026231011','fungsionaris',2023,array['OUTSOURCE','OPERATIONAL']::text[],'OUTSOURCE'),
  ('demo-ov','Laras Ayu Pertiwi','Laras','5026241012','intern',2024,array['SECRETARY']::text[],'SECRETARY'),
  ('demo-ov','Bagas Saputra','Bagas','5026241013','intern',2024,array['LO']::text[],'LO'),
  ('demo-ov','Maya Kusuma','Maya','5026241014','intern',2024,array['EVENT']::text[],'EVENT'),
  ('demo-ov','Putri Anggraini','Putri','5026241015','intern',2024,array['CONSUMPTION']::text[],'CONSUMPTION'),
  ('demo-ov','Fajar Nugroho','Fajar','5026241016','intern',2024,array['OPERATIONAL']::text[],'OPERATIONAL'),
  ('demo-ov','Salsa Amelia','Salsa','5026241017','intern',2024,array['CREATIVE']::text[],'CREATIVE'),
  ('demo-ov-lalu','Nadia Putri Maharani','Nadia','5026221001','fungsionaris',2022,array['PIC']::text[],'PIC'),
  ('demo-ov-lalu','Siti Rahma','Siti','5026221003','fungsionaris',2022,array['SECRETARY']::text[],'SECRETARY'),
  ('demo-ov-lalu','Kevin Halim','Kevin','5026221004','fungsionaris',2022,array['TREASURER']::text[],'TREASURER'),
  ('demo-ov-lalu','Andi Wijaya','Andi','5026231005','fungsionaris',2023,array['LO']::text[],'LO'),
  ('demo-ov-lalu','Budi Santoso','Budi','5026231006','fungsionaris',2023,array['EVENT']::text[],'EVENT'),
  ('demo-ov-lalu','Rina Oktaviani','Rina','5026231007','fungsionaris',2023,array['CONSUMPTION']::text[],'CONSUMPTION'),
  ('demo-ov-lalu','Dewi Lestari','Dewi','5026231009','fungsionaris',2023,array['CREATIVE','MARKETING']::text[],'CREATIVE');

-- teams
insert into teams ("event_id","division","coordinator","fungsionaris","intern") values
  ('demo-ov','PIC','Nadia','',''),
  ('demo-ov','COORDINATOR','Arif','',''),
  ('demo-ov','SECRETARY','Siti','',''),
  ('demo-ov','TREASURER','Kevin','',''),
  ('demo-ov','LO','Andi','',''),
  ('demo-ov','EVENT','Budi','',''),
  ('demo-ov','CONSUMPTION','Rina','',''),
  ('demo-ov','OPERATIONAL','Yoga','',''),
  ('demo-ov','CREATIVE','Dewi','',''),
  ('demo-ov','MARKETING','Rizky','',''),
  ('demo-ov','OUTSOURCE','Hendra','',''),
  ('demo-ov-lalu','PIC','Nadia','',''),
  ('demo-ov-lalu','SECRETARY','Siti','',''),
  ('demo-ov-lalu','LO','Andi','',''),
  ('demo-ov-lalu','EVENT','Budi','',''),
  ('demo-ov-lalu','CREATIVE','Dewi','','');

-- links
insert into links ("id","event_id","section","division","name","url","note","source") values
  ('de020000-0000-4000-8000-000000000001','demo-ov','Proposal','SECRETARY','Proposal Ormawa Visit Demo','https://example.com/demo/proposal','Versi final yang dikirim ke partner','demo'),
  ('de020000-0000-4000-8000-000000000002','demo-ov','Surat','SECRETARY','Surat Undangan Resmi','https://example.com/demo/surat-undangan','','demo'),
  ('de020000-0000-4000-8000-000000000003','demo-ov','Surat','SECRETARY','Surat Peminjaman Ruangan','https://example.com/demo/surat-ruangan','','demo'),
  ('de020000-0000-4000-8000-000000000004','demo-ov','Keuangan','TREASURER','Spreadsheet RAB','https://example.com/demo/rab','','demo'),
  ('de020000-0000-4000-8000-000000000005','demo-ov','Kontak','LO','Kontak Himpunan Partner','https://example.com/demo/kontak-partner','CP humas tiap himpunan','demo'),
  ('de020000-0000-4000-8000-000000000006','demo-ov','Template','EVENT','Template Rundown','https://example.com/demo/template-rundown','','demo'),
  ('de020000-0000-4000-8000-000000000007','demo-ov','Formulir','EVENT','Form Pendaftaran Peserta','https://example.com/demo/form-peserta','','demo'),
  ('de020000-0000-4000-8000-000000000008','demo-ov','Formulir','EVENT','Form Feedback Peserta','https://example.com/demo/form-feedback','','demo'),
  ('de020000-0000-4000-8000-000000000009','demo-ov','Desain','CREATIVE','Folder Aset Desain','https://example.com/demo/aset-desain','','demo'),
  ('de020000-0000-4000-8000-00000000000a','demo-ov','Dokumentasi','CREATIVE','Drive Dokumentasi','https://example.com/demo/dokumentasi','','demo'),
  ('de020000-0000-4000-8000-00000000000b','demo-ov','Publikasi','MARKETING','Kalender Konten Instagram','https://example.com/demo/kalender-konten','','demo'),
  ('de020000-0000-4000-8000-00000000000c','demo-ov','Vendor','OUTSOURCE','Daftar Vendor Percetakan','https://example.com/demo/vendor','','demo'),
  ('de020000-0000-4000-8000-00000000000d','demo-ov-lalu','Proposal','SECRETARY','Proposal Ormawa Visit 2025','https://example.com/demo/proposal-2025','','demo'),
  ('de020000-0000-4000-8000-00000000000e','demo-ov-lalu','Dokumentasi','CREATIVE','Album Dokumentasi 2025','https://example.com/demo/album-2025','','demo'),
  ('de020000-0000-4000-8000-00000000000f','demo-ov-lalu','Laporan','PIC','LPJ Ormawa Visit 2025','https://example.com/demo/lpj-ov-2025','','demo'),
  ('de020000-0000-4000-8000-000000000010','demo-ov','Hasil Tugas','SECRETARY','Proposal final (PDF)','https://example.com/demo/hasil/proposal-final','Buat proposal kegiatan','task'),
  ('de020000-0000-4000-8000-000000000011','demo-ov','Hasil Tugas','SECRETARY','Surat undangan bertanda tangan','https://example.com/demo/hasil/surat-undangan','Surat undangan resmi ke himpunan partner','task'),
  ('de020000-0000-4000-8000-000000000012','demo-ov','Hasil Tugas','TREASURER','RAB final','https://example.com/demo/hasil/rab-final','Susun RAB','task'),
  ('de020000-0000-4000-8000-000000000013','demo-ov','Hasil Tugas','CREATIVE','Feeds & poster','https://example.com/demo/hasil/feeds-poster','Desain feeds & poster publikasi','task'),
  ('de020000-0000-4000-8000-000000000014','demo-ov','Hasil Tugas','CONSUMPTION','Perbandingan vendor konsumsi','https://example.com/demo/hasil/vendor-konsumsi','Survei vendor konsumsi','task'),
  ('de020000-0000-4000-8000-000000000015','demo-ov','Reach & Offer','','CP Himpunan Demo','https://example.com/demo/cp-himpunan-demo','Himpunan Demo','prospect');

-- tasks
insert into tasks ("id","event_id","division","no","pic","title","start_date","start_raw","end_date","end_raw","notes","result","evaluation","status") values
  ('de010000-0000-4000-8000-000000000001','demo-ov','PIC','1','Nadia','Tetapkan target & timeline Ormawa Visit',((now() at time zone 'Asia/Jakarta')::date + -35),'',((now() at time zone 'Asia/Jakarta')::date + -30),'','','Timeline disepakati di rapat perdana.','Target jelas sejak awal, jadi tiap divisi bisa menyusun jadwalnya sendiri.','done'),
  ('de010000-0000-4000-8000-000000000002','demo-ov','PIC','2','Nadia','Rapat koordinasi mingguan',((now() at time zone 'Asia/Jakarta')::date + -28),'',((now() at time zone 'Asia/Jakarta')::date + 13),'','Setiap Jumat pukul 19.00 lewat Zoom.','','','ongoing'),
  ('de010000-0000-4000-8000-000000000003','demo-ov','PIC','3','Nadia','Briefing seluruh panitia H-1',((now() at time zone 'Asia/Jakarta')::date + 13),'',((now() at time zone 'Asia/Jakarta')::date + 13),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000004','demo-ov','COORDINATOR','1','Arif','Pantau progres tiap divisi',((now() at time zone 'Asia/Jakarta')::date + -21),'',((now() at time zone 'Asia/Jakarta')::date + 12),'','Cek Work Breakdown tiap Senin, tandai yang tertinggal.','','','ongoing'),
  ('de010000-0000-4000-8000-000000000005','demo-ov','COORDINATOR','2','Arif','Evaluasi akhir & laporan pertanggungjawaban',((now() at time zone 'Asia/Jakarta')::date + 15),'',((now() at time zone 'Asia/Jakarta')::date + 25),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000006','demo-ov','SECRETARY','1','Siti','Buat proposal kegiatan',((now() at time zone 'Asia/Jakarta')::date + -33),'',((now() at time zone 'Asia/Jakarta')::date + -26),'','','Proposal final sudah dikirim ke himpunan partner.','Revisi dua kali karena anggaran berubah, lain kali tunggu RAB final dulu.','done'),
  ('de010000-0000-4000-8000-000000000007','demo-ov','SECRETARY','2','Laras','Surat undangan resmi ke himpunan partner',((now() at time zone 'Asia/Jakarta')::date + -20),'',((now() at time zone 'Asia/Jakarta')::date + -15),'','','Surat bernomor sudah ditandatangani ketua.','','done'),
  ('de010000-0000-4000-8000-000000000008','demo-ov','SECRETARY','3','Laras','Notulensi rapat koordinasi',((now() at time zone 'Asia/Jakarta')::date + -7),'',((now() at time zone 'Asia/Jakarta')::date + 3),'','','','','ongoing'),
  ('de010000-0000-4000-8000-000000000009','demo-ov','SECRETARY','4','Siti','Absensi & notulensi Hari-H',((now() at time zone 'Asia/Jakarta')::date + 14),'',((now() at time zone 'Asia/Jakarta')::date + 14),'','','','','todo'),
  ('de010000-0000-4000-8000-00000000000a','demo-ov','TREASURER','1','Kevin','Susun RAB',((now() at time zone 'Asia/Jakarta')::date + -30),'',((now() at time zone 'Asia/Jakarta')::date + -24),'','','RAB utama dan RAB alternatif (online) sudah ada di menu Anggaran.','','done'),
  ('de010000-0000-4000-8000-00000000000b','demo-ov','TREASURER','2','Kevin','Ajukan pencairan dana',((now() at time zone 'Asia/Jakarta')::date + -3),'',((now() at time zone 'Asia/Jakarta')::date + 4),'','','','','ongoing'),
  ('de010000-0000-4000-8000-00000000000c','demo-ov','TREASURER','3','Kevin','Laporan keuangan akhir',((now() at time zone 'Asia/Jakarta')::date + 15),'',((now() at time zone 'Asia/Jakarta')::date + 21),'','','','','todo'),
  ('de010000-0000-4000-8000-00000000000d','demo-ov','LO','1','Andi','Hubungi calon himpunan partner',((now() at time zone 'Asia/Jakarta')::date + -32),'',((now() at time zone 'Asia/Jakarta')::date + -22),'','','Enam himpunan dihubungi, dua menerima. Rinciannya di Reach & Offer.','','done'),
  ('de010000-0000-4000-8000-00000000000e','demo-ov','LO','2','Andi','Koordinasi teknis dengan himpunan partner',((now() at time zone 'Asia/Jakarta')::date + -10),'',((now() at time zone 'Asia/Jakarta')::date + 10),'','Bahas jumlah peserta, ruang FGD, dan parkir bus.','','','ongoing'),
  ('de010000-0000-4000-8000-00000000000f','demo-ov','LO','3','Bagas','Follow up konfirmasi kehadiran',((now() at time zone 'Asia/Jakarta')::date + 5),'',((now() at time zone 'Asia/Jakarta')::date + 11),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000010','demo-ov','EVENT','1','Budi','Susun konsep acara',((now() at time zone 'Asia/Jakarta')::date + -28),'',((now() at time zone 'Asia/Jakarta')::date + -21),'','','Konsep: sharing session, FGD per departemen, lalu games.','','done'),
  ('de010000-0000-4000-8000-000000000011','demo-ov','EVENT','2','Maya','Buat rundown acara',((now() at time zone 'Asia/Jakarta')::date + -6),'',((now() at time zone 'Asia/Jakarta')::date + 5),'','','','','ongoing'),
  ('de010000-0000-4000-8000-000000000012','demo-ov','EVENT','3','Budi','Siapkan materi sharing session',((now() at time zone 'Asia/Jakarta')::date + 2),'',((now() at time zone 'Asia/Jakarta')::date + 10),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000013','demo-ov','EVENT','4','Maya','Plotting pasangan FGD',((now() at time zone 'Asia/Jakarta')::date + -9),'',((now() at time zone 'Asia/Jakarta')::date + -2),'','Contoh tugas yang lewat tenggat: statusnya otomatis jadi Overtime.','','','ongoing'),
  ('de010000-0000-4000-8000-000000000014','demo-ov','CONSUMPTION','1','Rina','Survei vendor konsumsi',((now() at time zone 'Asia/Jakarta')::date + -14),'',((now() at time zone 'Asia/Jakarta')::date + -9),'','','Tiga vendor dibandingkan, dipilih Katering Contoh.','','done'),
  ('de010000-0000-4000-8000-000000000015','demo-ov','CONSUMPTION','2','Putri','Pesan konsumsi peserta',((now() at time zone 'Asia/Jakarta')::date + 6),'',((now() at time zone 'Asia/Jakarta')::date + 12),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000016','demo-ov','OPERATIONAL','1','Yoga','Booking ruangan & perlengkapan',((now() at time zone 'Asia/Jakarta')::date + -18),'',((now() at time zone 'Asia/Jakarta')::date + -12),'','','','','done'),
  ('de010000-0000-4000-8000-000000000017','demo-ov','OPERATIONAL','2','Fajar','Cek kesiapan sound system & proyektor',((now() at time zone 'Asia/Jakarta')::date + 11),'',((now() at time zone 'Asia/Jakarta')::date + 13),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000018','demo-ov','CREATIVE','1','Dewi','Desain feeds & poster publikasi',((now() at time zone 'Asia/Jakarta')::date + -16),'',((now() at time zone 'Asia/Jakarta')::date + -10),'','','Feeds 3 slide dan poster A3 sudah terbit.','','done'),
  ('de010000-0000-4000-8000-000000000019','demo-ov','CREATIVE','2','Salsa','Desain cinderamata / plakat',((now() at time zone 'Asia/Jakarta')::date + -4),'',((now() at time zone 'Asia/Jakarta')::date + 6),'','','','','ongoing'),
  ('de010000-0000-4000-8000-00000000001a','demo-ov','CREATIVE','3','Salsa','Dokumentasi Hari-H',((now() at time zone 'Asia/Jakarta')::date + 14),'',((now() at time zone 'Asia/Jakarta')::date + 14),'','','','','todo'),
  ('de010000-0000-4000-8000-00000000001b','demo-ov','MARKETING','1','Rizky','Publikasi di media sosial',((now() at time zone 'Asia/Jakarta')::date + -9),'',((now() at time zone 'Asia/Jakarta')::date + 13),'','','','','ongoing'),
  ('de010000-0000-4000-8000-00000000001c','demo-ov','MARKETING','2','Dewi','Buat aftermovie & recap',((now() at time zone 'Asia/Jakarta')::date + 15),'',((now() at time zone 'Asia/Jakarta')::date + 24),'','','','','todo'),
  ('de010000-0000-4000-8000-00000000001d','demo-ov','OUTSOURCE','1','Hendra','Hubungi vendor percetakan banner',((now() at time zone 'Asia/Jakarta')::date + -12),'',((now() at time zone 'Asia/Jakarta')::date + -8),'','','','','done'),
  ('de010000-0000-4000-8000-00000000001e','demo-ov','OUTSOURCE','2','Hendra','Ambil pesanan cetak',((now() at time zone 'Asia/Jakarta')::date + 9),'',((now() at time zone 'Asia/Jakarta')::date + 12),'','','','','todo'),
  ('de010000-0000-4000-8000-00000000001f','demo-ov-lalu','PIC','1','Nadia','Tetapkan target Ormawa Visit 2025',((now() at time zone 'Asia/Jakarta')::date + -165),'',((now() at time zone 'Asia/Jakarta')::date + -160),'','','','','done'),
  ('de010000-0000-4000-8000-000000000020','demo-ov-lalu','SECRETARY','1','Siti','Proposal & surat undangan',((now() at time zone 'Asia/Jakarta')::date + -158),'',((now() at time zone 'Asia/Jakarta')::date + -150),'','','','','done'),
  ('de010000-0000-4000-8000-000000000021','demo-ov-lalu','TREASURER','1','Kevin','Susun dan cairkan RAB',((now() at time zone 'Asia/Jakarta')::date + -155),'',((now() at time zone 'Asia/Jakarta')::date + -140),'','','','','done'),
  ('de010000-0000-4000-8000-000000000022','demo-ov-lalu','LO','1','Andi','Koordinasi dengan HIMA Arsip',((now() at time zone 'Asia/Jakarta')::date + -150),'',((now() at time zone 'Asia/Jakarta')::date + -122),'','','','','done'),
  ('de010000-0000-4000-8000-000000000023','demo-ov-lalu','EVENT','1','Budi','Rundown & konsep acara',((now() at time zone 'Asia/Jakarta')::date + -145),'',((now() at time zone 'Asia/Jakarta')::date + -125),'','','','','done'),
  ('de010000-0000-4000-8000-000000000024','demo-ov-lalu','CONSUMPTION','1','Rina','Konsumsi peserta',((now() at time zone 'Asia/Jakarta')::date + -130),'',((now() at time zone 'Asia/Jakarta')::date + -121),'','','','','done'),
  ('de010000-0000-4000-8000-000000000025','demo-ov-lalu','CREATIVE','1','Dewi','Publikasi & dokumentasi',((now() at time zone 'Asia/Jakarta')::date + -140),'',((now() at time zone 'Asia/Jakarta')::date + -118),'','','','','done'),
  ('de010000-0000-4000-8000-000000000026','demo-ov-lalu','PIC','2','Nadia','Laporan pertanggungjawaban',((now() at time zone 'Asia/Jakarta')::date + -119),'',((now() at time zone 'Asia/Jakarta')::date + -110),'','','LPJ sudah diterima BPH.','','done'),
  ('de010000-0000-4000-8000-000000000027','demo-ov-berikutnya','PIC','1','','Tentukan himpunan sasaran internal',((now() at time zone 'Asia/Jakarta')::date + 40),'',((now() at time zone 'Asia/Jakarta')::date + 47),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000028','demo-ov-berikutnya','SECRETARY','1','','Draft proposal Ormawa Visit internal',((now() at time zone 'Asia/Jakarta')::date + 45),'',((now() at time zone 'Asia/Jakarta')::date + 55),'','','','','todo'),
  ('de010000-0000-4000-8000-000000000029','demo-ov-berikutnya','LO','1','','Hubungi himpunan internal',((now() at time zone 'Asia/Jakarta')::date + 48),'',((now() at time zone 'Asia/Jakarta')::date + 60),'','','','','todo'),
  ('de010000-0000-4000-8000-00000000002a','demo-ov-berikutnya','EVENT','1','','Konsep acara internal',((now() at time zone 'Asia/Jakarta')::date + 55),'',((now() at time zone 'Asia/Jakarta')::date + 70),'','','','','todo');

-- task_links
insert into task_links ("task_id","url","label","in_super_link","link_id","order") values
  ('de010000-0000-4000-8000-000000000006','https://example.com/demo/hasil/proposal-final','Proposal final (PDF)',true,'de020000-0000-4000-8000-000000000010',0),
  ('de010000-0000-4000-8000-000000000007','https://example.com/demo/hasil/surat-undangan','Surat undangan bertanda tangan',true,'de020000-0000-4000-8000-000000000011',0),
  ('de010000-0000-4000-8000-00000000000a','https://example.com/demo/hasil/rab-final','RAB final',true,'de020000-0000-4000-8000-000000000012',0),
  ('de010000-0000-4000-8000-000000000018','https://example.com/demo/hasil/feeds-poster','Feeds & poster',true,'de020000-0000-4000-8000-000000000013',0),
  ('de010000-0000-4000-8000-000000000014','https://example.com/demo/hasil/vendor-konsumsi','Perbandingan vendor konsumsi',true,'de020000-0000-4000-8000-000000000014',0);

-- task_refs
insert into task_refs ("task_id","url","label","link_id","order") values
  ('de010000-0000-4000-8000-000000000011','https://example.com/demo/template-rundown','','de020000-0000-4000-8000-000000000006',0),
  ('de010000-0000-4000-8000-00000000000e','https://example.com/demo/kontak-partner','','de020000-0000-4000-8000-000000000005',0),
  ('de010000-0000-4000-8000-00000000000b','https://example.com/demo/rab','','de020000-0000-4000-8000-000000000004',0);

-- task_comments
insert into task_comments ("id","task_id","parent_id","body","author_id","author_name","author_role","resolved","resolved_at","resolved_by","created_at") values
  ('de080000-0000-4000-8000-000000000001','de010000-0000-4000-8000-000000000011',null,'Durasi FGD tolong ditambah 15 menit, kemarin partner minta waktu diskusi lebih panjang.','u-coord','Koordinator','coordinator',true,(now() - interval '20 hours'),'Koordinator',(now() - interval '50 hours')),
  ('de080000-0000-4000-8000-000000000002','de010000-0000-4000-8000-000000000011','de080000-0000-4000-8000-000000000001','Siap, sudah aku ubah jadi 1 jam 15 menit dan games digeser.','u-intern','Intern','intern',false,null,'',(now() - interval '30 hours')),
  ('de080000-0000-4000-8000-000000000003','de010000-0000-4000-8000-00000000001b',null,'Jadwal posting countdown H-7 sampai H-1 sudah ada belum?','u-admin','Admin','admin',false,null,'',(now() - interval '26 hours')),
  ('de080000-0000-4000-8000-000000000004','de010000-0000-4000-8000-00000000001b','de080000-0000-4000-8000-000000000003','Sudah ada di Kalender Konten Instagram (Super Link), tinggal finalisasi caption.','u-staff','Staff','staff',false,null,'',(now() - interval '22 hours')),
  ('de080000-0000-4000-8000-000000000005','de010000-0000-4000-8000-000000000013',null,'Tugas ini sudah lewat tenggat. Ada kendala dari pihak partner?','u-admin','Admin','admin',false,null,'',(now() - interval '6 hours')),
  ('de080000-0000-4000-8000-000000000006','de010000-0000-4000-8000-00000000000b',null,'Lampirkan RAB final waktu pengajuan ya, supaya tidak bolak-balik.','u-coord','Koordinator','coordinator',false,null,'',(now() - interval '12 hours'));

-- budget_plans
insert into budget_plans ("id","name","event_id","is_primary") values
  ('de040000-0000-4000-8000-000000000001','RAB Ormawa Visit Demo','demo-ov',true),
  ('de040000-0000-4000-8000-000000000002','RAB Alternatif (Online)','demo-ov',false),
  ('de040000-0000-4000-8000-000000000003','RAB Ormawa Visit 2025','demo-ov-lalu',true);

-- budget_items
insert into budget_items ("plan_id","category","no","name","qty","unit","unit_price","total","category_color") values
  ('de040000-0000-4000-8000-000000000001','KONSUMSI',1,'Snack peserta',60,'box',15000,900000,'#f97316'),
  ('de040000-0000-4000-8000-000000000001','KONSUMSI',2,'Makan siang',60,'box',25000,1500000,'#f97316'),
  ('de040000-0000-4000-8000-000000000001','KONSUMSI',3,'Air mineral',6,'dus',45000,270000,'#f97316'),
  ('de040000-0000-4000-8000-000000000001','ACARA',4,'Plakat / cinderamata',2,'buah',150000,300000,'#10b981'),
  ('de040000-0000-4000-8000-000000000001','ACARA',5,'Hadiah games',5,'paket',30000,150000,'#10b981'),
  ('de040000-0000-4000-8000-000000000001','ACARA',6,'Sertifikat peserta',60,'lembar',2000,120000,'#10b981'),
  ('de040000-0000-4000-8000-000000000001','KESEKRETARIATAN',7,'Cetak proposal',3,'eksemplar',25000,75000,'#ec4899'),
  ('de040000-0000-4000-8000-000000000001','KESEKRETARIATAN',8,'ATK & map',1,'paket',75000,75000,'#ec4899'),
  ('de040000-0000-4000-8000-000000000001','KREATIF',9,'Cetak banner',1,'buah',120000,120000,'#d946ef'),
  ('de040000-0000-4000-8000-000000000001','KREATIF',10,'Cetak poster A3',5,'lembar',10000,50000,'#d946ef'),
  ('de040000-0000-4000-8000-000000000001','KREATIF',11,'Name tag panitia',25,'buah',3000,75000,'#d946ef'),
  ('de040000-0000-4000-8000-000000000001','OPERASIONAL',12,'Sewa sound system',1,'paket',350000,350000,'#64748b'),
  ('de040000-0000-4000-8000-000000000001','OPERASIONAL',13,'Transport perlengkapan',1,'paket',150000,150000,'#64748b'),
  ('de040000-0000-4000-8000-000000000002','DARING',1,'Langganan Zoom',1,'bulan',200000,200000,'#0ea5e9'),
  ('de040000-0000-4000-8000-000000000002','DARING',2,'Kuota internet panitia',10,'orang',50000,500000,'#0ea5e9'),
  ('de040000-0000-4000-8000-000000000002','ACARA',3,'Hadiah games (e-wallet)',5,'orang',25000,125000,'#10b981'),
  ('de040000-0000-4000-8000-000000000002','KREATIF',4,'Desain e-sertifikat',1,'paket',50000,50000,'#d946ef'),
  ('de040000-0000-4000-8000-000000000003','KONSUMSI',1,'Snack & makan siang',45,'box',35000,1575000,'#f97316'),
  ('de040000-0000-4000-8000-000000000003','ACARA',2,'Plakat',1,'buah',150000,150000,'#10b981'),
  ('de040000-0000-4000-8000-000000000003','KREATIF',3,'Cetak banner',1,'buah',110000,110000,'#d946ef'),
  ('de040000-0000-4000-8000-000000000003','OPERASIONAL',4,'Sewa bus',1,'hari',1500000,1500000,'#64748b');

-- rundown
insert into rundown ("event_id","variant","no","time_start","time_end","duration","activity","keterangan","mc","operator","division_jobs","merges") values
  ('demo-ov','A',1,'07.00','07.30','30''','Persiapan & briefing panitia','Semua panitia hadir 06.45','','Cek sound & proyektor','{"LO":"Standby di gerbang","EVENT":"Briefing alur acara","CONSUMPTION":"Tata meja konsumsi","OPERATIONAL":"Setting ruangan","CREATIVE":"Cek kamera & baterai"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',2,'07.30','08.00','30''','Kedatangan himpunan partner','','','','{"LO":"Menjemput & mengarahkan rombongan","EVENT":"Siapkan meja registrasi","MARKETING":"Story kedatangan"}'::jsonb,'{"LO":2}'::jsonb),
  ('demo-ov','A',3,'08.00','08.30','30''','Registrasi peserta','Pakai Form Pendaftaran Peserta','','Musik latar','{"EVENT":"Registrasi & absensi","CONSUMPTION":"Bagikan snack","CREATIVE":"Foto registrasi"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',4,'08.30','08.45','15''','Pembukaan','','Maya','Video opening','{"EVENT":"Standby panggung","OPERATIONAL":"Lampu & mic"}'::jsonb,'{"mc":2}'::jsonb),
  ('demo-ov','A',5,'08.45','09.00','15''','Sambutan ketua himpunan & partner','','','Mic podium','{"LO":"Dampingi ketua partner","CREATIVE":"Dokumentasi sambutan"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',6,'09.00','10.00','1j','Sharing session organisasi','Tanya jawab 15 menit terakhir','Maya','https://example.com/demo/slide-sharing','{"EVENT":"Moderator","MARKETING":"Live story","CREATIVE":"Dokumentasi"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',7,'10.00','11.15','1j 15''','FGD per departemen','Ruang FGD dibagi per bidang, lihat menu Himpunan','','','{"LO":"Antar peserta ke ruang FGD","EVENT":"Fasilitator FGD","OPERATIONAL":"Siapkan 6 ruang FGD","OUTSOURCE":"Standby teknisi"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',8,'11.15','11.45','30''','Ishoma','','','Musik latar','{"CONSUMPTION":"Distribusi makan siang","OPERATIONAL":"Arahkan ke mushola"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',9,'11.45','12.15','30''','Games & networking','','Maya','Timer games','{"EVENT":"Pandu games","CREATIVE":"Dokumentasi games"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',10,'12.15','12.30','15''','Penyerahan cinderamata & foto bersama','','Maya','','{"LO":"Siapkan plakat","CREATIVE":"Foto bersama","MARKETING":"Upload foto bersama"}'::jsonb,'{}'::jsonb),
  ('demo-ov','A',11,'12.30','13.00','30''','Penutupan & beres-beres','Cek barang tertinggal','','Matikan peralatan','{"LO":"Antar rombongan pulang","OPERATIONAL":"Beres-beres ruangan","OUTSOURCE":"Kembalikan sewaan"}'::jsonb,'{}'::jsonb),
  ('demo-ov-lalu','A',1,'08.00','08.30','30''','Registrasi','','','','{"EVENT":"Registrasi"}'::jsonb,'{}'::jsonb),
  ('demo-ov-lalu','A',2,'08.30','09.00','30''','Pembukaan & sambutan','','Budi','','{"LO":"Dampingi partner"}'::jsonb,'{}'::jsonb),
  ('demo-ov-lalu','A',3,'09.00','10.30','1j 30''','Sharing & FGD','','','','{"EVENT":"Moderator"}'::jsonb,'{}'::jsonb),
  ('demo-ov-lalu','A',4,'10.30','11.30','1j','Games','','Budi','','{"EVENT":"Pandu games"}'::jsonb,'{}'::jsonb),
  ('demo-ov-lalu','A',5,'11.30','12.00','30''','Penutupan','','','','{"CREATIVE":"Foto bersama"}'::jsonb,'{}'::jsonb);

-- job_harih
insert into job_harih ("event_id","no","job","pic","notes") values
  ('demo-ov','1','Penanggung jawab acara','Nadia','Pegang HT channel 1'),
  ('demo-ov','2','MC','Maya','Naskah MC dibagikan H-3'),
  ('demo-ov','3','Registrasi & absensi','Siti, Laras','Meja registrasi di lobi'),
  ('demo-ov','4','LO rombongan partner','Andi, Bagas','Jemput di gerbang depan'),
  ('demo-ov','5','Fasilitator FGD','Budi','6 ruang, 1 fasilitator per ruang'),
  ('demo-ov','6','Konsumsi','Rina, Putri','Snack 08.00, makan siang 11.15'),
  ('demo-ov','7','Perlengkapan & ruangan','Yoga, Fajar','Kunci ruangan ambil di TU jam 06.30'),
  ('demo-ov','8','Dokumentasi','Dewi, Salsa','Foto + video untuk aftermovie'),
  ('demo-ov','9','Live media sosial','Rizky','Story setiap sesi'),
  ('demo-ov','10','Teknisi sewaan','Hendra','Kontak vendor di Super Link'),
  ('demo-ov-lalu','1','MC','Budi',''),
  ('demo-ov-lalu','2','LO','Andi',''),
  ('demo-ov-lalu','3','Dokumentasi','Dewi','');

-- prospects
insert into prospects ("id","event_id","batch","no","date_text","month","contact","org_name","campus","location","pic","mode","contact_status","their_response","our_response","done","is_primary","notes","source") values
  ('de030000-0000-4000-8000-000000000001','demo-ov','','1',((now() at time zone 'Asia/Jakarta')::date + -30),'','@himpunandemo (IG)','Himpunan Demo','Universitas Contoh','Malang','Andi','offline','DIHUBUNGI','DITERIMA','TERIMA',true,true,'Partner utama, jadwal sudah fix.','demo'),
  ('de030000-0000-4000-8000-000000000002','demo-ov','','2',((now() at time zone 'Asia/Jakarta')::date + -28),'','0812-0000-0001 (Humas)','HM Informatika Sample','Institut Sample','Surabaya','Bagas','offline','DIHUBUNGI','DITERIMA','TUNGGU',false,false,'Menerima, sedang dibandingkan di menu Himpunan.','demo'),
  ('de030000-0000-4000-8000-000000000003','demo-ov','','3',((now() at time zone 'Asia/Jakarta')::date + -27),'','@hmtu.uji (IG)','Himpunan Teknik Uji','Politeknik Uji','Bandung','Andi','online','DIHUBUNGI','DITOLAK','',true,false,'Bentrok jadwal UAS mereka.','demo'),
  ('de030000-0000-4000-8000-000000000004','demo-ov','','4',((now() at time zone 'Asia/Jakarta')::date + -20),'','0812-0000-0002','KM Sistem Contoh','Universitas Placeholder','Yogyakarta','Bagas','offline','MENGHUBUNGI','DITUNGGU','',false,false,'Menunggu rapat internal mereka.','demo'),
  ('de030000-0000-4000-8000-000000000005','demo-ov','','5',((now() at time zone 'Asia/Jakarta')::date + -5),'','@himadatafiktif (IG)','HIMA Data Fiktif','Universitas Fiktif','Jakarta','Andi','','MENGHUBUNGI','','',false,false,'','demo'),
  ('de030000-0000-4000-8000-000000000006','demo-ov','','6',((now() at time zone 'Asia/Jakarta')::date + 0),'','','Himpunan Mahasiswa Dummy','Universitas Dummy','Semarang','','','','','',false,false,'Calon untuk dihubungi.','demo'),
  ('de030000-0000-4000-8000-000000000007','demo-ov-lalu','','1',((now() at time zone 'Asia/Jakarta')::date + -160),'','@himaarsip (IG)','HIMA Arsip','Universitas Arsip','Surabaya','Andi','offline','DIHUBUNGI','DITERIMA','TERIMA',true,true,'','demo'),
  ('de030000-0000-4000-8000-000000000008','demo-ov-lalu','','2',((now() at time zone 'Asia/Jakarta')::date + -158),'','','Himpunan Lama','Institut Lama','Sidoarjo','Andi','offline','DIHUBUNGI','DITOLAK','',true,false,'','demo'),
  ('de030000-0000-4000-8000-000000000009','demo-ov-berikutnya','','1',((now() at time zone 'Asia/Jakarta')::date + 0),'','','HIMA Internal Satu','ITS','Surabaya','','offline','MENGHUBUNGI','','',false,false,'','demo');

-- prospect_links
insert into prospect_links ("prospect_id","url","label","in_super_link","link_id","order") values
  ('de030000-0000-4000-8000-000000000001','https://example.com/demo/cp-himpunan-demo','CP Himpunan Demo',true,'de020000-0000-4000-8000-000000000015',0),
  ('de030000-0000-4000-8000-000000000002','https://example.com/demo/balasan-hm-informatika','Surat balasan',false,null,0);

-- fgd_plans
insert into fgd_plans ("id","event_id","title","partner_name","order") values
  ('de050000-0000-4000-8000-000000000001','demo-ov','Plotting FGD','Himpunan Demo',0),
  ('de050000-0000-4000-8000-000000000002','demo-ov','Plotting FGD (cadangan)','HM Informatika Sample',1);

-- fgd_rows
insert into fgd_rows ("plan_id","ours","theirs","order") values
  ('de050000-0000-4000-8000-000000000001','Internal Affairs','Kesekretariatan',0),
  ('de050000-0000-4000-8000-000000000001','External Affairs','Hubungan Luar',1),
  ('de050000-0000-4000-8000-000000000001','Media & Branding','Kominfo',2),
  ('de050000-0000-4000-8000-000000000001','Entrepreneurship','Kewirausahaan',3),
  ('de050000-0000-4000-8000-000000000001','Academic & Research','Keilmuan',4),
  ('de050000-0000-4000-8000-000000000001','Human Resource Development','PSDM',5),
  ('de050000-0000-4000-8000-000000000002','Internal Affairs','Dalam Negeri',0),
  ('de050000-0000-4000-8000-000000000002','External Affairs','Luar Negeri',1),
  ('de050000-0000-4000-8000-000000000002','Media & Branding','Medinfo',2),
  ('de050000-0000-4000-8000-000000000002','Human Resource Development','',3);

-- compare_subjects
insert into compare_subjects ("id","event_id","prospect_id","org_name","order") values
  ('de060000-0000-4000-8000-000000000001','demo-ov','de030000-0000-4000-8000-000000000001','Himpunan Demo',0),
  ('de060000-0000-4000-8000-000000000002','demo-ov','de030000-0000-4000-8000-000000000002','HM Informatika Sample',1);

-- compare_entries
insert into compare_entries ("event_id","subject_id","prospect_id","org_name","section","no","aspect","indicator","plus","minus","order") values
  ('demo-ov','de060000-0000-4000-8000-000000000001','de030000-0000-4000-8000-000000000001','Himpunan Demo','A. ASPEK PELAKSANAAN KEGIATAN','1','Pemetaan Partner FGD','Kesesuaian pasangan departemen','Semua departemen HMSI punya pasangan yang relevan.','Satu departemen digabung karena jumlah orang tidak seimbang.',0),
  ('demo-ov','de060000-0000-4000-8000-000000000001','de030000-0000-4000-8000-000000000001','Himpunan Demo','A. ASPEK PELAKSANAAN KEGIATAN','2','Logistik & Tempat','Kesiapan ruang FGD','Enam ruang terpisah sudah disiapkan.','Kapasitas tiap ruang belum dikonfirmasi.',1),
  ('demo-ov','de060000-0000-4000-8000-000000000001','de030000-0000-4000-8000-000000000001','Himpunan Demo','A. ASPEK PELAKSANAAN KEGIATAN','3','Akses & Transportasi','Jarak tempuh','Bisa ditempuh dengan bus dalam 2 jam.','Perlu izin parkir bus di kampus mereka.',2),
  ('demo-ov','de060000-0000-4000-8000-000000000001','de030000-0000-4000-8000-000000000001','Himpunan Demo','B. ASPEK HIMPUNAN PARTNER','4','Responsivitas','Kecepatan membalas','Membalas di hari yang sama.','',3),
  ('demo-ov','de060000-0000-4000-8000-000000000001','de030000-0000-4000-8000-000000000001','Himpunan Demo','B. ASPEK HIMPUNAN PARTNER','5','Program Kerja','Relevansi untuk benchmarking','Punya program kaderisasi yang ingin kita pelajari.','',4),
  ('demo-ov','de060000-0000-4000-8000-000000000002','de030000-0000-4000-8000-000000000002','HM Informatika Sample','A. ASPEK PELAKSANAAN KEGIATAN','1','Pemetaan Partner FGD','Kesesuaian pasangan departemen','Struktur departemen mirip dengan HMSI.','Belum ada departemen setara HRD.',0),
  ('demo-ov','de060000-0000-4000-8000-000000000002','de030000-0000-4000-8000-000000000002','HM Informatika Sample','A. ASPEK PELAKSANAAN KEGIATAN','2','Logistik & Tempat','Kesiapan ruang FGD','Bisa memakai aula besar.','Hanya satu ruang, FGD jadi paralel di satu tempat.',1),
  ('demo-ov','de060000-0000-4000-8000-000000000002','de030000-0000-4000-8000-000000000002','HM Informatika Sample','A. ASPEK PELAKSANAAN KEGIATAN','3','Akses & Transportasi','Jarak tempuh','Satu kota, cukup 30 menit.','',2),
  ('demo-ov','de060000-0000-4000-8000-000000000002','de030000-0000-4000-8000-000000000002','HM Informatika Sample','B. ASPEK HIMPUNAN PARTNER','4','Responsivitas','Kecepatan membalas','','Balasan butuh 3 sampai 4 hari.',3),
  ('demo-ov','de060000-0000-4000-8000-000000000002','de030000-0000-4000-8000-000000000002','HM Informatika Sample','B. ASPEK HIMPUNAN PARTNER','5','Program Kerja','Relevansi untuk benchmarking','Kuat di program keilmuan.','Program eksternal masih sedikit.',4);

-- broadcasts
insert into broadcasts ("id","title","body","audience","roles","created_by","created_by_name","created_at","updated_at") values
  ('de070000-0000-4000-8000-000000000001','Selamat datang di Mode Demo','Semua data di sini contoh. Silakan coba semua menu: ubah status tugas, geser rundown, isi anggaran. Admin bisa mengembalikan semuanya lewat Reset data demo di Pengaturan.','all','{}'::text[],'u-admin','Admin',(now() - interval '72 hours'),null),
  ('de070000-0000-4000-8000-000000000002','Rapat koordinasi Jumat ini','Rapat koordinasi mingguan pukul 19.00 lewat Zoom. Tiap koordinator divisi siapkan update progres singkat.','role',array['coordinator','staff']::text[],'u-admin','Admin',(now() - interval '26 hours'),null),
  ('de070000-0000-4000-8000-000000000003','Tenggat plotting FGD lewat','Plotting pasangan FGD sudah lewat tenggat. Mohon diselesaikan hari ini dan kabari di kolom komentar tugasnya.','role',array['intern']::text[],'u-admin','Admin',(now() - interval '4 hours'),null);

-- broadcast_recipients
insert into broadcast_recipients ("broadcast_id","user_id","read_at","created_at") values
  ('de070000-0000-4000-8000-000000000001','u-coord',(now() - interval '70 hours'),(now() - interval '72 hours')),
  ('de070000-0000-4000-8000-000000000001','u-staff',(now() - interval '60 hours'),(now() - interval '72 hours')),
  ('de070000-0000-4000-8000-000000000001','u-intern',null,(now() - interval '72 hours')),
  ('de070000-0000-4000-8000-000000000002','u-coord',(now() - interval '20 hours'),(now() - interval '26 hours')),
  ('de070000-0000-4000-8000-000000000002','u-staff',null,(now() - interval '26 hours')),
  ('de070000-0000-4000-8000-000000000003','u-intern',null,(now() - interval '4 hours'));

-- faqs
insert into faqs ("question","answer") values
  ('Apa itu Ormawa Visit?','Ormawa Visit adalah kegiatan kunjungan antar Organisasi Mahasiswa untuk berbagi informasi, benchmarking sistem organisasi dan program kerja, memperluas relasi, serta membuka peluang kolaborasi antar himpunan.'),
  ('Berapa kali Ormawa Visit dalam satu kabinet?','Untuk saat ini minimal 2 kali: satu ke himpunan di luar ITS dan satu ke himpunan dalam ITS. Jumlah ini bisa berubah.'),
  ('Divisi apa saja yang bekerja di Ormawa Visit?','Liaison Officer, Event, Consumption, Operational, dan Creative. Tiap Ormawa Visit bisa punya susunan divisi yang sedikit berbeda.'),
  ('Apa itu FGD (Focus Group Discussion)?','FGD adalah agenda kecil saat hari pelaksanaan yang memasangkan departemen HMSI dengan departemen himpunan partner yang mirip, untuk menjalin relasi serta bertukar insight.'),
  ('Apa itu Creative Corner?','Media untuk peserta menuangkan sisi seninya saat acara. Peserta boleh menulis atau menggambar apa saja selama tidak mengandung SARA. Biasanya berupa papan tulis dengan spidol dan sticky notes.'),
  ('Bagaimana cara update status dan mengisi hasil tugasku?','Buka menu Work Breakdown, cari tugasmu, lalu klik label status untuk mengubahnya. Untuk mengisi hasil, buka tugasnya dan isi bagian Hasil. Hasil berupa link (Google Drive, Docs, foto) sangat disarankan.'),
  ('Peran apa saja yang ada di sistem ini?','Admin/PIC (akses penuh), Koordinator (kelola tugas, rundown, dan Hari-H), Staff dan Intern (mengisi dan memperbarui tugas tanpa menghapus), serta Tamu (hanya melihat).'),
  ('Bagaimana cara fokus ke tugas divisiku saja?','Di Work Breakdown, pakai filter Divisi di toolbar. Centang divisimu untuk menyaring tampilan, atau kosongkan centang untuk melihat semuanya.'),
  ('Bagaimana cara ganti Ormawa Visit yang sedang dilihat?','Gunakan pemilih Ormawa Visit di bagian atas. Semua menu otomatis menampilkan data untuk Ormawa Visit yang kamu pilih saja.'),
  ('Kenapa data di Mode Demo berubah sendiri?','Mode Demo adalah ruang coba-coba. Admin bisa menekan Reset data demo di Pengaturan, dan semua data kembali ke contoh awal dengan tanggal yang disesuaikan ke hari itu.'),
  ('Aku menemukan bug atau punya saran, ke mana?','Sampaikan langsung ke PIC Ormawa Visit. Masukan sangat diharapkan agar sistem terus membaik.');

commit;
