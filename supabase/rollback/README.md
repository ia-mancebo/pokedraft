# Vuelta atrás del go-live

Estos scripts son de emergencia y **no forman parte del bootstrap**. No se
aplican en una instalación normal ni se reejecutan sobre producción una vez
creada la liga real.

El estado de partida es `main` en `b92cdc9`, con `0006` y `0007` aplicadas y
verificadas. El backup legible del día del go-live está en
`.scratch/ajustes-liga/backup/2026-12-05-pre-golive/` (local, no versionado).

## Ventana de rollback

Hay dos momentos distintos:

- **Antes de crear la liga real.** Se puede deshacer todo: volver a la app
  anterior, restaurar Mew y el esquema 120/100/38. Es la ventana en la que se
  ejecutan los scripts de esta carpeta.
- **Después de crear la liga real.** No se deshace el esquema: la liga ya usa
  `min_spend` nullable, `entry_history` y Meowth. Si falla la app, se arregla
  hacia delante con un commit de corrección; si hace falta, se revierte solo
  `app.js`/`styles.css`, nunca las columnas ni los datos.

## Deshacer antes de la liga real

1. Confirma que no queda ninguna liga que no sea una de las dos `Pachanguita`
   de prueba. El script aborta si encuentra otra, para no borrar datos reales.
2. Ejecuta `0006_master_list.sql`. Dentro de una transacción:
   - restaura Mew en el 296 y elimina Meowth;
   - devuelve la política pública de `entries`;
   - vuelve a `min_spend` obligatorio y a 120/100/38;
   - borra `entry_history`;
   - restaura `unique(name)` y elimina `retired_at`, `created_at` y
     `updated_at`.
3. Elimina la firma nueva de `create_league` y recupera las funciones antiguas:
   ```sql
   drop function if exists public.create_league(text, text, integer, integer, integer);
   ```
   Después pega y ejecuta `supabase/migrations/0003_functions.sql` completo.
   Restaura `create_league(text, text)` y las versiones antiguas de
   `start_draft`, `make_pick`, `edit_team`, `archive_league` y
   `reset_tournament`. Es imprescindible borrar antes la firma de cinco
   argumentos: con las dos, una llamada de dos argumentos es ambigua
   (`function public.create_league(unknown, unknown) is not unique`).
4. Elimina las funciones que solo existen en 0007:
   ```sql
   drop function if exists public._slugify(text);
   drop function if exists public._normalize_entry_fields(text, integer, text[], boolean, text, text, boolean, integer);
   drop function if exists public._assert_master_name_free(text, text);
   drop function if exists public._assert_league_name_free(uuid, text, text);
   drop function if exists public._log_entry(text, text, text, jsonb);
   drop function if exists public.recommended_max_participants(integer, integer, integer, uuid);
   drop function if exists public._assert_league_capacity(uuid);
   drop function if exists public.admin_create_entry(text, integer, text[], boolean, text, text, boolean, uuid);
   drop function if exists public.admin_update_entry(text, text, integer, text[], boolean, text, text, boolean);
   drop function if exists public.admin_retire_entry(text);
   drop function if exists public.admin_restore_entry(text);
   drop function if exists public.admin_add_league_entry(uuid, text);
   drop function if exists public.admin_update_league_entry(uuid, text, text, integer, text[], boolean, text, text, boolean, boolean);
   drop function if exists public.admin_remove_league_entry(uuid, text);
   drop function if exists public.admin_update_league_settings(uuid, integer, integer, integer);
   ```
5. Publica la app anterior:
   ```bash
   git checkout origin/main -- app.js styles.css
   git commit -m "Revierte la app al despliegue anterior"
   git push origin main
   ```
6. Verifica:
   ```sql
   select id, name, entry_order from public.entries where entry_order = 296; -- mew / Mew / 296
   select count(*) from public.entries;                                      -- 430
   select min_spend from public.dataset_meta;                                -- 100
   select to_regclass('public.entry_history');                               -- null
   select column_name from information_schema.columns
    where table_name = 'entries'
      and column_name in ('retired_at', 'created_at', 'updated_at');         -- 0 filas
   select proname, pg_get_function_identity_arguments(oid)
     from pg_proc where proname = 'create_league';                           -- solo (text, text)
   ```

El reverse de 0006 y el de 0007 se han probado juntos en PGlite: restauran Mew
en el 296, dejan 430 entradas activas, devuelven 120/100/38 y permiten crear
una liga con la app antigua y sus 430 copias.

## Restaurar la lista maestra

El backup `lista-maestra-2026-12-05.json` usa el formato del botón «Exportar
lista maestra (JSON)». Se valida con:

```bash
python tools/import_master_export.py \
  .scratch/ajustes-liga/backup/2026-12-05-pre-golive/lista-maestra-2026-12-05.json \
  --check
```

No se aplica el seed sobre producción: la recuperación completa es base nueva
+ migraciones + seed. La lista también está versionada en `data/pokedex.json` y
`supabase/seed.sql` en el commit `b92cdc9`.
