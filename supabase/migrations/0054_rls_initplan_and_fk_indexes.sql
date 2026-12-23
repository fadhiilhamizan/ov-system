-- ============================================================
-- 0054 - RLS dihitung sekali per query, bukan sekali per baris (v1.64.0)
--
-- Jalankan di project PRODUKSI dan DEMO. Aman diulang (idempotent), tidak
-- menghapus data, dan tidak mengubah SIAPA boleh membaca atau menulis apa:
-- isi setiap policy tetap sama, hanya cara Postgres menghitungnya yang berubah.
--
-- Masalahnya. Policy seperti `using (auth.uid() is not null)` atau
-- `with check (auth_role() = 'admin')` memanggil fungsi yang hasilnya SAMA
-- untuk setiap baris dalam satu query (identitas pemanggil tidak berubah di
-- tengah query), tetapi Postgres memanggilnya ulang untuk SETIAP baris. Untuk
-- auth_role(), has_role(), is_anon() dan is_developer() itu berarti satu
-- pembacaan tabel profiles per baris. Advisor Supabase menandai 28 policy
-- (lint "auth_rls_initplan"); fungsi bantu milik kita sendiri tidak ikut
-- ditandai tetapi kenanya sama, dan dipakai di lebih dari 150 tempat.
--
-- Perbaikannya, persis yang dianjurkan dokumentasi Supabase: bungkus panggilan
-- itu dengan `(select ...)`. Postgres lalu menghitungnya SEKALI sebagai
-- "initplan" dan memakai hasilnya untuk semua baris. writable_event(event_id)
-- TIDAK dibungkus, karena argumennya kolom dari baris itu sendiri.
--
-- Caranya umum, bukan 150 baris tulis-ulang: blok di bawah membaca setiap
-- policy di skema public dari pg_policies dan memasang ulang ekspresinya
-- lewat ALTER POLICY (nama, perintah, peran dan sifat permissive/restrictive
-- tidak tersentuh). Panggilan yang sudah terbungkus tampil sebagai
-- "( SELECT auth.uid() AS uid)" di pg_policies dan dilewati, jadi menjalankan
-- ulang tidak membungkus dua kali. Di akhir, blok itu memastikan tidak ada
-- yang tersisa dan GAGAL kalau ada, sehingga "tidak ada error" berarti beres.
--
-- Bagian kedua: index untuk 9 foreign key tanpa index (lint
-- "unindexed_foreign_keys"). Tiga di antaranya (rundown, job_harih, teams
-- per event_id) dibaca di setiap halaman menunya; sisanya mempercepat
-- penghapusan edisi atau akun. Tabel yang belum ada (project demo memakai
-- skema yang lebih sempit) dilewati.
--
-- SATU PENGECUALIAN, dan wajib. Kalau sebuah policy di tabel T berisi subquery
-- yang membaca T sendiri (profiles_update_self membandingkan dengan baris
-- profiles lama; error_log_insert menghitung laporan di error_log), Postgres
-- menerapkan policy BACA milik T pada subquery itu, dan menolak dengan
-- "infinite recursion detected in policy" bila policy baca tersebut juga
-- berisi subquery. Bentuk (select ...) adalah subquery. Jadi policy SELECT
-- (dan ALL) di tabel yang policy-nya membaca dirinya sendiri dibiarkan apa
-- adanya. Saat ini itu hanya profiles_read dan error_log_read, keduanya tabel
-- kecil. npm run db:test menangkap kasus ini; versi pertama migrasi ini gagal
-- di sana dengan tepat error itu.
--
-- Cek setelah menjalankan: query verifikasi di paling bawah harus true semua.
-- ============================================================

begin;

do $fn$
declare
  bare constant text := '(?<!SELECT )(?<![A-Za-z0-9_.])(auth\.uid|auth\.jwt|is_anon|auth_role|has_role|is_developer)\(\)';
  p record;
  q text;
  w text;
  stmt text;
  left_over int;
begin
  for p in
    select pol.tablename, pol.policyname, pol.qual, pol.with_check
      from pg_policies pol
     where pol.schemaname = 'public'
       and (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) ~ bare
       and not (pol.cmd in ('SELECT', 'ALL') and exists (
           select 1 from pg_policies s
            where s.schemaname = 'public' and s.tablename = pol.tablename
              and (coalesce(s.qual, '') || ' ' || coalesce(s.with_check, ''))
                  ~* ('\mfrom\s+(public\.)?' || s.tablename || '\M')))
  loop
    q := regexp_replace(p.qual, bare, '(select \1())', 'g');
    w := regexp_replace(p.with_check, bare, '(select \1())', 'g');
    stmt := format('alter policy %I on public.%I', p.policyname, p.tablename);
    if q is not null then
      stmt := stmt || format(' using (%s)', q);
    end if;
    if w is not null then
      stmt := stmt || format(' with check (%s)', w);
    end if;
    execute stmt;
  end loop;

  select count(*) into left_over
    from pg_policies pol
   where pol.schemaname = 'public'
     and (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) ~ bare
     and not (pol.cmd in ('SELECT', 'ALL') and exists (
           select 1 from pg_policies s
            where s.schemaname = 'public' and s.tablename = pol.tablename
              and (coalesce(s.qual, '') || ' ' || coalesce(s.with_check, ''))
                  ~* ('\mfrom\s+(public\.)?' || s.tablename || '\M')));
  if left_over > 0 then
    raise exception '0054: % policy masih memanggil fungsi identitas per baris', left_over;
  end if;
end $fn$;

do $fn$
declare
  fk text[];
begin
  foreach fk slice 1 in array array[
    ['backups', 'created_by'],
    ['compare_entries', 'prospect_id'],
    ['compare_subjects', 'prospect_id'],
    ['job_harih', 'event_id'],
    ['profiles', 'event_id'],
    ['role_requests', 'decided_by'],
    ['role_requests', 'event_id'],
    ['rundown', 'event_id'],
    ['teams', 'event_id']
  ]
  loop
    if to_regclass('public.' || fk[1]) is not null
       and exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = fk[1] and column_name = fk[2]) then
      execute format('create index if not exists %I on public.%I (%I)',
                     fk[1] || '_' || fk[2] || '_fk_idx', fk[1], fk[2]);
    end if;
  end loop;
end $fn$;

commit;

-- Verifikasi: harus true semua.
select
  (select count(*) from pg_policies pol
    where pol.schemaname = 'public'
      and (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, ''))
          ~ '(?<!SELECT )(?<![A-Za-z0-9_.])(auth\.uid|auth\.jwt|is_anon|auth_role|has_role|is_developer)\(\)'
      and not (pol.cmd in ('SELECT', 'ALL') and exists (
              select 1 from pg_policies s
               where s.schemaname = 'public' and s.tablename = pol.tablename
                 and (coalesce(s.qual, '') || ' ' || coalesce(s.with_check, ''))
                     ~* ('\mfrom\s+(public\.)?' || s.tablename || '\M')))) = 0
    as rls_dihitung_sekali,
  (select count(*) from pg_indexes
    where schemaname = 'public' and indexname like '%\_fk\_idx') >= 1
    as index_fk_terpasang;
