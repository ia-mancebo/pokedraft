-- Draft Nacional Dobles — recuperación del secreto de participante.
-- El secreto es bearer: quien lo tiene puede actuar como ese participante.
-- Regenerar un secreto invalida el anterior de inmediato; este RPC solo
-- traduce un secreto válido a la identidad pública que el navegador guarda.

create or replace function public.restore_participant(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_secret text := btrim(coalesce(p_secret, ''));
  v_participant public.participants%rowtype;
  v_league public.leagues%rowtype;
begin
  if length(v_secret) < 16 or length(v_secret) > 128 then
    raise exception 'El secreto no es válido.';
  end if;

  select p.* into v_participant
  from public.participants p
  join public.participant_secrets s on s.participant_id = p.id
  where s.secret_hash = public._secret_hash(v_secret)
  limit 1;

  if not found then
    raise exception 'El secreto no es válido o ha caducado. Pide uno nuevo al admin.';
  end if;

  select * into v_league from public.leagues where id = v_participant.league_id;

  if v_league.status = 'archived' then
    raise exception 'La liga está archivada; puedes consultarla en el archivo.';
  end if;

  return jsonb_build_object(
    'league_id', v_league.id,
    'league_name', v_league.name,
    'league_status', v_league.status,
    'participant_id', v_participant.id,
    'name', v_participant.name
  );
end;
$$;

revoke all on function public.restore_participant(text) from public;
grant execute on function public.restore_participant(text) to anon, authenticated;
