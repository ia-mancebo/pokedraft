# Draft Nacional Dobles

Web estática para organizar un draft participativo de Pokémon con formato
National Dex Doubles: inscripción por enlace, 10 picks por equipo, presupuesto
100 por defecto (mínimo opcional) y un admin que media. La app no simula combates
ni analiza coberturas.

- Frontend: HTML + CSS + JavaScript con módulos ES, sin build ni Node.
- Backend: Supabase Free (Postgres, RLS, RPCs y Realtime).
- Datos: [`data/pokedex.json`](data/pokedex.json) con 430 entradas, 68 Megas y
  sprites en [`assets/sprites`](assets/sprites).

## Estructura

```text
index.html            shell de la app
app.js                router, vistas, filtros, favoritos y llamadas RPC
styles.css            tema visual (HUD oscuro, paneles marino, borde cian)
config.js             URL y publishable key de Supabase (rellenar)
config.example.js     plantilla de configuración
data/pokedex.json     catálogo de tipos y snapshot de la lista maestra
assets/sprites/       422 sprites (13 Megas custom aproximadas)
supabase/
  migrations/         0001 esquema · 0002 RLS · 0003 RPCs · 0004 Realtime · 0005 recuperación · 0006 lista maestra · 0007 RPCs de maestra
  seed.sql            seed generado de entries + dataset_meta
tools/
  import_master_export.py  genera data/pokedex.json y seed.sql desde el export del admin
  build_pokedex.py    legado/bootstrap: genera/valida data/pokedex.json desde la xlsx
  build_seed_sql.py   legado/bootstrap: genera/valida supabase/seed.sql
tests/                arnés SQL (PGlite), mock de UI y checklist
```

## Probar en local

```bash
python -m http.server 8765
```

Abre `http://127.0.0.1:8765/` (no uses `file://`). Sin Supabase configurado la
app muestra la pantalla de configuración y la vista de formato; la lista no se
puede jugar hasta conectar el proyecto.

## Poner Supabase en marcha

1. Crea un proyecto en Supabase Free.
2. Aplica las migraciones en orden desde el SQL editor o la CLI:

   ```text
   supabase/migrations/0001_schema.sql
   supabase/migrations/0002_rls.sql
   supabase/migrations/0003_functions.sql
   supabase/migrations/0004_realtime.sql
   supabase/migrations/0005_recovery.sql
   supabase/migrations/0006_master_list.sql
   supabase/migrations/0007_master_rpcs.sql
   supabase/seed.sql
   ```

3. Crea el usuario del admin en **Authentication → Users** (email y contraseña
   de al menos 12 caracteres). Confirma el email y desactiva el registro
   público.
4. Añade su `user_id` a `admins`:

   ```sql
   insert into public.admins (user_id)
   select id from auth.users where email = 'admin@example.com';
   ```

5. Copia `config.example.js` a `config.js` y rellena `supabaseUrl` y
   `supabaseAnonKey` con la URL y la publishable/anon key del proyecto. Si
   quieres entrar escribiendo `admin` además del email, rellena también
   `adminEmail`. La publishable key es pública; **nunca** pongas la
   secret/service_role key en el frontend ni en el repo.
6. Entra en `#/admin`, crea la liga y comparte el enlace de invitación.

Si un participante pierde su secreto, el admin puede regenerarlo y compartir el
enlace de recuperación (`#/recover`); el secreto anterior deja de valer.

## Despliegue

- App: https://ia-mancebo.github.io/pokedraft/
- Repo: https://github.com/ia-mancebo/pokedraft
- GitHub Pages publica solo la app mediante `.github/workflows/pages.yml`;
  `tests/`, `init/`, `docs/` y `.scratch/` no se publican.
- El repo conserva además `supabase/`, `tests/` y `tools/` como respaldo;
  Pages no los sirve (sus rutas responden 404).
- `.github/workflows/keepalive.yml` consulta la lista los lunes y jueves para
  que Supabase Free no se pause por inactividad.
- En Supabase, configura **Authentication → URL Configuration** con la URL de
  Pages como Site URL y añade `https://ia-mancebo.github.io/pokedraft/**` a las
  Redirect URLs (además de `http://127.0.0.1:8765/**` para local).

## Datos

La fuente de verdad es `public.entries` en Supabase. El admin edita la lista
desde `/admin` y puede exportarla como JSON. Para regenerar los ficheros de
bootstrap desde un export:

```bash
python tools/import_master_export.py export.json          # escribe ambos
python tools/import_master_export.py export.json --check  # solo comprueba
```

`python tools/build_pokedex.py --check` y `python tools/build_seed_sql.py
--check` validan el pipeline legado desde `init/lista_pokemon.xlsx`; se
conservan para reconstruir el bootstrap, no como fuente de verdad. El seed
aborta si `public.entries` ya tiene filas: la recuperación es base nueva +
migraciones + seed.

Las ligas congelan su copia en `league_entries` al crearse. Actualizar la lista
maestra entre temporadas no altera una liga existente.

## Pruebas

- Arnés SQL con PGlite (migraciones, seed, RLS y RPCs de punta a punta):
  `http://127.0.0.1:8765/tests/sql-harness.html`.
- Mock visual de la app (inscripción, draft y final sin Supabase):
  `http://127.0.0.1:8765/tests/mock-app.html?state=draft`.
- Checklist manual y notas de RLS: [`tests/README.md`](tests/README.md).

## Seguridad

- RLS activo en todas las tablas. Anon solo lee la liga y la lista; no lee
  `admins`, `participant_secrets` ni `league_invite_tokens`.
- Todas las escrituras pasan por funciones `SECURITY DEFINER` con
  `search_path` fijo. El cliente nunca escribe tablas directamente.
- El secreto de participante es de 128 bits y se guarda hasheado. El token de
  invitación es de 128 bits y solo lo puede leer el admin.
- La recuperación (`restore_participant`) solo devuelve la identidad si el
  secreto coincide con el hash; al regenerarlo, el anterior deja de valer.
- El admin es un usuario de Supabase Auth; no hay cuentas de participante.

## Créditos

Proyecto fan sin ánimo de lucro. Pokémon y los nombres de sus personajes son
marcas de Nintendo, Creatures Inc. y GAME FREAK inc. Sprites de la colección
Gen 5 de [Pokémon Showdown](https://play.pokemonshowdown.com/sprites/gen5/);
las formas custom sin arte oficial están marcadas como aproximadas.
