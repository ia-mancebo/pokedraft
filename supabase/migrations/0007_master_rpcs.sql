-- Draft Nacional Dobles — RPCs de la lista maestra y reglas de capacidad.
-- No editar 0001–0006: esta migración completa el backend del ticket 06 sobre
-- el esquema de 0006. Todas las escrituras pasan por funciones SECURITY DEFINER
-- con search_path fijo y comprobación is_admin().

-- La firma antigua de dos argumentos se sustituye por la nueva con presupuesto
-- y capacidad. Sin este drop, PostgREST podría elegir la sobrecarga antigua.
drop function if exists public.create_league(text, text);

-- ---------------------------------------------------------------------------
-- 1. Helpers de validación
-- ---------------------------------------------------------------------------

create or replace function public._slugify(p_text text)
returns text
language sql
immutable
as $$
  select coalesce(
    nullif(
      trim(both '-' from regexp_replace(
        lower(translate(
          public._clean_name(p_text),
          'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
          'aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC'
        )),
        '[^a-z0-9]+', '-', 'g'
      )),
      ''
    ),
    'entrada'
  );
$$;

create or replace function public._normalize_entry_fields(
  p_name text,
  p_price integer,
  p_types text[],
  p_is_mega boolean,
  p_base_species text,
  p_sprite text,
  p_sprite_approximate boolean,
  p_max_price integer
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_name text := public._clean_name(p_name);
  v_types text[] := coalesce(p_types, '{}'::text[]);
  v_type text;
  v_seen text[] := '{}'::text[];
  v_sprite text := nullif(btrim(coalesce(p_sprite, '')), '');
  v_base text := public._clean_name(p_base_species);
  v_is_mega boolean := coalesce(p_is_mega, false);
  v_length integer;
begin
  if length(v_name) < 1 or length(v_name) > 100 then
    raise exception 'El nombre debe tener entre 1 y 100 caracteres.';
  end if;

  if p_price is null or p_price < 1 or p_price > p_max_price then
    raise exception 'El precio debe estar entre 1 y %.', p_max_price;
  end if;

  v_length := coalesce(array_length(v_types, 1), 0);
  if v_length < 1 or v_length > 2 then
    raise exception 'Cada entrada debe tener uno o dos tipos.';
  end if;

  for i in 1 .. v_length loop
    v_type := btrim(coalesce(v_types[i], ''));
    if v_type = '' then
      raise exception 'Los tipos no pueden estar vacíos.';
    end if;
    if v_type = any(v_seen) then
      raise exception 'No se puede repetir un tipo.';
    end if;
    if not exists (
      select 1
      from public.dataset_meta dm
      cross join lateral jsonb_array_elements(dm.types) t
      where t->>'id' = v_type
    ) then
      raise exception 'El tipo % no existe en el catálogo.', v_type;
    end if;
    v_seen := array_append(v_seen, v_type);
  end loop;
  v_types := v_seen;

  if v_base = '' then
    if v_is_mega then
      raise exception 'Una Mega necesita una especie base.';
    end if;
    v_base := v_name;
  end if;
  if length(v_base) > 100 then
    raise exception 'La especie base no puede superar los 100 caracteres.';
  end if;

  if v_sprite is not null
     and not (
       lower(v_sprite) like 'http://%'
       or lower(v_sprite) like 'https://%'
       or left(v_sprite, 1) = '/'
       or lower(v_sprite) like 'assets/%'
     ) then
    raise exception 'El sprite debe ser una URL http(s) o una ruta relativa.';
  end if;

  return jsonb_build_object(
    'name', v_name,
    'price', p_price,
    'types', to_jsonb(v_types),
    'is_mega', v_is_mega,
    'base_species', v_base,
    'sprite', v_sprite,
    'sprite_approximate', coalesce(p_sprite_approximate, false)
  );
end;
$$;

create or replace function public._assert_master_name_free(
  p_name text,
  p_exclude_id text default null
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_key text := public._name_key(p_name);
begin
  if exists (
    select 1
    from public.entries e
    where e.retired_at is null
      and (p_exclude_id is null or e.id <> p_exclude_id)
      and (
        public._name_key(e.name) = v_key
        or exists (
          select 1
          from unnest(coalesce(e.aliases, '{}'::text[])) a
          where public._name_key(a) = v_key
        )
      )
  ) then
    raise exception 'Ya hay una entrada activa con ese nombre o alias.';
  end if;
end;
$$;

create or replace function public._assert_league_name_free(
  p_league_id uuid,
  p_name text,
  p_exclude_entry_id text default null
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_key text := public._name_key(p_name);
begin
  if exists (
    select 1
    from public.league_entries le
    where le.league_id = p_league_id
      and (p_exclude_entry_id is null or le.entry_id <> p_exclude_entry_id)
      and (
        public._name_key(le.name) = v_key
        or exists (
          select 1
          from unnest(coalesce(le.aliases, '{}'::text[])) a
          where public._name_key(a) = v_key
        )
      )
  ) then
    raise exception 'Ya hay una entrada en esta liga con ese nombre o alias.';
  end if;
end;
$$;

create or replace function public._log_entry(
  p_entry_id text,
  p_action text,
  p_summary text,
  p_detail jsonb default null
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.entry_history (entry_id, action, summary, detail)
  values (p_entry_id, p_action, p_summary, p_detail);
$$;

-- ---------------------------------------------------------------------------
-- 2. Capacidad
-- ---------------------------------------------------------------------------

create or replace function public.recommended_max_participants(
  p_budget integer,
  p_min_spend integer,
  p_rounds integer,
  p_league_id uuid default null
)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_total integer;
  v_max integer;
  v_p integer;
  v_needed integer;
  v_cheapest bigint;
  v_priciest bigint;
begin
  if p_budget is null or p_budget <= 0 or p_rounds is null or p_rounds <= 0 then
    return 0;
  end if;
  if p_min_spend is not null and (p_min_spend < 0 or p_min_spend > p_budget) then
    return 0;
  end if;

  if p_league_id is null then
    select count(*) into v_total
    from public.entries
    where retired_at is null;
  else
    select count(*) into v_total
    from public.league_entries
    where league_id = p_league_id;
  end if;

  v_max := least(100, v_total / p_rounds);
  if v_max < 1 then
    return 0;
  end if;

  -- La factibilidad es decreciente con P: si un tamaño no cabe, tampoco cabe
  -- uno mayor. Se prueba del mayor al menor y se devuelve el primero válido.
  for v_p in reverse v_max..1 loop
    v_needed := v_p * p_rounds;

    if p_league_id is null then
      select coalesce(sum(price), 0) into v_cheapest
      from (
        select price from public.entries
        where retired_at is null
        order by price asc
        limit v_needed
      ) cheapest;

      select coalesce(sum(price), 0) into v_priciest
      from (
        select price from public.entries
        where retired_at is null
        order by price desc
        limit v_needed
      ) priciest;
    else
      select coalesce(sum(price), 0) into v_cheapest
      from (
        select price from public.league_entries
        where league_id = p_league_id
        order by price asc
        limit v_needed
      ) cheapest;

      select coalesce(sum(price), 0) into v_priciest
      from (
        select price from public.league_entries
        where league_id = p_league_id
        order by price desc
        limit v_needed
      ) priciest;
    end if;

    if v_cheapest <= (v_p::bigint * p_budget)
       and (p_min_spend is null or v_priciest >= (v_p::bigint * p_min_spend)) then
      return v_p;
    end if;
  end loop;

  return 0;
end;
$$;

create or replace function public._assert_league_capacity(p_league_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_count integer;
  v_recommended integer;
begin
  select * into v_league from public.leagues where id = p_league_id;
  if not found then
    raise exception 'La liga no existe.';
  end if;

  select count(*) into v_count
  from public.participants
  where league_id = p_league_id;

  v_recommended := public.recommended_max_participants(
    v_league.budget,
    v_league.min_spend,
    v_league.rounds,
    p_league_id
  );

  if v_count > v_recommended then
    raise exception
      'Con % participantes, la lista y el presupuesto actuales no dan capacidad (máximo recomendado: %). Ajusta el presupuesto o la lista antes de continuar.',
      v_count, v_recommended;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Lista maestra
-- ---------------------------------------------------------------------------

create or replace function public.admin_create_entry(
  p_name text,
  p_price integer,
  p_types text[],
  p_is_mega boolean,
  p_base_species text,
  p_sprite text default null,
  p_sprite_approximate boolean default false,
  p_league_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fields jsonb;
  v_name text;
  v_price integer;
  v_types text[];
  v_is_mega boolean;
  v_base text;
  v_sprite text;
  v_sprite_approximate boolean;
  v_id text;
  v_base_id text;
  v_suffix integer := 1;
  v_order integer;
  v_entry public.entries%rowtype;
  v_league public.leagues%rowtype;
  v_copy public.league_entries%rowtype;
  v_copy_order integer;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede crear entradas.';
  end if;

  v_fields := public._normalize_entry_fields(
    p_name, p_price, p_types, p_is_mega, p_base_species,
    p_sprite, p_sprite_approximate, 999
  );
  v_name := v_fields->>'name';
  v_price := (v_fields->>'price')::integer;
  v_types := array(select jsonb_array_elements_text(v_fields->'types'));
  v_is_mega := (v_fields->>'is_mega')::boolean;
  v_base := v_fields->>'base_species';
  v_sprite := v_fields->>'sprite';
  v_sprite_approximate := (v_fields->>'sprite_approximate')::boolean;

  -- Serializa la generación de id/orden y la comprobación de nombres.
  perform pg_advisory_xact_lock(760001);
  perform public._assert_master_name_free(v_name, null);

  v_base_id := public._slugify(v_name);
  v_id := v_base_id;
  while exists (select 1 from public.entries where id = v_id) loop
    v_suffix := v_suffix + 1;
    v_id := v_base_id || '-' || v_suffix;
  end loop;

  select coalesce(max(entry_order), 0) + 1 into v_order
  from public.entries;

  insert into public.entries (
    id, name, entry_order, price, types, is_mega, base_species, aliases,
    sprite, sprite_approximate
  ) values (
    v_id, v_name, v_order, v_price, v_types, v_is_mega, v_base, '{}'::text[],
    v_sprite, v_sprite_approximate
  ) returning * into v_entry;

  perform public._log_entry(
    v_entry.id,
    'created',
    'Entrada creada: ' || v_entry.name,
    jsonb_build_object('name', v_entry.name, 'price', v_entry.price)
  );

  if p_league_id is not null then
    select * into v_league from public.leagues where id = p_league_id for update;
    if not found then
      raise exception 'La liga no existe.';
    end if;
    if v_league.status <> 'registration' then
      raise exception 'La lista de la liga solo se puede editar durante la inscripción.';
    end if;
    if v_price > v_league.budget then
      raise exception 'El precio debe estar entre 1 y % para esta liga.', v_league.budget;
    end if;

    perform public._assert_league_name_free(v_league.id, v_name, null);

    select coalesce(max(entry_order), 0) + 1 into v_copy_order
    from public.league_entries
    where league_id = v_league.id;

    insert into public.league_entries (
      league_id, entry_id, name, entry_order, price, types, type_sets,
      is_mega, base_species, aliases, sprite, sprite_approximate
    ) values (
      v_league.id, v_entry.id, v_entry.name, v_copy_order, v_entry.price,
      v_entry.types, v_entry.type_sets, v_entry.is_mega, v_entry.base_species,
      v_entry.aliases, v_entry.sprite, v_entry.sprite_approximate
    ) returning * into v_copy;

    perform public._log(
      v_league.id,
      'entry',
      'Se añadió ' || v_entry.name || ' a la lista de la liga',
      'Desde la lista maestra'
    );
    perform public._assert_league_capacity(v_league.id);
  end if;

  return jsonb_build_object(
    'entry', to_jsonb(v_entry),
    'league_entry', case
      when v_copy.id is null then 'null'::jsonb
      else to_jsonb(v_copy)
    end
  );
end;
$$;

create or replace function public.admin_update_entry(
  p_entry_id text,
  p_name text,
  p_price integer,
  p_types text[],
  p_is_mega boolean,
  p_base_species text,
  p_sprite text,
  p_sprite_approximate boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fields jsonb;
  v_entry public.entries%rowtype;
  v_name text;
  v_price integer;
  v_types text[];
  v_is_mega boolean;
  v_base text;
  v_sprite text;
  v_sprite_approximate boolean;
  v_aliases text[];
  v_old_key text;
  v_new_key text;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede editar entradas.';
  end if;

  perform pg_advisory_xact_lock(760001);

  select * into v_entry
  from public.entries
  where id = p_entry_id
  for update;
  if not found then
    raise exception 'La entrada no existe.';
  end if;

  v_fields := public._normalize_entry_fields(
    p_name, p_price, p_types, p_is_mega, p_base_species,
    p_sprite, p_sprite_approximate, 999
  );
  v_name := v_fields->>'name';
  v_price := (v_fields->>'price')::integer;
  v_types := array(select jsonb_array_elements_text(v_fields->'types'));
  v_is_mega := (v_fields->>'is_mega')::boolean;
  v_base := v_fields->>'base_species';
  v_sprite := v_fields->>'sprite';
  v_sprite_approximate := (v_fields->>'sprite_approximate')::boolean;

  if v_entry.retired_at is null then
    perform public._assert_master_name_free(v_name, v_entry.id);
  end if;

  v_aliases := coalesce(v_entry.aliases, '{}'::text[]);
  v_old_key := public._name_key(v_entry.name);
  v_new_key := public._name_key(v_name);

  if v_new_key <> v_old_key then
    v_aliases := array(
      select a
      from unnest(v_aliases) a
      where public._name_key(a) <> v_new_key
    );
    if not exists (
      select 1 from unnest(v_aliases) a where public._name_key(a) = v_old_key
    ) then
      v_aliases := array_append(v_aliases, v_entry.name);
    end if;
  end if;

  if v_sprite is distinct from v_entry.sprite then
    v_sprite_approximate := false;
  end if;

  update public.entries
  set name = v_name,
      price = v_price,
      types = v_types,
      is_mega = v_is_mega,
      base_species = v_base,
      aliases = v_aliases,
      sprite = v_sprite,
      sprite_approximate = v_sprite_approximate,
      updated_at = now()
  where id = v_entry.id
  returning * into v_entry;

  perform public._log_entry(
    v_entry.id,
    'updated',
    'Entrada actualizada: ' || v_entry.name,
    jsonb_build_object('name', v_entry.name, 'price', v_entry.price, 'types', v_entry.types)
  );

  return jsonb_build_object('entry', to_jsonb(v_entry));
end;
$$;

create or replace function public.admin_retire_entry(p_entry_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry public.entries%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede retirar entradas.';
  end if;

  select * into v_entry
  from public.entries
  where id = p_entry_id
  for update;
  if not found then
    raise exception 'La entrada no existe.';
  end if;
  if v_entry.retired_at is not null then
    raise exception 'La entrada ya está retirada.';
  end if;

  update public.entries
  set retired_at = now(), updated_at = now()
  where id = v_entry.id
  returning * into v_entry;

  perform public._log_entry(
    v_entry.id,
    'retired',
    'Entrada retirada: ' || v_entry.name,
    jsonb_build_object('name', v_entry.name)
  );

  return jsonb_build_object('entry', to_jsonb(v_entry));
end;
$$;

create or replace function public.admin_restore_entry(p_entry_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry public.entries%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede restaurar entradas.';
  end if;

  perform pg_advisory_xact_lock(760001);

  select * into v_entry
  from public.entries
  where id = p_entry_id
  for update;
  if not found then
    raise exception 'La entrada no existe.';
  end if;
  if v_entry.retired_at is null then
    raise exception 'La entrada no está retirada.';
  end if;

  perform public._assert_master_name_free(v_entry.name, v_entry.id);

  update public.entries
  set retired_at = null, updated_at = now()
  where id = v_entry.id
  returning * into v_entry;

  perform public._log_entry(
    v_entry.id,
    'restored',
    'Entrada restaurada: ' || v_entry.name,
    jsonb_build_object('name', v_entry.name)
  );

  return jsonb_build_object('entry', to_jsonb(v_entry));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Lista de la liga (copia congelada, solo inscripción)
-- ---------------------------------------------------------------------------

create or replace function public.admin_add_league_entry(
  p_league_id uuid,
  p_entry_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_entry public.entries%rowtype;
  v_copy public.league_entries%rowtype;
  v_copy_order integer;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede añadir entradas a la liga.';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'La liga no existe.';
  end if;
  if v_league.status <> 'registration' then
    raise exception 'La lista de la liga solo se puede editar durante la inscripción.';
  end if;

  select * into v_entry from public.entries where id = p_entry_id;
  if not found then
    raise exception 'La entrada no existe en la lista maestra.';
  end if;
  if v_entry.retired_at is not null then
    raise exception 'La entrada está retirada de la lista maestra.';
  end if;
  if exists (
    select 1 from public.league_entries
    where league_id = p_league_id and entry_id = p_entry_id
  ) then
    raise exception 'Esa entrada ya está en la liga.';
  end if;
  if v_entry.price > v_league.budget then
    raise exception 'El precio de la entrada (%) supera el presupuesto de la liga (%).',
      v_entry.price, v_league.budget;
  end if;

  perform public._assert_league_name_free(v_league.id, v_entry.name, null);

  select coalesce(max(entry_order), 0) + 1 into v_copy_order
  from public.league_entries
  where league_id = v_league.id;

  insert into public.league_entries (
    league_id, entry_id, name, entry_order, price, types, type_sets,
    is_mega, base_species, aliases, sprite, sprite_approximate
  ) values (
    v_league.id, v_entry.id, v_entry.name, v_copy_order, v_entry.price,
    v_entry.types, v_entry.type_sets, v_entry.is_mega, v_entry.base_species,
    v_entry.aliases, v_entry.sprite, v_entry.sprite_approximate
  ) returning * into v_copy;

  perform public._log(
    v_league.id,
    'entry',
    'Se añadió ' || v_entry.name || ' a la lista de la liga',
    'Desde la lista maestra'
  );
  perform public._assert_league_capacity(v_league.id);

  return jsonb_build_object('league_entry', to_jsonb(v_copy));
end;
$$;

create or replace function public.admin_update_league_entry(
  p_league_id uuid,
  p_entry_id text,
  p_name text,
  p_price integer,
  p_types text[],
  p_is_mega boolean,
  p_base_species text,
  p_sprite text,
  p_sprite_approximate boolean,
  p_save_to_master boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_copy public.league_entries%rowtype;
  v_master public.entries%rowtype;
  v_fields jsonb;
  v_name text;
  v_price integer;
  v_types text[];
  v_is_mega boolean;
  v_base text;
  v_sprite text;
  v_sprite_approximate boolean;
  v_copy_aliases text[];
  v_master_aliases text[];
  v_old_key text;
  v_new_key text;
  v_max_price integer;
  v_save boolean := coalesce(p_save_to_master, false);
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede editar la lista de la liga.';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'La liga no existe.';
  end if;
  if v_league.status <> 'registration' then
    raise exception 'La lista de la liga solo se puede editar durante la inscripción.';
  end if;

  select * into v_copy
  from public.league_entries
  where league_id = p_league_id and entry_id = p_entry_id
  for update;
  if not found then
    raise exception 'La entrada no está en esta liga.';
  end if;

  v_max_price := case
    when v_save then least(v_league.budget, 999)
    else v_league.budget
  end;

  v_fields := public._normalize_entry_fields(
    p_name, p_price, p_types, p_is_mega, p_base_species,
    p_sprite, p_sprite_approximate, v_max_price
  );
  v_name := v_fields->>'name';
  v_price := (v_fields->>'price')::integer;
  v_types := array(select jsonb_array_elements_text(v_fields->'types'));
  v_is_mega := (v_fields->>'is_mega')::boolean;
  v_base := v_fields->>'base_species';
  v_sprite := v_fields->>'sprite';
  v_sprite_approximate := (v_fields->>'sprite_approximate')::boolean;

  perform public._assert_league_name_free(v_league.id, v_name, p_entry_id);

  v_copy_aliases := coalesce(v_copy.aliases, '{}'::text[]);
  v_old_key := public._name_key(v_copy.name);
  v_new_key := public._name_key(v_name);

  if v_new_key <> v_old_key then
    v_copy_aliases := array(
      select a from unnest(v_copy_aliases) a
      where public._name_key(a) <> v_new_key
    );
    if not exists (
      select 1 from unnest(v_copy_aliases) a where public._name_key(a) = v_old_key
    ) then
      v_copy_aliases := array_append(v_copy_aliases, v_copy.name);
    end if;
  end if;

  if v_sprite is distinct from v_copy.sprite then
    v_sprite_approximate := false;
  end if;

  if v_save then
    select * into v_master
    from public.entries
    where id = p_entry_id
    for update;
    if not found then
      raise exception 'La entrada ya no está en la lista maestra.';
    end if;
    if v_master.retired_at is not null then
      raise exception 'La entrada está retirada de la lista maestra. Restáurala antes de guardar en ambas.';
    end if;

    perform public._assert_master_name_free(v_name, p_entry_id);

    v_master_aliases := coalesce(v_master.aliases, '{}'::text[]);
    v_old_key := public._name_key(v_master.name);
    if v_new_key <> v_old_key then
      v_master_aliases := array(
        select a from unnest(v_master_aliases) a
        where public._name_key(a) <> v_new_key
      );
      if not exists (
        select 1 from unnest(v_master_aliases) a where public._name_key(a) = v_old_key
      ) then
        v_master_aliases := array_append(v_master_aliases, v_master.name);
      end if;
    end if;

    if v_sprite is distinct from v_master.sprite then
      v_sprite_approximate := false;
    end if;

    update public.entries
    set name = v_name,
        price = v_price,
        types = v_types,
        is_mega = v_is_mega,
        base_species = v_base,
        aliases = v_master_aliases,
        sprite = v_sprite,
        sprite_approximate = v_sprite_approximate,
        updated_at = now()
    where id = v_master.id
    returning * into v_master;

    v_copy_aliases := v_master_aliases;

    perform public._log_entry(
      v_master.id,
      'updated',
      'Entrada actualizada: ' || v_master.name,
      jsonb_build_object('name', v_master.name, 'price', v_master.price, 'types', v_master.types)
    );
  end if;

  update public.league_entries
  set name = v_name,
      price = v_price,
      types = v_types,
      is_mega = v_is_mega,
      base_species = v_base,
      aliases = v_copy_aliases,
      sprite = v_sprite,
      sprite_approximate = v_sprite_approximate
  where id = v_copy.id
  returning * into v_copy;

  perform public._log(
    v_league.id,
    'entry',
    'Se actualizó ' || v_copy.name ||
      case when v_save then ' en la liga y en la maestra' else ' en la liga' end,
    'Precio ' || v_copy.price || ' pts'
  );
  perform public._assert_league_capacity(v_league.id);

  return jsonb_build_object(
    'league_entry', to_jsonb(v_copy),
    'entry', case
      when v_master.id is null then 'null'::jsonb
      else to_jsonb(v_master)
    end
  );
end;
$$;

create or replace function public.admin_remove_league_entry(
  p_league_id uuid,
  p_entry_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_copy public.league_entries%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede quitar entradas de la liga.';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'La liga no existe.';
  end if;
  if v_league.status <> 'registration' then
    raise exception 'La lista de la liga solo se puede editar durante la inscripción.';
  end if;

  select * into v_copy
  from public.league_entries
  where league_id = p_league_id and entry_id = p_entry_id
  for update;
  if not found then
    raise exception 'La entrada no está en esta liga.';
  end if;

  if exists (
    select 1 from public.picks where league_entry_id = v_copy.id
  ) then
    raise exception 'No se puede quitar una entrada que ya tiene picks.';
  end if;

  delete from public.league_entries where id = v_copy.id;

  perform public._log(
    v_league.id,
    'entry',
    'Se quitó ' || v_copy.name || ' de la lista de la liga',
    'Solo de la liga'
  );
  perform public._assert_league_capacity(v_league.id);

  return jsonb_build_object('removed', true, 'entry_id', p_entry_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Ajustes de liga y ciclo de vida
-- ---------------------------------------------------------------------------

create or replace function public.admin_update_league_settings(
  p_league_id uuid,
  p_budget integer,
  p_min_spend integer,
  p_max_participants integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_budget integer;
  v_min integer;
  v_max integer;
  v_count integer;
  v_recommended integer;
  v_old_budget integer;
  v_old_min integer;
  v_old_max integer;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede cambiar los ajustes de la liga.';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'La liga no existe.';
  end if;
  if v_league.status <> 'registration' then
    raise exception 'Los ajustes solo se pueden cambiar durante la inscripción.';
  end if;

  v_budget := coalesce(p_budget, v_league.budget);
  if v_budget <= 0 then
    raise exception 'El presupuesto debe ser mayor que 0.';
  end if;

  v_min := nullif(p_min_spend, 0);
  if v_min is not null and (v_min < 0 or v_min > v_budget) then
    raise exception 'El mínimo debe estar entre 0 y el presupuesto (%).', v_budget;
  end if;

  v_max := coalesce(p_max_participants, v_league.max_participants);
  if v_max < 8 or v_max > 100 then
    raise exception 'El máximo de participantes debe estar entre 8 y 100.';
  end if;

  select count(*) into v_count
  from public.participants
  where league_id = p_league_id;
  if v_max < v_count then
    raise exception 'El máximo no puede ser menor que los participantes actuales (%).', v_count;
  end if;

  v_old_budget := v_league.budget;
  v_old_min := v_league.min_spend;
  v_old_max := v_league.max_participants;

  update public.leagues
  set budget = v_budget,
      min_spend = v_min,
      max_participants = v_max
  where id = p_league_id
  returning * into v_league;

  perform public._assert_league_capacity(p_league_id);

  v_recommended := public.recommended_max_participants(
    v_league.budget, v_league.min_spend, v_league.rounds, p_league_id
  );

  perform public._log(
    p_league_id,
    'league',
    'Ajustes de la liga actualizados',
    format(
      'Presupuesto %s → %s · mínimo %s → %s · máximo %s → %s',
      v_old_budget, v_league.budget,
      coalesce(v_old_min::text, 'sin mínimo'), coalesce(v_league.min_spend::text, 'sin mínimo'),
      v_old_max, v_league.max_participants
    )
  );

  return jsonb_build_object(
    'league', to_jsonb(v_league),
    'recommended_max_participants', v_recommended
  );
end;
$$;

create or replace function public.create_league(
  p_name text,
  p_season text default null,
  p_budget integer default null,
  p_min_spend integer default null,
  p_max_participants integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_name text := public._clean_name(p_name);
  v_season text := nullif(public._clean_name(p_season), '');
  v_meta public.dataset_meta%rowtype;
  v_league public.leagues%rowtype;
  v_token text := encode(extensions.gen_random_bytes(16), 'hex');
  v_budget integer;
  v_min integer;
  v_max integer;
  v_recommended integer;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede crear una liga.';
  end if;
  if length(v_name) < 1 or length(v_name) > 100 then
    raise exception 'La liga necesita un nombre de 1 a 100 caracteres.';
  end if;

  if exists (select 1 from public.leagues where status <> 'archived') then
    raise exception 'Ya hay una liga activa. Archívala o reinicia el torneo antes de crear otra.';
  end if;

  select * into v_meta from public.dataset_meta limit 1;
  if not found then
    raise exception 'Falta el seed del dataset (dataset_meta).';
  end if;

  v_budget := coalesce(p_budget, v_meta.budget);
  if v_budget <= 0 then
    raise exception 'El presupuesto debe ser mayor que 0.';
  end if;

  v_min := nullif(p_min_spend, 0);
  if v_min is not null and (v_min < 0 or v_min > v_budget) then
    raise exception 'El mínimo debe estar entre 0 y el presupuesto (%).', v_budget;
  end if;

  v_recommended := public.recommended_max_participants(
    v_budget, v_min, v_meta.rounds, null
  );
  if v_recommended < 8 then
    raise exception
      'La lista activa y el presupuesto no dan capacidad para 8 participantes (máximo recomendado: %).',
      v_recommended;
  end if;

  v_max := coalesce(p_max_participants, v_recommended);
  if v_max < 8 or v_max > 100 then
    raise exception 'El máximo de participantes debe estar entre 8 y 100.';
  end if;

  insert into public.leagues (
    name, season, status, phase, paused, rounds, budget, min_spend,
    max_participants, data_version
  ) values (
    v_name, v_season, 'registration', 'normal', false, v_meta.rounds,
    v_budget, v_min, v_max, v_meta.data_version
  ) returning * into v_league;

  insert into public.league_entries (
    league_id, entry_id, name, entry_order, price, types, type_sets,
    is_mega, base_species, aliases, sprite, sprite_approximate
  )
  select
    v_league.id, e.id, e.name, e.entry_order, e.price, e.types, e.type_sets,
    e.is_mega, e.base_species, e.aliases, e.sprite, e.sprite_approximate
  from public.entries e
  where e.retired_at is null
  order by e.entry_order;

  insert into public.league_invite_tokens (league_id, token)
  values (v_league.id, v_token);

  perform public._log(
    v_league.id,
    'league',
    'Liga creada',
    format(
      '%s · presupuesto %s · mínimo %s · máximo %s',
      v_name, v_budget, coalesce(v_min::text, 'sin mínimo'), v_max
    )
  );

  return jsonb_build_object(
    'league_id', v_league.id,
    'name', v_league.name,
    'season', v_league.season,
    'token', v_token,
    'budget', v_league.budget,
    'min_spend', v_league.min_spend,
    'max_participants', v_league.max_participants,
    'recommended_max_participants', v_recommended
  );
exception
  when unique_violation then
    raise exception 'Ya hay una liga activa.';
end;
$$;

create or replace function public.start_draft(p_league_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_count integer;
  v_total integer;
  v_recommended integer;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede abrir el draft.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status <> 'registration' then
    raise exception 'La liga ya no está en inscripción.';
  end if;

  select count(*) into v_count from public.participants where league_id = p_league_id;
  if v_count < 8 then
    raise exception 'Necesitas al menos 8 participantes para abrir el draft.';
  end if;
  if v_count > v_league.max_participants then
    raise exception 'Hay más participantes que plazas.';
  end if;

  v_recommended := public.recommended_max_participants(
    v_league.budget, v_league.min_spend, v_league.rounds, p_league_id
  );
  if v_count > v_recommended then
    raise exception
      'Con % participantes, la lista y el presupuesto actuales no dan capacidad (máximo recomendado: %). Reduce participantes o ajusta el presupuesto y la lista.',
      v_count, v_recommended;
  end if;

  delete from public.league_order where league_id = p_league_id;

  with base as (
    select id, row_number() over (order by random()) as rn, count(*) over () as n
    from public.participants
    where league_id = p_league_id
  ),
  slots as (
    select gs.r, case when gs.r % 2 = 1 then b.rn else b.n + 1 - b.rn end as pos, b.id
    from base b
    cross join generate_series(1, v_league.rounds) as gs(r)
  )
  insert into public.league_order (league_id, pick_number, round, participant_id)
  select p_league_id, (s.r - 1) * v_count + s.pos, s.r, s.id
  from slots s;

  select count(*) into v_total from public.league_order where league_id = p_league_id;

  update public.leagues
  set status = 'draft',
      phase = 'normal',
      paused = false,
      current_pick_number = 1,
      started_at = now(),
      finished_at = null
  where id = p_league_id;

  perform public._log(
    p_league_id,
    'order',
    'Draft abierto',
    v_count || ' participantes · ' || v_total || ' picks · orden sorteado'
  );

  return jsonb_build_object(
    'participants', v_count,
    'total_picks', v_total,
    'rounds', v_league.rounds,
    'budget', v_league.budget,
    'min_spend', v_league.min_spend,
    'max_participants', v_league.max_participants,
    'recommended_max_participants', v_recommended
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Mínimo opcional en las RPCs de draft existentes
-- ---------------------------------------------------------------------------

create or replace function public.make_pick(
  p_league_id uuid,
  p_league_entry_id uuid,
  p_secret text default null,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_slot public.league_order%rowtype;
  v_queue public.penalty_queue%rowtype;
  v_entry public.league_entries%rowtype;
  v_pick public.picks%rowtype;
  v_existing public.picks%rowtype;
  v_caller uuid;
  v_is_admin boolean;
  v_participant_id uuid;
  v_participant_name text;
  v_kind text;
  v_pick_number integer;
  v_round integer;
  v_count integer;
  v_spent integer;
  v_future integer;
  v_avail integer;
  v_min_future integer;
  v_max_future integer;
  v_after integer;
  v_total integer;
  v_next integer;
begin
  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status = 'archived' then raise exception 'La liga está archivada.'; end if;

  -- Idempotencia antes de comprobar el estado: un reintento tras perder la
  -- respuesta del último pick debe devolver el pick ya guardado, no un error.
  if p_request_id is not null then
    select * into v_existing
    from public.picks
    where league_id = p_league_id and request_id = p_request_id;
    if found then
      return jsonb_build_object(
        'pick_id', v_existing.id,
        'participant_id', v_existing.participant_id,
        'league_entry_id', v_existing.league_entry_id,
        'kind', v_existing.kind,
        'price', v_existing.price,
        'idempotent', true
      );
    end if;
  end if;

  if v_league.status <> 'draft' then raise exception 'El draft no está en curso.'; end if;

  v_is_admin := public.is_admin();

  if v_league.paused and not v_is_admin then
    raise exception 'El draft está pausado.';
  end if;

  if v_league.phase = 'normal' then
    select * into v_slot
    from public.league_order
    where league_id = p_league_id and pick_number = v_league.current_pick_number;
    if not found then
      raise exception 'El draft no tiene un turno válido.';
    end if;
    v_participant_id := v_slot.participant_id;
    v_pick_number := v_slot.pick_number;
    v_round := v_slot.round;
    v_kind := 'normal';
  else
    select * into v_queue
    from public.penalty_queue
    where league_id = p_league_id and consumed_pick_id is null
    order by slot
    limit 1
    for update;
    if not found then
      update public.leagues set status = 'final', finished_at = now()
      where id = p_league_id;
      raise exception 'No quedan picks de penalización pendientes.';
    end if;
    v_participant_id := v_queue.participant_id;
    v_pick_number := null;
    v_round := v_queue.penalty_round;
    v_kind := 'penalty';
  end if;

  if not v_is_admin then
    select p.id into v_caller
    from public.participants p
    join public.participant_secrets s on s.participant_id = p.id
    where p.league_id = p_league_id
      and s.secret_hash = public._secret_hash(p_secret);
    if v_caller is null then
      raise exception 'Secreto de participante no válido.';
    end if;
    if v_caller <> v_participant_id then
      raise exception 'No es tu turno.';
    end if;
  end if;

  select name into v_participant_name
  from public.participants
  where id = v_participant_id and league_id = p_league_id;

  select * into v_entry
  from public.league_entries
  where id = p_league_entry_id and league_id = p_league_id;
  if not found then
    raise exception 'Esa entrada no está en esta liga.';
  end if;

  if exists (
    select 1 from public.picks
    where league_id = p_league_id and league_entry_id = p_league_entry_id
  ) then
    raise exception 'Esa entrada ya no está disponible.';
  end if;

  select count(*), coalesce(sum(price), 0)
  into v_count, v_spent
  from public.picks
  where league_id = p_league_id
    and participant_id = v_participant_id
    and kind in ('normal', 'penalty');

  v_future := v_league.rounds - v_count - 1;
  if v_future < 0 then
    raise exception 'Ese equipo ya tiene sus % picks.', v_league.rounds;
  end if;

  select count(*) into v_avail
  from public.league_entries le
  where le.league_id = p_league_id
    and le.id <> p_league_entry_id
    and not exists (
      select 1 from public.picks pk
      where pk.league_id = p_league_id and pk.league_entry_id = le.id
    );

  if v_avail < v_future then
    raise exception 'No quedan suficientes Pokémon disponibles para completar ese equipo.';
  end if;

  select coalesce(sum(price), 0) into v_min_future
  from (
    select le.price
    from public.league_entries le
    where le.league_id = p_league_id
      and le.id <> p_league_entry_id
      and not exists (
        select 1 from public.picks pk
        where pk.league_id = p_league_id and pk.league_entry_id = le.id
      )
    order by le.price asc
    limit v_future
  ) cheapest;

  select coalesce(sum(price), 0) into v_max_future
  from (
    select le.price
    from public.league_entries le
    where le.league_id = p_league_id
      and le.id <> p_league_entry_id
      and not exists (
        select 1 from public.picks pk
        where pk.league_id = p_league_id and pk.league_entry_id = le.id
      )
    order by le.price desc
    limit v_future
  ) priciest;

  v_after := v_spent + v_entry.price;

  if v_after + v_min_future > v_league.budget then
    raise exception 'Te pasarías del presupuesto: mínimo % pts al cerrar y el máximo es %.',
      v_after + v_min_future, v_league.budget;
  end if;

  if v_league.min_spend is not null
     and v_after + v_max_future < v_league.min_spend then
    raise exception 'No llegarías al mínimo: el máximo posible al cerrar es % pts y necesitas %.',
      v_after + v_max_future, v_league.min_spend;
  end if;

  insert into public.picks (
    league_id, league_entry_id, participant_id, pick_number, round, kind,
    price, created_by, request_id
  ) values (
    p_league_id, p_league_entry_id, v_participant_id, v_pick_number, v_round, v_kind,
    v_entry.price, case when v_is_admin then 'admin' else 'participant' end,
    p_request_id
  ) returning * into v_pick;

  if v_kind = 'normal' then
    v_next := v_league.current_pick_number + 1;
    update public.leagues
    set current_pick_number = v_next
    where id = p_league_id;

    select count(*) into v_total from public.league_order where league_id = p_league_id;

    if v_next > v_total then
      perform public._rebuild_penalty_queue(p_league_id);
      if exists (
        select 1 from public.penalty_queue
        where league_id = p_league_id and consumed_pick_id is null
      ) then
        update public.leagues set phase = 'penalty' where id = p_league_id;
      else
        update public.leagues
        set status = 'final', phase = 'normal', finished_at = now()
        where id = p_league_id;
      end if;
    end if;
  else
    update public.penalty_queue
    set consumed_pick_id = v_pick.id
    where id = v_queue.id;

    if not exists (
      select 1 from public.penalty_queue
      where league_id = p_league_id and consumed_pick_id is null
    ) then
      update public.leagues
      set status = 'final', finished_at = now()
      where id = p_league_id;
    end if;
  end if;

  perform public._log(
    p_league_id,
    'pick',
    v_participant_name || ' eligió a ' || v_entry.name,
    v_entry.price || ' pts · ' ||
      case when v_kind = 'penalty'
        then 'penalización ronda ' || v_round
        else 'pick ' || v_pick_number || ' · ronda ' || v_round
      end ||
      case when v_is_admin then ' · por el admin' else '' end
  );

  return jsonb_build_object(
    'pick_id', v_pick.id,
    'participant_id', v_participant_id,
    'participant_name', v_participant_name,
    'league_entry_id', p_league_entry_id,
    'entry_name', v_entry.name,
    'kind', v_kind,
    'price', v_entry.price
  );
end;
$$;

create or replace function public.edit_team(
  p_league_id uuid,
  p_participant_id uuid,
  p_league_entry_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_ids uuid[] := coalesce(p_league_entry_ids, '{}'::uuid[]);
  v_count integer;
  v_distinct integer;
  v_spent integer;
  v_warnings jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede editar equipos.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status = 'archived' then raise exception 'La liga está archivada.'; end if;
  if v_league.status <> 'final' then
    raise exception 'Solo se editan equipos con el draft cerrado.';
  end if;

  if not exists (
    select 1 from public.participants
    where id = p_participant_id and league_id = p_league_id
  ) then
    raise exception 'El participante no existe.';
  end if;

  select count(*), count(distinct x) into v_count, v_distinct from unnest(v_ids) as x;
  if v_count <> v_distinct then
    raise exception 'El equipo no puede repetir la misma entrada.';
  end if;
  if v_count > v_league.rounds then
    raise exception 'Un equipo no puede tener más de % entradas.', v_league.rounds;
  end if;

  if exists (
    select 1
    from unnest(v_ids) as x(id)
    where not exists (
      select 1 from public.league_entries le
      where le.id = x.id and le.league_id = p_league_id
    )
  ) then
    raise exception 'Alguna entrada no pertenece a esta liga.';
  end if;

  if exists (
    select 1
    from public.picks pk
    join unnest(v_ids) as x(id) on x.id = pk.league_entry_id
    where pk.league_id = p_league_id
      and pk.participant_id <> p_participant_id
  ) then
    raise exception 'Esa entrada ya pertenece a otro equipo.';
  end if;

  delete from public.picks
  where league_id = p_league_id and participant_id = p_participant_id;

  insert into public.picks (
    league_id, league_entry_id, participant_id, kind, price, created_by
  )
  select p_league_id, le.id, p_participant_id, 'edit', le.price, 'admin'
  from public.league_entries le
  join unnest(v_ids) as x(id) on x.id = le.id
  where le.league_id = p_league_id;

  select count(*), coalesce(sum(price), 0)
  into v_count, v_spent
  from public.picks
  where league_id = p_league_id and participant_id = p_participant_id;

  if v_count <> v_league.rounds then
    v_warnings := v_warnings || to_jsonb(
      format('El equipo tiene %s de %s Pokémon.', v_count, v_league.rounds)
    );
  end if;
  if v_spent > v_league.budget
     or (v_league.min_spend is not null and v_spent < v_league.min_spend) then
    v_warnings := v_warnings || to_jsonb(
      format(
        'El gasto es %s pts; debe quedar entre %s y %s.',
        v_spent,
        coalesce(v_league.min_spend::text, 'sin mínimo'),
        v_league.budget
      )
    );
  end if;

  perform public._log(
    p_league_id,
    'edit',
    'El admin editó un equipo',
    (select name from public.participants where id = p_participant_id) ||
      ' · ' || v_count || ' Pokémon · ' || v_spent || ' pts'
  );

  return jsonb_build_object(
    'participant_id', p_participant_id,
    'count', v_count,
    'spent', v_spent,
    'warnings', v_warnings
  );
end;
$$;

create or replace function public.archive_league(
  p_league_id uuid,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_invalid integer;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede archivar la liga.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status = 'archived' then raise exception 'La liga ya está archivada.'; end if;
  if v_league.status <> 'final' then
    raise exception 'Solo se archiva una liga con el draft cerrado.';
  end if;

  select count(*) into v_invalid
  from (
    select pa.id, count(pk.id) as cnt, coalesce(sum(pk.price), 0) as spent
    from public.participants pa
    left join public.picks pk
      on pk.participant_id = pa.id and pk.league_id = pa.league_id
    where pa.league_id = p_league_id
    group by pa.id
  ) t
  where t.cnt <> v_league.rounds
     or t.spent > v_league.budget
     or (v_league.min_spend is not null and t.spent < v_league.min_spend);

  if v_invalid > 0 and not p_force then
    raise exception 'Hay % equipos incompletos o fuera de presupuesto. Confirma el archivado forzado.', v_invalid;
  end if;

  update public.leagues
  set status = 'archived', archived_at = now(), paused = true
  where id = p_league_id;

  perform public._log(
    p_league_id,
    'archive',
    'Liga archivada',
    case when v_invalid > 0 then v_invalid || ' equipos con avisos' else 'Todos los equipos válidos' end
  );

  return jsonb_build_object('archived', true, 'invalid_teams', v_invalid);
end;
$$;

create or replace function public.reset_tournament(p_league_id uuid, p_confirmation text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_created jsonb;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede reiniciar el torneo.'; end if;
  if p_confirmation <> 'REINICIAR' then raise exception 'Escribe REINICIAR para confirmar.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status not in ('registration', 'draft', 'final') then
    raise exception 'La liga ya está archivada.';
  end if;

  update public.leagues
  set status = 'archived', archived_at = now(), paused = true
  where id = p_league_id;

  perform public._log(p_league_id, 'reset', 'Torneo reiniciado', 'La liga se archivó y se abrió una nueva inscripción');

  -- La liga nueva conserva presupuesto, mínimo y tope; el admin puede
  -- cambiarlos en la inscripción.
  v_created := public.create_league(
    v_league.name,
    v_league.season,
    v_league.budget,
    v_league.min_spend,
    v_league.max_participants
  );

  return v_created || jsonb_build_object('archived_league_id', p_league_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Permisos
-- ---------------------------------------------------------------------------

revoke all on function public._slugify(text) from public, anon, authenticated;
revoke all on function public._normalize_entry_fields(text, integer, text[], boolean, text, text, boolean, integer) from public, anon, authenticated;
revoke all on function public._assert_master_name_free(text, text) from public, anon, authenticated;
revoke all on function public._assert_league_name_free(uuid, text, text) from public, anon, authenticated;
revoke all on function public._log_entry(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public._assert_league_capacity(uuid) from public, anon, authenticated;

revoke all on function public.recommended_max_participants(integer, integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.recommended_max_participants(integer, integer, integer, uuid) to authenticated;

revoke all on function public.admin_create_entry(text, integer, text[], boolean, text, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.admin_update_entry(text, text, integer, text[], boolean, text, text, boolean) from public, anon, authenticated;
revoke all on function public.admin_retire_entry(text) from public, anon, authenticated;
revoke all on function public.admin_restore_entry(text) from public, anon, authenticated;
revoke all on function public.admin_add_league_entry(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_update_league_entry(uuid, text, text, integer, text[], boolean, text, text, boolean, boolean) from public, anon, authenticated;
revoke all on function public.admin_remove_league_entry(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_update_league_settings(uuid, integer, integer, integer) from public, anon, authenticated;

grant execute on function public.admin_create_entry(text, integer, text[], boolean, text, text, boolean, uuid) to authenticated;
grant execute on function public.admin_update_entry(text, text, integer, text[], boolean, text, text, boolean) to authenticated;
grant execute on function public.admin_retire_entry(text) to authenticated;
grant execute on function public.admin_restore_entry(text) to authenticated;
grant execute on function public.admin_add_league_entry(uuid, text) to authenticated;
grant execute on function public.admin_update_league_entry(uuid, text, text, integer, text[], boolean, text, text, boolean, boolean) to authenticated;
grant execute on function public.admin_remove_league_entry(uuid, text) to authenticated;
grant execute on function public.admin_update_league_settings(uuid, integer, integer, integer) to authenticated;

revoke all on function public.create_league(text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.create_league(text, text, integer, integer, integer) to authenticated;

-- PostgREST debe recargar la firma nueva de create_league y las RPCs de maestra.
notify pgrst, 'reload schema';
