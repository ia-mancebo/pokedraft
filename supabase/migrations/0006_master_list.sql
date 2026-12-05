-- Draft Nacional Dobles — lista maestra autoritativa (0006).
-- No editar 0001–0005: esta migración lleva el esquema y los datos existentes
-- al modelo de lista maestra editable. Las RPCs nuevas llegan con el ticket 06.
--
-- Nota: el seed ya genera la lista con Meowth. Esta migración sustituye Mew
-- en bases que ya tenían el dataset anterior; en una base nueva no hace nada.

-- ---------------------------------------------------------------------------
-- 1. Entradas: retirada lógica, timestamps y nombre único entre activas
-- ---------------------------------------------------------------------------

alter table public.entries
  add column if not exists retired_at timestamptz,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- El nombre se puede repetir entre una activa y una retirada; el índice
-- parcial solo protege a las activas. `entry_order` sigue siendo único global
-- y no se reutilizan huecos.
alter table public.entries drop constraint if exists entries_name_key;

create unique index if not exists entries_active_name_key
  on public.entries (lower(name))
  where retired_at is null;

-- ---------------------------------------------------------------------------
-- 2. Presupuesto mínimo opcional
-- ---------------------------------------------------------------------------

alter table public.leagues alter column min_spend drop not null;
alter table public.leagues drop constraint if exists leagues_min_spend_check;
alter table public.leagues
  add constraint leagues_min_spend_check
  check (min_spend is null or (min_spend >= 0 and min_spend <= budget));

alter table public.dataset_meta alter column min_spend drop not null;

-- Nuevos valores por defecto de una liga. `max_participants` y
-- `recommended_max_participants` quedan como información de legado: la app
-- calcula el recomendado con la lista activa y el presupuesto.
update public.dataset_meta
set budget = 100,
    min_spend = null,
    max_participants = 31,
    recommended_max_participants = 31,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- 3. Historial de la lista maestra
-- ---------------------------------------------------------------------------

create table if not exists public.entry_history (
  id bigserial primary key,
  entry_id text not null,
  action text not null
    check (action in ('created', 'updated', 'retired', 'restored', 'deleted')),
  summary text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

create index if not exists entry_history_entry_idx
  on public.entry_history (entry_id, created_at desc);

alter table public.entry_history enable row level security;

drop policy if exists entry_history_admin_read on public.entry_history;
create policy entry_history_admin_read on public.entry_history
  for select to authenticated using (public.is_admin());

revoke all on public.entry_history from anon, authenticated;
grant select on public.entry_history to authenticated;

-- ---------------------------------------------------------------------------
-- 4. RLS de la lista: anon solo ve activas; el admin ve también las retiradas
-- ---------------------------------------------------------------------------

drop policy if exists entries_read on public.entries;
create policy entries_read on public.entries
  for select to anon, authenticated
  using (retired_at is null or public.is_admin());

-- ---------------------------------------------------------------------------
-- 5. Mew → Meowth (corrección puntual, no retirada lógica)
-- ---------------------------------------------------------------------------

do $$
declare
  v_mew public.entries%rowtype;
  v_active_picks integer;
begin
  -- Base nueva: el seed insertará Meowth directamente. Base ya migrada:
  -- nada que hacer.
  if exists (select 1 from public.entries where id = 'meowth') then
    return;
  end if;

  select * into v_mew
  from public.entries
  where id = 'mew'
  for update;

  if not found then
    return;
  end if;

  select count(*) into v_active_picks
  from public.picks pk
  join public.leagues l on l.id = pk.league_id
  join public.league_entries le on le.id = pk.league_entry_id
  where le.entry_id = 'mew'
    and l.status <> 'archived';

  if v_active_picks > 0 then
    raise exception
      'No se puede sustituir Mew por Meowth: hay % picks de Mew en ligas no archivadas. Termina o archiva esas ligas antes de migrar.',
      v_active_picks;
  end if;

  insert into public.entry_history (entry_id, action, summary, detail)
  values (
    'mew',
    'deleted',
    'Mew sustituido por Meowth en el orden 296',
    jsonb_build_object(
      'replaced_by', 'meowth',
      'entry_order', 296,
      'name', v_mew.name,
      'price', v_mew.price,
      'types', v_mew.types
    )
  );

  delete from public.entries where id = 'mew';

  insert into public.entries (
    id, name, entry_order, price, types, is_mega, base_species, aliases,
    sprite, sprite_approximate
  ) values (
    'meowth', 'Meowth', 296, 1, array['Normal']::text[], false, 'Meowth',
    '{}'::text[], 'assets/sprites/meowth.png', false
  );
end;
$$;
