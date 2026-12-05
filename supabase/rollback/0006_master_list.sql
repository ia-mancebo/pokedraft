-- Draft Nacional Dobles — vuelta atrás de 0006 (lista maestra autoritativa).
--
-- SOLO PARA EMERGENCIA Y SOLO ANTES DEL GO-LIVE. Este script deshace el
-- esquema y los datos de 0006: elimina Meowth, restaura Mew, borra el
-- historial y devuelve los valores 120/100/38 del dataset anterior.
--
-- Requisitos:
--   1. La app tiene que estar revertida al commit anterior (ver README.md).
--   2. No puede existir ninguna liga real: el guard de abajo aborta si hay
--      una liga que no sea una de las dos Pachanguita de prueba. Si ya has
--      creado la liga real, bórrala antes (debe estar vacía) o no ejecutes
--      este script.
--   3. Ejecuta después `0007_create_league_compat.sql` o el reverse completo
--      de 0007 descrito en README.md. Las funciones de 0007 usan columnas que
--      este script elimina y fallarían al invocarse.
--
-- Todo va en una transacción: si algo falla, no se aplica nada.

begin;

-- ---------------------------------------------------------------------------
-- 0. Guardas
-- ---------------------------------------------------------------------------

do $$
declare
  v_test_ids uuid[] := array[
    '79c66984-efb7-4e16-a448-7622a788c11f',
    'a7347bb6-c63e-4d8d-a113-8dd08f131bf0'
  ];
  v_other integer;
  v_mew_picks integer;
  v_dupes integer;
begin
  select count(*) into v_other
  from public.leagues
  where not (id = any (v_test_ids));

  if v_other > 0 then
    raise exception
      'Hay % liga(s) que no son las de prueba. Bórralas antes de revertir 0006 o no ejecutes este script.',
      v_other;
  end if;

  select count(*) into v_mew_picks
  from public.picks pk
  join public.league_entries le on le.id = pk.league_entry_id
  where le.entry_id = 'meowth';

  if v_mew_picks > 0 then
    raise exception
      'Hay % pick(s) de Meowth. Archiva o borra esas ligas antes de revertir.',
      v_mew_picks;
  end if;

  select count(*) into v_dupes
  from (
    select lower(name) as name_key
    from public.entries
    group by lower(name)
    having count(*) > 1
  ) duplicated;

  if v_dupes > 0 then
    raise exception
      'Hay % nombre(s) duplicado(s). El constraint unique(name) de 0001 no se puede restaurar hasta resolverlos.',
      v_dupes;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Mew vuelve al orden 296; Meowth desaparece
-- ---------------------------------------------------------------------------

delete from public.entries where id = 'meowth';

insert into public.entries (
  id, name, entry_order, price, types, is_mega, base_species, aliases,
  sprite, sprite_approximate
) values (
  'mew', 'Mew', 296, 1, array['Psychic']::text[], false, 'Mew',
  '{}'::text[], 'assets/sprites/mew.png', false
);

-- ---------------------------------------------------------------------------
-- 2. RLS de la lista: vuelve a ser pública para todos
-- ---------------------------------------------------------------------------

drop policy if exists entries_read on public.entries;
create policy entries_read on public.entries
  for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- 3. Presupuesto mínimo obligatorio y valores del dataset anterior
-- ---------------------------------------------------------------------------

update public.dataset_meta
set budget = 120,
    min_spend = 100,
    max_participants = 38,
    recommended_max_participants = 38,
    updated_at = now();

-- Las dos ligas de prueba tenían 120/100/38. Si ya no queda ninguna, el
-- update no hace nada.
update public.leagues
set budget = 120,
    min_spend = 100,
    max_participants = 38;

alter table public.dataset_meta alter column min_spend set not null;
alter table public.leagues alter column min_spend set not null;

alter table public.leagues drop constraint if exists leagues_min_spend_check;
alter table public.leagues
  add constraint leagues_min_spend_check
  check (min_spend >= 0 and min_spend <= budget);

-- ---------------------------------------------------------------------------
-- 4. Fuera el historial de la lista maestra
-- ---------------------------------------------------------------------------

drop table if exists public.entry_history;

-- ---------------------------------------------------------------------------
-- 5. Nombre único global y columnas nuevas fuera
-- ---------------------------------------------------------------------------

drop index if exists public.entries_active_name_key;

alter table public.entries drop constraint if exists entries_name_key;
alter table public.entries add constraint entries_name_key unique (name);

alter table public.entries
  drop column if exists updated_at,
  drop column if exists created_at,
  drop column if exists retired_at;

commit;
