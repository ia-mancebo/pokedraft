# Draft Nacional Dobles

Web estática para organizar un draft participativo de Pokémon con formato
National Dex Doubles: inscripción por enlace, 10 picks por equipo, presupuesto
100 por defecto (mínimo opcional), tope de participantes configurable con una
recomendación calculada y un admin que media. La lista maestra vive en Supabase
y se edita desde `/admin`; la app no simula combates ni analiza coberturas.

- Frontend: HTML + CSS + JavaScript con módulos ES, sin build ni Node.
- Backend: Supabase Free (Postgres, RLS, RPCs y Realtime).
- Datos: la fuente de verdad es `public.entries` en Supabase. El snapshot
  [`data/pokedex.json`](data/pokedex.json) conserva el catálogo de tipos y las
  430 entradas activas (68 Megas) con sprites en [`assets/sprites`](assets/sprites).

## Estructura

```text
index.html            shell de la app
app.js                router, vistas, filtros, favoritos y llamadas RPC
styles.css            tema visual (HUD oscuro, paneles marino, borde cian)
config.js             URL y publishable key de Supabase (rellenar)
config.example.js     plantilla de configuración
data/pokedex.json     catálogo de tipos y snapshot/bootstrap de la lista maestra
assets/sprites/       422 sprites (13 Megas custom aproximadas)
supabase/
  migrations/         0001 esquema · 0002 RLS · 0003 RPCs · 0004 Realtime · 0005 recuperación · 0006 lista maestra · 0007 RPCs de maestra
  seed.sql            bootstrap generado (solo base nueva; no reejecutar en producción)
tools/
  import_master_export.py  principal: regenera data/pokedex.json y seed.sql desde el export del admin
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
6. Entra en `#/admin`, revisa la lista maestra, crea la liga y comparte el
   enlace de invitación.

Si un participante pierde su secreto, el admin puede regenerarlo y compartir el
enlace de recuperación (`#/recover`); el secreto anterior deja de valer.

## La lista maestra

`public.entries` es la fuente de verdad. Se edita desde `#/admin`, en un editor
con pestañas **Maestra** y **Liga**:

- **Maestra**: alta, edición completa (nombre, precio, uno o dos tipos, Mega,
  especie base y sprite por URL), retirada lógica y restauración. El `id` no
  cambia; al renombrar, el nombre anterior queda como alias de búsqueda. Las
  entradas retiradas dejan de mostrarse a `anon` y no se copian a ligas nuevas,
  pero se conservan y no alteran las copias existentes.
- **Liga**: copia creada con la liga. Solo se edita durante la inscripción.
  «Guardar también en la lista maestra» (marcado por defecto) actualiza maestra
  y copia en una sola transacción; desmarcado, solo cambia la copia. «Quitar de
  la liga» es un borrado real con confirmación e historial. En draft, final y
  archivo la pestaña Liga es de solo lectura; la Maestra sigue editable.
- Cada cambio de la maestra deja un registro en `entry_history`, visible solo
  para el admin; el editor muestra los últimos 20. El historial usa `created`,
  `updated`, `retired`, `restored` y `deleted` (este último en la corrección
  puntual de Mew). Las copias de liga guardan su propio historial en `history`.
- Las entradas con `type_sets` (Oricorio) conservan sus cuatro estilos y no
  permiten editar tipos desde la ficha.

## Liga, presupuesto y plazas

Cada liga guarda `name`, `budget`, `min_spend` y `max_participants`. Los valores
iniciales son 100, `null` (sin mínimo) y el máximo recomendado (31 con la lista
actual). El admin los edita al crear la liga y desde la tarjeta «Liga,
presupuesto y plazas» durante la inscripción; al abrir el draft quedan
bloqueados. El nombre y los ajustes se guardan en una sola transacción
(`admin_update_league`), así que un error de capacidad no deja el nombre a
medias.

- `min_spend = null` significa sin mínimo; un 0 se normaliza a `null`. La UI
  dice «sin mínimo», nunca «0 mínimo».
- El máximo recomendado se calcula con la lista activa, el presupuesto y el
  mínimo: deben caber los picks más baratos de todos los equipos y, si hay
  mínimo, los más caros también deben alcanzarlo. Con 100 y sin mínimo son 31
  equipos.
- El admin puede fijar un máximo superior con aviso rojo, pero no por debajo de
  los participantes actuales. Un cambio de presupuesto, precio o baja de entrada
  que deje a los equipos actuales sin capacidad se rechaza; `start_draft`
  revalida la capacidad antes de abrir.

**Cancelar liga** (solo en inscripción) archiva la liga y libera el hueco para
crear otra. Conserva participantes, picks e historial en `/archive`, cierra el
enlace de invitación y pide escribir `CANCELAR`; no se puede restaurar desde la
app. En draft o final el flujo es «Reiniciar torneo» o «Archivar liga». La RPC
es `admin_cancel_league`.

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

La fuente de verdad es `public.entries` en Supabase. `dataset_meta` guarda el
catálogo de tipos y los valores por defecto del dataset (rondas, presupuesto,
mínimo y capacidad recomendada). `data/pokedex.json` solo se usa en la app para
`types` y meta de formato; los precios y las entradas se leen de `entries`.

El botón «Exportar lista maestra (JSON)» descarga activas y retiradas con
`order`, `retiredAt`, `createdAt`, `updatedAt` y, en Oricorio, `typeSets`
etiquetados. Para regenerar el snapshot y el seed desde ese export:

```bash
python tools/import_master_export.py export.json          # escribe ambos
python tools/import_master_export.py export.json --check  # solo comprueba
```

`data/pokedex.json` guarda solo las activas; `supabase/seed.sql` incluye también
las retiradas y su `retired_at`. El seed aborta si `public.entries` ya tiene
filas: la recuperación es base nueva + migraciones + seed. No se debe reejecutar
en producción. El dataset actual tiene 430 entradas (68 Megas); Meowth ocupa el
orden 296 y Mew se eliminó en la corrección de `0006`, registrada en
`entry_history`.

`python tools/build_pokedex.py --check` y
`python tools/build_seed_sql.py --check` validan el pipeline legado desde
`init/lista_pokemon.xlsx`; se conservan para reconstruir el bootstrap, no como
fuente de verdad.

Las ligas copian su lista en `league_entries` al crearse y la congelan al abrir
el draft. Actualizar la lista maestra no altera una liga existente; en una liga
en inscripción, el admin puede ajustar su copia explícitamente.

## Pruebas

- Arnés SQL con PGlite (migraciones, seed, RLS y RPCs de punta a punta):
  `http://127.0.0.1:8765/tests/sql-harness.html`.
- Mock visual de la app (inscripción, draft y final sin Supabase):
  `http://127.0.0.1:8765/tests/mock-app.html?state=draft`.
- Import/export y guarda del seed:
  `python -m unittest discover -s tests -p "test_*.py"`.
- Checklist manual y notas de RLS: [`tests/README.md`](tests/README.md).

## Seguridad

- RLS activo en todas las tablas. Anon solo lee la liga y la lista activa; no
  lee `admins`, `participant_secrets`, `league_invite_tokens` ni
  `entry_history`.
- Todas las escrituras pasan por funciones `SECURITY DEFINER` con
  `search_path` fijo. El cliente nunca escribe tablas directamente.
- El secreto de participante es de 128 bits y se guarda hasheado. El token de
  invitación es de 128 bits y solo lo puede leer el admin.
- La recuperación (`restore_participant`) solo devuelve la identidad si el
  secreto coincide con el hash; al regenerarlo, el anterior deja de valer.
- El admin es un usuario de Supabase Auth; no hay cuentas de participante.

## Documentación

- [`GLOSSARY.md`](GLOSSARY.md): vocabulario del dominio (lista maestra, lista de
  la liga, lista congelada, presupuesto, máximo recomendado).
- [`data/README.md`](data/README.md): contrato del snapshot y del seed.
- [`tests/README.md`](tests/README.md): pruebas automáticas, mock y checklist.
- El mapa de decisiones y los tickets viven en `.scratch/ajustes-liga/` (local,
  no se publica); `.scratch/pokemon-draft/map.md` queda como historial.

## Créditos

Proyecto fan sin ánimo de lucro. Pokémon y los nombres de sus personajes son
marcas de Nintendo, Creatures Inc. y GAME FREAK inc. Sprites de la colección
Gen 5 de [Pokémon Showdown](https://play.pokemonshowdown.com/sprites/gen5/);
las formas custom sin arte oficial están marcadas como aproximadas.
