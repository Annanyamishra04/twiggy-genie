-- Phase 6 batch: per-user chat rate limit. Additive; safe to run once on an existing database.
create table public.chat_requests (
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);
create index chat_requests_user_at on public.chat_requests (user_id, at);
alter table public.chat_requests enable row level security; -- no policies: server only
revoke all on public.chat_requests from anon, authenticated;
grant select, insert, delete on public.chat_requests to service_role;

-- Atomic: the advisory lock stops parallel requests from all passing the count.
create function public.take_chat_slot(p_user uuid, p_per_minute int, p_per_day int)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 6));
  delete from public.chat_requests where user_id = p_user and at < now() - interval '1 day';
  if (select count(*) from public.chat_requests where user_id = p_user and at > now() - interval '1 minute') >= p_per_minute
     or (select count(*) from public.chat_requests where user_id = p_user) >= p_per_day then
    return false;
  end if;
  insert into public.chat_requests (user_id) values (p_user);
  return true;
end $$;
revoke all on function public.take_chat_slot(uuid, int, int) from public, anon, authenticated;
grant execute on function public.take_chat_slot(uuid, int, int) to service_role;
