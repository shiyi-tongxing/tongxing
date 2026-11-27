-- ============================================================
-- 同行 · 情侣位置共享 —— Supabase 数据库脚本
-- 使用方法：Supabase 控制台 → SQL Editor → 粘贴全文 → Run
-- 可重复执行（已做容错处理）
-- ============================================================

-- ---------- 0. 扩展与基础函数 ----------
create extension if not exists "pgcrypto";

-- 生成 6 位邀请码（去掉易混淆的 0/O/1/I）
create or replace function public.generate_pairing_code()
returns text language plpgsql volatile as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result text := '';
  i int;
begin
  for i in 1..6 loop
    result := result || substr(chars, (floor(random() * length(chars)) + 1)::int, 1);
  end loop;
  return result;
end;
$$;

-- ---------- 1. 用户资料表 ----------
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  display_name  text not null default '我',
  avatar_emoji  text not null default '❤️',
  pairing_code  text not null unique default public.generate_pairing_code(),
  partner_id    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_profiles_pairing_code on public.profiles(pairing_code);
create index if not exists idx_profiles_partner on public.profiles(partner_id);

-- 新用户注册后自动创建 profile
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', '我')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 判断 role：返回 true 表示 target 是「我的伴侣」或「我自己」
create or replace function public.is_self_or_partner(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select target = auth.uid()
      or exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.partner_id = target
      );
$$;

-- ---------- 2. 实时位置表 ----------
create table if not exists public.locations (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  latitude     double precision not null,
  longitude    double precision not null,
  accuracy     double precision,
  altitude     double precision,
  speed        double precision,
  battery_level integer,
  recorded_at  timestamptz not null default now()
);
create index if not exists idx_locations_user_time on public.locations(user_id, recorded_at desc);

-- ---------- 3. 停留记录表 ----------
create table if not exists public.stays (
  id               bigint generated always as identity primary key,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  latitude         double precision not null,
  longitude        double precision not null,
  place_name       text,
  started_at       timestamptz not null default now(),
  ended_at         timestamptz,
  duration_seconds integer not null default 0,
  is_current       boolean not null default true,
  created_at       timestamptz not null default now()
);
create index if not exists idx_stays_user_current on public.stays(user_id, is_current, started_at desc);

-- ---------- 4. 配对 / 解绑 RPC ----------
-- 用邀请码绑定伴侣（双方都未绑定时才能成功，原子操作）
create or replace function public.pair_with_code(code text)
returns json language plpgsql security definer set search_path = public as $$
declare
  me        uuid := auth.uid();
  target    uuid;
begin
  if me is null then
    raise exception 'NOT_LOGGED_IN';
  end if;

  select id into target
  from public.profiles
  where upper(pairing_code) = upper(trim(code));

  if target is null then
    raise exception 'INVALID_CODE';
  end if;
  if target = me then
    raise exception 'SELF_PAIR';
  end if;
  if exists (select 1 from public.profiles where id = me and partner_id is not null) then
    raise exception 'ALREADY_PAIRED';
  end if;
  if exists (select 1 from public.profiles where id = target and partner_id is not null) then
    raise exception 'TARGET_PAIRED';
  end if;

  update public.profiles set partner_id = target, updated_at = now() where id = me;
  update public.profiles set partner_id = me,    updated_at = now() where id = target;

  return json_build_object('partner_id', target, 'ok', true);
end;
$$;

-- 解除配对
create or replace function public.unpair()
returns void language plpgsql security definer set search_path = public as $$
declare
  me     uuid := auth.uid();
  target uuid;
begin
  select partner_id into target from public.profiles where id = me;
  if target is not null then
    update public.profiles set partner_id = null, updated_at = now() where id = me;
    update public.profiles set partner_id = null, updated_at = now() where id = target;
  end if;
end;
$$;

-- 清理超过 N 天的位置历史（保留停留记录）
create or replace function public.cleanup_old_locations(days_to_keep int default 7)
returns void language sql security definer as $$
  delete from public.locations where recorded_at < now() - make_interval(days => days_to_keep);
$$;

revoke all on function public.pair_with_code(text) from public;
revoke all on function public.unpair() from public;
revoke all on function public.cleanup_old_locations(int) from public;
grant execute on function public.pair_with_code(text) to authenticated;
grant execute on function public.unpair() to authenticated;
grant execute on function public.cleanup_old_locations(int) to authenticated;

-- ---------- 5. 行级安全 RLS ----------
alter table public.profiles  enable row level security;
alter table public.locations enable row level security;
alter table public.stays     enable row level security;

-- profiles：读自己或伴侣；改自己的资料
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_self_or_partner(id));

drop policy if exists "profiles_update" on public.profiles;
create policy "profiles_update" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- locations：读自己或伴侣；只能写自己的；只能删自己的
drop policy if exists "locations_select" on public.locations;
create policy "locations_select" on public.locations
  for select to authenticated
  using (public.is_self_or_partner(user_id));

drop policy if exists "locations_insert" on public.locations;
create policy "locations_insert" on public.locations
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "locations_delete" on public.locations;
create policy "locations_delete" on public.locations
  for delete to authenticated
  using (user_id = auth.uid());

-- stays：读自己或伴侣；写自己的；改自己的；删自己的
drop policy if exists "stays_select" on public.stays;
create policy "stays_select" on public.stays
  for select to authenticated
  using (public.is_self_or_partner(user_id));

drop policy if exists "stays_insert" on public.stays;
create policy "stays_insert" on public.stays
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "stays_update" on public.stays;
create policy "stays_update" on public.stays
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "stays_delete" on public.stays;
create policy "stays_delete" on public.stays
  for delete to authenticated
  using (user_id = auth.uid());

-- ---------- 6. 开启实时订阅 ----------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'locations'
  ) then
    alter publication supabase_realtime add table public.locations;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'stays'
  ) then
    alter publication supabase_realtime add table public.stays;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end $$;

-- 为实时订阅设置 REPLICA IDENTITY（让 UPDATE 事件带旧值）
alter table public.locations replica identity full;
alter table public.stays     replica identity full;

-- ---------- 7. APP 使用统计表（情侣互看常用 APP）----------
create table if not exists public.app_usage (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles(id) on delete cascade,
  package_name   text not null,
  label          text,
  total_minutes  integer not null default 0,
  launch_count   integer not null default 0,
  last_used      timestamptz,
  recorded_at    timestamptz not null default now()
);
create index if not exists idx_app_usage_user on public.app_usage(user_id, total_minutes desc);

alter table public.app_usage enable row level security;

drop policy if exists "app_usage_select" on public.app_usage;
create policy "app_usage_select" on public.app_usage
  for select to authenticated
  using (public.is_self_or_partner(user_id));

drop policy if exists "app_usage_insert" on public.app_usage;
create policy "app_usage_insert" on public.app_usage
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "app_usage_delete" on public.app_usage;
create policy "app_usage_delete" on public.app_usage
  for delete to authenticated
  using (user_id = auth.uid());

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_usage'
  ) then
    alter publication supabase_realtime add table public.app_usage;
  end if;
end $$;

-- ============================================================
-- 完成！接下来：
-- 1. Supabase → Authentication → Providers → 开启 Anonymous Sign-Ins
-- 2. 把 .env.example 复制为 .env，填入 URL 和 anon key
-- ============================================================
