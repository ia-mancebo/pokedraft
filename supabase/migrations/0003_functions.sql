-- Draft Nacional Dobles — RPCs.
-- Todas las escrituras pasan por funciones SECURITY DEFINER con search_path fijo.
-- Los errores de negocio se lanzan con mensajes en español que la UI muestra tal cual.

create or replace function public._clean_name(p_name text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g'));
$$;

create or replace function public._name_key(p_name text)
returns text
language sql
immutable
as $$
  select lower(translate(
    public._clean_name(p_name),
    'áéíóúüñÁÉÍÓÚÜÑ',
    'aeiouunAEIOUUN'
  ));
$$;

create or replace function public._secret_hash(p_secret text)
returns text
language sql
immutable
as $$
  select encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex');
$$;

create or replace function public._log(
  p_league_id uuid,
  p_kind text,
  p_text text,
  p_detail text default null
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.history (league_id, kind, text, detail)
  values (p_league_id, p_kind, p_text, p_detail);
$$;

revoke all on function public._clean_name(text) from public, anon, authenticated;
revoke all on function public._name_key(text) from public, anon, authenticated;
revoke all on function public._secret_hash(text) from public, anon, authenticated;
revoke all on function public._log(uuid, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Invitación y alta
-- ---------------------------------------------------------------------------

create or replace function public.inspect_invite(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_count integer;
begin
  select l.* into v_league
  from public.leagues l
  join public.league_invite_tokens t on t.league_id = l.id
  where t.token = btrim(coalesce(p_token, ''));

  if not found then
    return jsonb_build_object('valid', false);
  end if;

  select count(*) into v_count
  from public.participants
  where league_id = v_league.id;

  return jsonb_build_object(
    'valid', true,
    'league_id', v_league.id,
    'league_name', v_league.name,
    'season', v_league.season,
    'status', v_league.status,
    'participants', v_count,
    'max_participants', v_league.max_participants,
    'min_participants', (select min_participants from public.dataset_meta limit 1)
  );
end;
$$;

create or replace function public.join_draft(p_token text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_name text := public._clean_name(p_name);
  v_key text;
  v_count integer;
  v_participant public.participants%rowtype;
  v_secret text := encode(extensions.gen_random_bytes(16), 'hex');
  v_palette text[] := array[
    '#e04455', '#5ed7e7', '#f2b544', '#8fd06b', '#c58cf0', '#f08a5d',
    '#64a8f0', '#f07fb0', '#b8d24a', '#7ad9b0', '#e8d45c', '#9c9cf0'
  ];
begin
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'El nombre debe tener entre 2 y 100 caracteres.';
  end if;

  select l.* into v_league
  from public.leagues l
  join public.league_invite_tokens t on t.league_id = l.id
  where t.token = btrim(coalesce(p_token, ''))
    and l.status = 'registration'
  for update of l;

  if not found then
    raise exception 'La inscripción está cerrada o el enlace no es válido.';
  end if;

  select count(*) into v_count
  from public.participants
  where league_id = v_league.id;

  if v_count >= v_league.max_participants then
    raise exception 'La liga ya está completa.';
  end if;

  v_key := public._name_key(v_name);
  if exists (
    select 1 from public.participants
    where league_id = v_league.id and name_key = v_key
  ) then
    raise exception 'Ese nombre ya está en uso.';
  end if;

  insert into public.participants (league_id, name, name_key, color)
  values (v_league.id, v_name, v_key, v_palette[(v_count % array_length(v_palette, 1)) + 1])
  returning * into v_participant;

  insert into public.participant_secrets (participant_id, secret_hash)
  values (v_participant.id, public._secret_hash(v_secret));

  perform public._log(
    v_league.id,
    'name',
    v_name || ' se apuntó',
    'Inscripción abierta'
  );

  return jsonb_build_object(
    'league_id', v_league.id,
    'participant_id', v_participant.id,
    'name', v_participant.name,
    'secret', v_secret
  );
exception
  when unique_violation then
    raise exception 'Ese nombre ya está en uso.';
end;
$$;

create or replace function public.rename_participant(
  p_league_id uuid,
  p_participant_id uuid,
  p_secret text,
  p_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_name text := public._clean_name(p_name);
  v_key text := public._name_key(p_name);
begin
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'El nombre debe tener entre 2 y 100 caracteres.';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status <> 'registration' then
    raise exception 'La inscripción está cerrada.';
  end if;

  if not exists (
    select 1
    from public.participants p
    join public.participant_secrets s on s.participant_id = p.id
    where p.id = p_participant_id
      and p.league_id = p_league_id
      and s.secret_hash = public._secret_hash(p_secret)
  ) then
    raise exception 'No se pudo verificar tu identidad.';
  end if;

  update public.participants
  set name = v_name, name_key = v_key
  where id = p_participant_id and league_id = p_league_id;

  perform public._log(p_league_id, 'name', 'Nombre actualizado', v_name);
  return jsonb_build_object('participant_id', p_participant_id, 'name', v_name);
exception
  when unique_violation then
    raise exception 'Ese nombre ya está en uso.';
end;
$$;

create or replace function public.admin_rename_participant(
  p_league_id uuid,
  p_participant_id uuid,
  p_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_name text := public._clean_name(p_name);
  v_key text := public._name_key(p_name);
  v_league public.leagues%rowtype;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede renombrar participantes.'; end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'El nombre debe tener entre 2 y 100 caracteres.';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status <> 'registration' then
    raise exception 'La inscripción está cerrada.';
  end if;

  update public.participants
  set name = v_name, name_key = v_key
  where id = p_participant_id and league_id = p_league_id;

  if not found then raise exception 'El participante no existe.'; end if;

  perform public._log(p_league_id, 'name', 'El admin renombró a un participante', v_name);
  return jsonb_build_object('participant_id', p_participant_id, 'name', v_name);
exception
  when unique_violation then
    raise exception 'Ese nombre ya está en uso.';
end;
$$;

create or replace function public.admin_remove_participant(
  p_league_id uuid,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_name text;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede eliminar participantes.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status <> 'registration' then
    raise exception 'La inscripción está cerrada.';
  end if;

  select name into v_name from public.participants
  where id = p_participant_id and league_id = p_league_id;
  if not found then raise exception 'El participante no existe.'; end if;

  delete from public.participants
  where id = p_participant_id and league_id = p_league_id;

  perform public._log(p_league_id, 'name', 'El admin eliminó a ' || v_name, 'Inscripción');
  return jsonb_build_object('removed', true, 'name', v_name);
end;
$$;

create or replace function public.regenerate_participant_secret(
  p_league_id uuid,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_name text;
  v_secret text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  if not public.is_admin() then raise exception 'Solo el admin puede regenerar secretos.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status = 'archived' then raise exception 'La liga está archivada.'; end if;

  select name into v_name from public.participants
  where id = p_participant_id and league_id = p_league_id;
  if not found then raise exception 'El participante no existe.'; end if;

  insert into public.participant_secrets (participant_id, secret_hash, rotated_at)
  values (p_participant_id, public._secret_hash(v_secret), now())
  on conflict (participant_id) do update
    set secret_hash = excluded.secret_hash,
        rotated_at = excluded.rotated_at;

  perform public._log(p_league_id, 'name', 'Se regeneró el secreto de ' || v_name, 'El secreto anterior deja de valer');
  return jsonb_build_object('participant_id', p_participant_id, 'name', v_name, 'secret', v_secret);
end;
$$;

-- ---------------------------------------------------------------------------
-- Liga
-- ---------------------------------------------------------------------------

create or replace function public.create_league(p_name text, p_season text default null)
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
begin
  if not public.is_admin() then raise exception 'Solo el admin puede crear una liga.'; end if;
  if length(v_name) < 1 or length(v_name) > 100 then
    raise exception 'La liga necesita un nombre de 1 a 100 caracteres.';
  end if;

  if exists (select 1 from public.leagues where status <> 'archived') then
    raise exception 'Ya hay una liga activa. Archívala o reinicia el torneo antes de crear otra.';
  end if;

  select * into v_meta from public.dataset_meta limit 1;
  if not found then raise exception 'Falta el seed del dataset (dataset_meta).'; end if;

  insert into public.leagues (
    name, season, status, phase, paused, rounds, budget, min_spend,
    max_participants, data_version
  ) values (
    v_name, v_season, 'registration', 'normal', false, v_meta.rounds,
    v_meta.budget, v_meta.min_spend, v_meta.max_participants, v_meta.data_version
  ) returning * into v_league;

  insert into public.league_entries (
    league_id, entry_id, name, entry_order, price, types, type_sets,
    is_mega, base_species, aliases, sprite, sprite_approximate
  )
  select
    v_league.id, e.id, e.name, e.entry_order, e.price, e.types, e.type_sets,
    e.is_mega, e.base_species, e.aliases, e.sprite, e.sprite_approximate
  from public.entries e
  order by e.entry_order;

  insert into public.league_invite_tokens (league_id, token)
  values (v_league.id, v_token);

  perform public._log(v_league.id, 'league', 'Liga creada', v_name || coalesce(' · ' || v_season, ''));

  return jsonb_build_object(
    'league_id', v_league.id,
    'name', v_league.name,
    'season', v_league.season,
    'token', v_token
  );
exception
  when unique_violation then
    raise exception 'Ya hay una liga activa.';
end;
$$;

create or replace function public.regenerate_invite_token(p_league_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_token text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  if not public.is_admin() then raise exception 'Solo el admin puede regenerar el enlace.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status <> 'registration' then
    raise exception 'La inscripción está cerrada.';
  end if;

  update public.league_invite_tokens
  set token = v_token, rotated_at = now()
  where league_id = p_league_id;

  perform public._log(p_league_id, 'league', 'Enlace de invitación regenerado', 'El enlace anterior deja de valer');
  return jsonb_build_object('token', v_token);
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
    'rounds', v_league.rounds
  );
end;
$$;

create or replace function public.set_pause(p_league_id uuid, p_paused boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede pausar el draft.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status <> 'draft' then raise exception 'El draft no está en curso.'; end if;

  update public.leagues set paused = p_paused where id = p_league_id;
  perform public._log(
    p_league_id,
    'pause',
    case when p_paused then 'Draft pausado' else 'Draft reanudado' end,
    null
  );

  return jsonb_build_object('paused', p_paused);
end;
$$;

-- ---------------------------------------------------------------------------
-- Picks
-- ---------------------------------------------------------------------------

create or replace function public._rebuild_penalty_queue(p_league_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.penalty_queue
  where league_id = p_league_id
    and consumed_pick_id is null;

  insert into public.penalty_queue (league_id, slot, penalty_round, participant_id)
  with pending as (
    select
      pa.id,
      greatest(
        l.rounds - (
          select count(*)
          from public.picks pk
          where pk.league_id = p_league_id
            and pk.participant_id = pa.id
            and pk.kind in ('normal', 'penalty')
        ),
        0
      ) as missing,
      coalesce(o.pick_number, 100000 + row_number() over (order by pa.created_at, pa.id)) as seed
    from public.participants pa
    join public.leagues l on l.id = pa.league_id
    left join public.league_order o
      on o.league_id = p_league_id
     and o.participant_id = pa.id
     and o.round = 1
    where pa.league_id = p_league_id
  ),
  expanded as (
    select p.id, p.missing, p.seed, gs.r
    from pending p
    cross join lateral generate_series(1, p.missing) as gs(r)
    where p.missing > 0
  ),
  ordered as (
    select
      e.id,
      e.r,
      row_number() over (
        order by e.r,
          case when e.r % 2 = 1 then e.seed else -e.seed end,
          e.id
      ) as slot
    from expanded e
  )
  select p_league_id, o.slot, o.r, o.id
  from ordered o;
end;
$$;

revoke all on function public._rebuild_penalty_queue(uuid) from public, anon, authenticated;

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

  if v_after + v_max_future < v_league.min_spend then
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

create or replace function public.undo_last_pick(p_league_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_pick public.picks%rowtype;
  v_entry_name text;
  v_participant_name text;
  v_total integer;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede deshacer picks.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status = 'archived' then raise exception 'La liga está archivada.'; end if;
  if v_league.status not in ('draft', 'final') then
    raise exception 'El draft no está en curso.';
  end if;

  if exists (
    select 1 from public.picks
    where league_id = p_league_id and kind = 'edit'
  ) then
    raise exception 'Hay equipos editados después del draft. Reinicia el draft para corregir picks.';
  end if;

  select * into v_pick
  from public.picks
  where league_id = p_league_id and kind in ('normal', 'penalty')
  order by created_at desc, id desc
  limit 1;

  if not found then raise exception 'No hay picks que deshacer.'; end if;

  select name into v_entry_name from public.league_entries where id = v_pick.league_entry_id;
  select name into v_participant_name from public.participants where id = v_pick.participant_id;

  delete from public.picks where id = v_pick.id;

  select count(*) into v_total from public.league_order where league_id = p_league_id;

  if v_pick.kind = 'normal' then
    update public.leagues
    set status = 'draft',
        phase = 'normal',
        paused = true,
        current_pick_number = v_pick.pick_number,
        finished_at = null
    where id = p_league_id;
  else
    update public.penalty_queue
    set consumed_pick_id = null
    where league_id = p_league_id and consumed_pick_id = v_pick.id;

    update public.leagues
    set status = 'draft',
        phase = 'penalty',
        paused = true,
        current_pick_number = v_total + 1,
        finished_at = null
    where id = p_league_id;
  end if;

  perform public._log(
    p_league_id,
    'undo',
    'Se deshizo el pick de ' || coalesce(v_entry_name, '—'),
    coalesce(v_participant_name, '—') || ' · ' || v_pick.price || ' pts'
  );

  return jsonb_build_object(
    'undone_pick_id', v_pick.id,
    'entry_name', v_entry_name,
    'participant_name', v_participant_name,
    'kind', v_pick.kind
  );
end;
$$;

create or replace function public.remove_pick(p_league_id uuid, p_pick_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_pick public.picks%rowtype;
  v_entry_name text;
  v_participant_name text;
  v_total integer;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede quitar picks.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status = 'archived' then raise exception 'La liga está archivada.'; end if;
  if v_league.status not in ('draft', 'final') then
    raise exception 'El draft no está en curso.';
  end if;

  if exists (
    select 1 from public.picks
    where league_id = p_league_id and kind = 'edit'
  ) then
    raise exception 'Hay equipos editados después del draft. Reinicia el draft para corregir picks.';
  end if;

  select * into v_pick
  from public.picks
  where id = p_pick_id and league_id = p_league_id and kind in ('normal', 'penalty');
  if not found then raise exception 'Ese pick no existe.'; end if;

  select name into v_entry_name from public.league_entries where id = v_pick.league_entry_id;
  select name into v_participant_name from public.participants where id = v_pick.participant_id;

  delete from public.picks where id = v_pick.id;

  update public.participants
  set penalty_picks = penalty_picks + 1
  where id = v_pick.participant_id and league_id = p_league_id;

  select count(*) into v_total from public.league_order where league_id = p_league_id;

  if v_league.status = 'final' or v_league.phase = 'penalty' then
    perform public._rebuild_penalty_queue(p_league_id);
    update public.leagues
    set status = 'draft',
        phase = 'penalty',
        paused = true,
        current_pick_number = v_total + 1,
        finished_at = null
    where id = p_league_id;
  else
    update public.leagues set paused = true where id = p_league_id;
  end if;

  perform public._log(
    p_league_id,
    'remove',
    'El admin quitó el pick de ' || coalesce(v_entry_name, '—'),
    coalesce(v_participant_name, '—') || ' · ' || v_pick.price || ' pts · deberá reponerlo en penalización'
  );

  return jsonb_build_object(
    'removed_pick_id', v_pick.id,
    'entry_name', v_entry_name,
    'participant_name', v_participant_name,
    'kind', v_pick.kind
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
  if v_spent < v_league.min_spend or v_spent > v_league.budget then
    v_warnings := v_warnings || to_jsonb(
      format('El gasto es %s pts; debe quedar entre %s y %s.', v_spent, v_league.min_spend, v_league.budget)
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

create or replace function public.archive_league(p_league_id uuid, p_force boolean default false)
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
     or t.spent < v_league.min_spend
     or t.spent > v_league.budget;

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

-- ---------------------------------------------------------------------------
-- Reinicios
-- ---------------------------------------------------------------------------

create or replace function public.reset_draft(p_league_id uuid, p_confirmation text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues%rowtype;
  v_count integer;
  v_total integer;
begin
  if not public.is_admin() then raise exception 'Solo el admin puede reiniciar el draft.'; end if;
  if p_confirmation <> 'REINICIAR' then raise exception 'Escribe REINICIAR para confirmar.'; end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then raise exception 'La liga no existe.'; end if;
  if v_league.status not in ('draft', 'final') then
    raise exception 'El draft no está en curso.';
  end if;

  select count(*) into v_count from public.participants where league_id = p_league_id;
  if v_count < 8 then
    raise exception 'Necesitas al menos 8 participantes para reiniciar el draft.';
  end if;

  delete from public.penalty_queue where league_id = p_league_id;
  delete from public.picks where league_id = p_league_id;
  delete from public.league_order where league_id = p_league_id;

  update public.participants set penalty_picks = 0 where league_id = p_league_id;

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
    'reset',
    'Draft reiniciado',
    v_count || ' participantes conservados · orden sorteado de nuevo'
  );

  return jsonb_build_object(
    'participants', v_count,
    'total_picks', v_total,
    'status', 'draft'
  );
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

  v_created := public.create_league(v_league.name, v_league.season);

  return v_created || jsonb_build_object('archived_league_id', p_league_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Permisos de ejecución
-- ---------------------------------------------------------------------------

revoke all on function public.inspect_invite(text) from public;
revoke all on function public.join_draft(text, text) from public;
revoke all on function public.rename_participant(uuid, uuid, text, text) from public;
revoke all on function public.admin_rename_participant(uuid, uuid, text) from public;
revoke all on function public.admin_remove_participant(uuid, uuid) from public;
revoke all on function public.regenerate_participant_secret(uuid, uuid) from public;
revoke all on function public.create_league(text, text) from public;
revoke all on function public.regenerate_invite_token(uuid) from public;
revoke all on function public.start_draft(uuid) from public;
revoke all on function public.set_pause(uuid, boolean) from public;
revoke all on function public.make_pick(uuid, uuid, text, uuid) from public;
revoke all on function public.undo_last_pick(uuid) from public;
revoke all on function public.remove_pick(uuid, uuid) from public;
revoke all on function public.edit_team(uuid, uuid, uuid[]) from public;
revoke all on function public.archive_league(uuid, boolean) from public;
revoke all on function public.reset_draft(uuid, text) from public;
revoke all on function public.reset_tournament(uuid, text) from public;

grant execute on function public.inspect_invite(text) to anon, authenticated;
grant execute on function public.join_draft(text, text) to anon, authenticated;
grant execute on function public.rename_participant(uuid, uuid, text, text) to anon, authenticated;
grant execute on function public.make_pick(uuid, uuid, text, uuid) to anon, authenticated;

grant execute on function public.admin_rename_participant(uuid, uuid, text) to authenticated;
grant execute on function public.admin_remove_participant(uuid, uuid) to authenticated;
grant execute on function public.regenerate_participant_secret(uuid, uuid) to authenticated;
grant execute on function public.create_league(text, text) to authenticated;
grant execute on function public.regenerate_invite_token(uuid) to authenticated;
grant execute on function public.start_draft(uuid) to authenticated;
grant execute on function public.set_pause(uuid, boolean) to authenticated;
grant execute on function public.undo_last_pick(uuid) to authenticated;
grant execute on function public.remove_pick(uuid, uuid) to authenticated;
grant execute on function public.edit_team(uuid, uuid, uuid[]) to authenticated;
grant execute on function public.archive_league(uuid, boolean) to authenticated;
grant execute on function public.reset_draft(uuid, text) to authenticated;
grant execute on function public.reset_tournament(uuid, text) to authenticated;
