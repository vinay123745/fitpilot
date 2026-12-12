-- Calros Coach chat history, saved per person so it follows them to a new phone.
--   chat_threads:  one row per conversation (title, a short running summary of older messages)
--   chat_messages: every question and answer
-- People can read, rename and delete only their own chats (row level security). Only the "chat" function (service
-- role) writes messages, so nobody can plant fake answers. Everything is deleted with the account (on delete cascade).

create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New chat' check (char_length(title) between 1 and 80),
  summary text not null default '' check (char_length(summary) <= 4000),   -- what was said before the recent messages
  summarized_upto bigint not null default 0,                               -- last chat_messages.id folded into the summary
  msg_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chat_threads_user on public.chat_threads (user_id, updated_at desc);

create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references public.chat_threads (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 20000),
  note text check (char_length(note) <= 200),          -- "Stopped", "Cut off" and the like
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_thread on public.chat_messages (thread_id, id);
create index if not exists chat_messages_user on public.chat_messages (user_id);

alter table public.chat_threads enable row level security;
alter table public.chat_messages enable row level security;
revoke all on public.chat_threads, public.chat_messages from anon, authenticated;

-- own chats only: read, rename (the title and nothing else) and delete
grant select, delete on public.chat_threads to authenticated;
grant update (title) on public.chat_threads to authenticated;
grant select, delete on public.chat_messages to authenticated;
drop policy if exists "own threads read" on public.chat_threads;
drop policy if exists "own threads rename" on public.chat_threads;
drop policy if exists "own threads delete" on public.chat_threads;
drop policy if exists "own messages read" on public.chat_messages;
drop policy if exists "own messages delete" on public.chat_messages;
create policy "own threads read" on public.chat_threads for select to authenticated using ((select auth.uid()) = user_id);
create policy "own threads rename" on public.chat_threads for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own threads delete" on public.chat_threads for delete to authenticated using ((select auth.uid()) = user_id);
create policy "own messages read" on public.chat_messages for select to authenticated using ((select auth.uid()) = user_id);
create policy "own messages delete" on public.chat_messages for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.chat_threads, public.chat_messages to service_role;

-- "Delete all my chats" in Settings
create or replace function public.delete_my_chats() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  delete from public.chat_threads where user_id = auth.uid();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.delete_my_chats() from public, anon;
grant execute on function public.delete_my_chats() to authenticated;

-- the chat function saves one question and its answer together, and keeps each person to their newest 200 chats
create or replace function public.chat_save(t uuid, uid uuid, q text, a text, a_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare th public.chat_threads; qid bigint; aid bigint;
begin
  select * into th from public.chat_threads where id = t and user_id = uid for update;
  if th.id is null then raise exception 'no such chat' using errcode = 'P0002'; end if;
  insert into public.chat_messages (thread_id, user_id, role, content) values (t, uid, 'user', left(q, 20000)) returning id into qid;
  insert into public.chat_messages (thread_id, user_id, role, content, note) values (t, uid, 'assistant', left(a, 20000), nullif(left(coalesce(a_note, ''), 200), '')) returning id into aid;
  update public.chat_threads set msg_count = msg_count + 2, updated_at = now() where id = t;
  delete from public.chat_threads where user_id = uid and id in (
    select id from public.chat_threads where user_id = uid order by updated_at desc offset 200);
  return jsonb_build_object('q', qid, 'a', aid);
end $$;
revoke all on function public.chat_save(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.chat_save(uuid, uuid, text, text, text) to service_role;
