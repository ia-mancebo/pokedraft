-- Draft Nacional Dobles — esquema base.
-- Aplicar con la CLI de Supabase o el SQL editor, en orden 0001 → 0003 y luego seed.sql.

create extension if not exists pgcrypto with schema extensions;

-- Lista maestra (se siembra desde data/pokedex.json).
create table if not exists public.entries (
  id text primary key,
  name text not null unique,
  entry_order integer not null unique,
  price integer not null check (price > 0),
  types text[] not null check (array_length(types, 1) between 1 and 2),
  type_sets jsonb,
  is_mega boolean not null default false,
  base_species text not null,
  aliases text[] not null default '{}',
  sprite text,
  sprite_approximate boolean not null default false
);

-- Metadatos del dataset y reglas por defecto de una liga nueva.
create table if not exists public.dataset_meta (
  singleton boolean primary key default true check (singleton),
  schema_version integer not null,
  data_version text not null,
  product text not null,
  format text not null,
  type_count integer not null,
  entry_count integer not null,
  mega_count integer not null,
  min_participants integer not null,
  max_participants integer not null,
  recommended_max_participants integer not null,
  rounds integer not null,
  budget integer not null,
  min_spend integer not null,
  types jsonb not null,
  updated_at timestamptz not null default now()
);

-- Un administrador es una fila de auth.users. El alta se hace a mano (ticket 10).
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  season text,
  status text not null default 'registration'
    check (status in ('registration', 'draft', 'final', 'archived')),
  phase text not null default 'normal'
    check (phase in ('normal', 'penalty')),
  paused boolean not null default false,
  rounds integer not null check (rounds between 1 and 20),
  budget integer not null check (budget > 0),
  min_spend integer not null check (min_spend >= 0 and min_spend <= budget),
  max_participants integer not null check (max_participants between 1 and 100),
  data_version text not null,
  current_pick_number integer not null default 1 check (current_pick_number >= 1),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  archived_at timestamptz
);

-- Solo puede existir una liga no archivada.
create unique index if not exists leagues_single_active_idx
  on public.leagues ((true))
  where status <> 'archived';

-- Copia congelada de la lista al crear la liga.
create table if not exists public.league_entries (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  entry_id text not null,
  name text not null,
  entry_order integer not null,
  price integer not null check (price > 0),
  types text[] not null,
  type_sets jsonb,
  is_mega boolean not null default false,
  base_species text not null,
  aliases text[] not null default '{}',
  sprite text,
  sprite_approximate boolean not null default false,
  unique (league_id, entry_id),
  unique (league_id, entry_order)
);

create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 100),
  name_key text not null,
  color text not null,
  penalty_picks integer not null default 0 check (penalty_picks >= 0),
  created_at timestamptz not null default now(),
  unique (league_id, name_key)
);

create table if not exists public.participant_secrets (
  participant_id uuid primary key references public.participants (id) on delete cascade,
  secret_hash text not null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);

-- Token de invitación por liga. Solo el admin puede leerlo por RLS.
create table if not exists public.league_invite_tokens (
  league_id uuid primary key references public.leagues (id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);

-- Orden serpiente: una fila por pick normal.
create table if not exists public.league_order (
  league_id uuid not null references public.leagues (id) on delete cascade,
  pick_number integer not null check (pick_number >= 1),
  round integer not null check (round >= 1),
  participant_id uuid not null references public.participants (id) on delete cascade,
  primary key (league_id, pick_number),
  unique (league_id, participant_id, round)
);

create table if not exists public.picks (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  league_entry_id uuid not null references public.league_entries (id) on delete restrict,
  participant_id uuid not null references public.participants (id) on delete cascade,
  pick_number integer,
  round integer,
  kind text not null check (kind in ('normal', 'penalty', 'edit')),
  price integer not null check (price > 0),
  created_by text not null check (created_by in ('participant', 'admin')),
  request_id uuid,
  created_at timestamptz not null default now(),
  check ((kind = 'normal') = (pick_number is not null)),
  check ((kind <> 'edit') = (round is not null)),
  unique (league_id, league_entry_id)
);

create unique index if not exists picks_request_id_idx
  on public.picks (league_id, request_id)
  where request_id is not null;

create unique index if not exists picks_pick_number_idx
  on public.picks (league_id, pick_number)
  where pick_number is not null;

create index if not exists picks_participant_idx
  on public.picks (league_id, participant_id);

-- Cola de la fase de penalización. Las filas consumidas se conservan para poder
-- deshacer el último pick de penalización.
create table if not exists public.penalty_queue (
  id bigserial primary key,
  league_id uuid not null references public.leagues (id) on delete cascade,
  slot integer not null,
  penalty_round integer not null check (penalty_round >= 1),
  participant_id uuid not null references public.participants (id) on delete cascade,
  consumed_pick_id uuid references public.picks (id) on delete set null
);

create index if not exists penalty_queue_pending_idx
  on public.penalty_queue (league_id, slot)
  where consumed_pick_id is null;

create table if not exists public.history (
  id bigserial primary key,
  league_id uuid not null references public.leagues (id) on delete cascade,
  kind text not null,
  text text not null,
  detail text,
  created_at timestamptz not null default now()
);

create index if not exists history_league_idx
  on public.history (league_id, created_at desc);
