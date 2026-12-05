-- Realtime: la app recarga la liga ante cualquier cambio relevante.
-- Si la publicación no existe (por ejemplo, un Postgres local sin Supabase),
-- la migración no falla.

-- Con REPLICA IDENTITY FULL, los DELETE llegan con league_id y el filtro por
-- liga funciona también al deshacer o quitar un pick.
alter table public.leagues replica identity full;
alter table public.participants replica identity full;
alter table public.picks replica identity full;
alter table public.history replica identity full;
alter table public.league_order replica identity full;
alter table public.penalty_queue replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      execute 'alter publication supabase_realtime add table
        public.leagues,
        public.participants,
        public.picks,
        public.history,
        public.league_order,
        public.penalty_queue';
    exception
      when duplicate_object then null;
    end;
  end if;
end;
$$;
