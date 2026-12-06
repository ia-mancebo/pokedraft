-- Draft Nacional Dobles — administración de la liga en inscripción (0008).
-- No editar 0001–0007: esta migración añade renombrar la liga dentro de los
-- ajustes y cancelarla archivándola, sin borrar participantes, picks ni
-- historial. Las dos acciones solo valen durante la inscripción; después, el
-- flujo existente es Reiniciar torneo o Archivar.
--
-- `admin_update_league` sustituye a `admin_update_league_settings` en la app
-- porque actualiza nombre y ajustes en una sola transacción. La RPC antigua se
-- conserva para no romper una app anterior durante un rollback.

create or replace function public.admin_update_league(
  p_league_id uuid,
  p_name text,
  p_budget integer,
  p_min_spend integer,
  p_max_participants integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_name text := public._clean_name(p_name);
  v_budget integer;
  v_min integer;
  v_max integer;
  v_count integer;
  v_recommended integer;
  v_old_name text;
  v_old_budget integer;
  v_old_min integer;
  v_old_max integer;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede cambiar los ajustes de la liga.';
  end if;

  if length(v_name) < 1 or length(v_name) > 100 then
    raise exception 'La liga necesita un nombre de 1 a 100 caracteres.';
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

  v_old_name := v_league.name;
  v_old_budget := v_league.budget;
  v_old_min := v_league.min_spend;
  v_old_max := v_league.max_participants;

  update public.leagues
  set name = v_name,
      budget = v_budget,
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
    'Liga actualizada',
    concat_ws(
      ' · ',
      case when v_old_name <> v_league.name
        then format('Nombre %s → %s', v_old_name, v_league.name) end,
      format('Presupuesto %s → %s', v_old_budget, v_league.budget),
      format(
        'Mínimo %s → %s',
        coalesce(v_old_min::text, 'sin mínimo'),
        coalesce(v_league.min_spend::text, 'sin mínimo')
      ),
      format('Máximo %s → %s', v_old_max, v_league.max_participants)
    )
  );

  return jsonb_build_object(
    'league', to_jsonb(v_league),
    'recommended_max_participants', v_recommended
  );
end;
$$;

create or replace function public.admin_cancel_league(
  p_league_id uuid,
  p_confirmation text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_league public.leagues%rowtype;
  v_participants integer;
  v_picks integer;
begin
  if not public.is_admin() then
    raise exception 'Solo el admin puede cancelar la liga.';
  end if;
  if p_confirmation <> 'CANCELAR' then
    raise exception 'Escribe CANCELAR para confirmar.';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'La liga no existe.';
  end if;
  if v_league.status <> 'registration' then
    raise exception
      'Solo se cancela una liga en inscripción. En draft o final usa Reiniciar torneo o Archivar.';
  end if;

  select count(*) into v_participants
  from public.participants
  where league_id = p_league_id;

  select count(*) into v_picks
  from public.picks
  where league_id = p_league_id;

  update public.leagues
  set status = 'archived',
      archived_at = now(),
      paused = true
  where id = p_league_id
  returning * into v_league;

  perform public._log(
    p_league_id,
    'archive',
    'Liga cancelada en inscripción',
    format('%s participantes · %s picks', v_participants, v_picks)
  );

  return jsonb_build_object(
    'archived', true,
    'league_id', v_league.id,
    'name', v_league.name,
    'participants', v_participants,
    'picks', v_picks
  );
end;
$$;

revoke all on function public.admin_update_league(uuid, text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.admin_cancel_league(uuid, text) from public, anon, authenticated;

grant execute on function public.admin_update_league(uuid, text, integer, integer, integer) to authenticated;
grant execute on function public.admin_cancel_league(uuid, text) to authenticated;

notify pgrst, 'reload schema';
