-- Draft Nacional Dobles — RLS y privilegios.
-- Regla: lectura pública de la liga, escritura solo por RPC. Los secretos y el
-- token de invitación nunca se leen desde el cliente.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admins where user_id = auth.uid()
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

alter table public.entries enable row level security;
alter table public.dataset_meta enable row level security;
alter table public.admins enable row level security;
alter table public.leagues enable row level security;
alter table public.league_entries enable row level security;
alter table public.participants enable row level security;
alter table public.participant_secrets enable row level security;
alter table public.league_invite_tokens enable row level security;
alter table public.league_order enable row level security;
alter table public.picks enable row level security;
alter table public.penalty_queue enable row level security;
alter table public.history enable row level security;

drop policy if exists entries_read on public.entries;
create policy entries_read on public.entries
  for select to anon, authenticated using (true);

drop policy if exists dataset_meta_read on public.dataset_meta;
create policy dataset_meta_read on public.dataset_meta
  for select to anon, authenticated using (true);

drop policy if exists leagues_read on public.leagues;
create policy leagues_read on public.leagues
  for select to anon, authenticated using (true);

drop policy if exists league_entries_read on public.league_entries;
create policy league_entries_read on public.league_entries
  for select to anon, authenticated using (true);

drop policy if exists participants_read on public.participants;
create policy participants_read on public.participants
  for select to anon, authenticated using (true);

drop policy if exists league_order_read on public.league_order;
create policy league_order_read on public.league_order
  for select to anon, authenticated using (true);

drop policy if exists picks_read on public.picks;
create policy picks_read on public.picks
  for select to anon, authenticated using (true);

drop policy if exists penalty_queue_read on public.penalty_queue;
create policy penalty_queue_read on public.penalty_queue
  for select to anon, authenticated using (true);

drop policy if exists history_read on public.history;
create policy history_read on public.history
  for select to anon, authenticated using (true);

-- El admin puede comprobar su propia fila. Sin fila, is_admin() es false y la
-- política no devuelve nada.
drop policy if exists admins_read on public.admins;
create policy admins_read on public.admins
  for select to authenticated using (public.is_admin());

drop policy if exists invite_tokens_admin_read on public.league_invite_tokens;
create policy invite_tokens_admin_read on public.league_invite_tokens
  for select to authenticated using (public.is_admin());

-- participant_secrets se queda sin política: nadie salvo las funciones
-- SECURITY DEFINER puede leerla.

revoke all on public.entries from anon, authenticated;
revoke all on public.dataset_meta from anon, authenticated;
revoke all on public.admins from anon, authenticated;
revoke all on public.leagues from anon, authenticated;
revoke all on public.league_entries from anon, authenticated;
revoke all on public.participants from anon, authenticated;
revoke all on public.participant_secrets from anon, authenticated;
revoke all on public.league_invite_tokens from anon, authenticated;
revoke all on public.league_order from anon, authenticated;
revoke all on public.picks from anon, authenticated;
revoke all on public.penalty_queue from anon, authenticated;
revoke all on public.history from anon, authenticated;

grant select on public.entries to anon, authenticated;
grant select on public.dataset_meta to anon, authenticated;
grant select on public.leagues to anon, authenticated;
grant select on public.league_entries to anon, authenticated;
grant select on public.participants to anon, authenticated;
grant select on public.league_order to anon, authenticated;
grant select on public.picks to anon, authenticated;
grant select on public.penalty_queue to anon, authenticated;
grant select on public.history to anon, authenticated;
grant select on public.admins to authenticated;
grant select on public.league_invite_tokens to authenticated;
