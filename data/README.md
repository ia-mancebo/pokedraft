# Datos de la app

`data/pokedex.json` es el catálogo de tipos y el snapshot/bootstrap de la lista
maestra. La fuente de verdad es la tabla `public.entries` en Supabase: la app
solo usa el JSON para `types` y meta de formato; los precios y las entradas se
leen de la base de datos. El JSON se conserva como snapshot reproducible de las
activas y punto de partida para una base nueva. El export de `/admin` es el
respaldo completo (activas y retiradas); `supabase/seed.sql` incluye también las
retiradas y el JSON guarda solo las activas.
Contiene solo datos de la lista: no hay liga, participantes, picks,
tokens ni estado de demo.
El `data.js` del prototipo (`.scratch/pokemon-draft/prototypes/draft-ui/`) es
solo para la demo y no debe importarse en la app.

## Archivos

| Archivo | Papel |
| --- | --- |
| `data/pokedex.json` | Catálogo de tipos y snapshot/bootstrap de las entradas activas. |
| `supabase/seed.sql` | Bootstrap de `entries` + `dataset_meta`; incluye retiradas y aborta si la tabla ya tiene filas. |
| `assets/sprites/*.png` | 422 sprites únicos para las 430 entradas. |
| `tools/import_master_export.py` | Principal: regenera el JSON y el seed desde el export de `/admin`. |
| `tools/build_pokedex.py` | Legado/bootstrap: genera y valida el JSON desde la xlsx. |
| `init/lista_pokemon.xlsx` | Legado: hoja original de orden, nombres y precios; solo para reconstruir el bootstrap. |
| `.scratch/pokemon-draft/research/pokemon-types.json` | Nombres canónicos, tipos, Megas y especies base del ticket 03. |

## Contrato

### `meta`

| Campo | Tipo | Valor |
| --- | --- | --- |
| `schemaVersion` | entero | `1`; cambia si cambia la estructura. |
| `dataVersion` | texto | `2026-12-05`; cambia si cambia la lista. |
| `product` | texto | `Draft Nacional Dobles`. |
| `format` | texto | `National Dex Doubles`. |
| `source` | texto | Origen histórico del snapshot (`init/lista_pokemon.xlsx`); no es la fuente de verdad. |
| `spriteSource` | texto | Origen de los sprites. |
| `entryCount` | entero | `430`. |
| `megaCount` | entero | `68`. |
| `typeCount` | entero | `18`. |
| `minParticipants` | entero | `8`. |
| `maxParticipants` | entero | `31`, calculado con los precios y el presupuesto. |
| `recommendedMaxParticipants` | entero | `31`; recomendación de capacidad, no límite del esquema. |
| `rounds` | entero | `10` picks por participante. |
| `budget` | entero | `100` puntos máximos por equipo. |
| `minSpend` | entero \| nulo | `null`: sin mínimo por defecto. |

`maxParticipants` es una cota de capacidad, no una garantía de que cualquier
partida termine. Con presupuesto 100 y sin mínimo, 31 equipos necesitan 310
picks: los 310 Pokémon más baratos suman 3.072 y el máximo permitido es 3.100,
así que 31 caben. Con 32 equipos hacen falta 320 picks: los 320 más baratos
suman 3.255 y el máximo sería 3.200, así que 32 no caben sin subir el
presupuesto o recortar la lista. El máximo recomendado se recalcula con la
lista activa, el presupuesto y el mínimo; un mínimo opcional reduce la
capacidad porque exige que los picks más caros también lleguen a ese umbral.
En ejecución, la app pide el recomendado a `recommended_max_participants` con la
lista y los ajustes de cada liga; los valores `maxParticipants` y
`recommendedMaxParticipants` del JSON son solo los del snapshot.

### `types`

Catálogo de los 18 tipos. El `id` es estable y en inglés; las entradas lo usan.
El `name` es el texto visible en español. `color` es el relleno del chip e `ink`
es la variante oscura para texto seguro sobre ese relleno.

| `id` | `name` |
| --- | --- |
| `Normal` | Normal |
| `Fire` | Fuego |
| `Water` | Agua |
| `Electric` | Eléctrico |
| `Grass` | Planta |
| `Ice` | Hielo |
| `Fighting` | Lucha |
| `Poison` | Veneno |
| `Ground` | Tierra |
| `Flying` | Volador |
| `Psychic` | Psíquico |
| `Bug` | Bicho |
| `Rock` | Roca |
| `Ghost` | Fantasma |
| `Dragon` | Dragón |
| `Dark` | Siniestro |
| `Steel` | Acero |
| `Fairy` | Hada |

### `entries`

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `id` | texto | Clave estable en kebab-case. Es la clave de los favoritos. |
| `name` | texto | Nombre canónico visible. |
| `order` | entero | `1`–`430`; orden de la lista. |
| `price` | entero | Precio en puntos. |
| `types` | texto[] | Uno o dos `id` del catálogo; conjunto por defecto. |
| `typeSets` | objeto[] | Solo si hay más de un conjunto: `{label, types}`. |
| `isMega` | booleano | Es una Mega. |
| `baseSpecies` | texto | Especie base para agrupar y para el fallback de sprite. |
| `aliases` | texto[] | Grafías de búsqueda; no se muestran. |
| `sprite` | texto \| nulo | Ruta relativa a la raíz de la app. |
| `spriteApproximate` | booleano | El sprite oficial es una aproximación de una Mega custom. |

## Reglas de datos

### Identificadores

- El `id` inicial es el nombre canónico en kebab-case (`Charizard-Mega-X` →
  `charizard-mega-x`; los signos se colapsan: `Zygarde-10%` → `zygarde-10`).
- Una vez publicado, un `id` **no cambia**: es la clave de los favoritos, que
  sobreviven entre ligas. Si un nombre canónico debe cambiar, se conserva el
  `id` antiguo y el nombre nuevo se añade a `aliases`. El mapa `ID_OVERRIDES`
  del generador es el mecanismo para esos casos; hoy está vacío.
- No se reutilizan ids de entradas eliminadas.

### Búsqueda y alias

- `aliases` contiene la grafía original de la hoja (`Beeduf`, `Krokoroc`,
  `Arcaloudon`…), las variantes amigables de las Megas (`Mega Absol`,
  `Mega Charizard X`) y los estilos de Oricorio.
- La app debe normalizar nombres y alias con NFKD, quitar diacríticos, pasar a
  minúsculas y colapsar todo lo que no sea `[a-z0-9]`. Así `José` y `Jose`, o
  `Pa'u` y `Pau`, encuentran lo mismo.
- Los alias pueden coincidir con el nombre canónico de otra entrada: buscar
  `Charizard` debe devolver la entrada base y sus Megas. La coincidencia exacta
  con el nombre canónico se ordena primero.

### Oricorio

Una sola entrada. `types` es el conjunto por defecto (Baile, Fuego/Volador) y
`typeSets` contiene los cuatro estilos:

| `label` | `types` |
| --- | --- |
| `Baile` | `Fire`, `Flying` |
| `Pom-Pom` | `Electric`, `Flying` |
| `Pa'u` | `Psychic`, `Flying` |
| `Sensu` | `Ghost`, `Flying` |

El filtro por tipo debe encontrar la entrada por cualquiera de los cinco tipos
(Fuego, Volador, Eléctrico, Psíquico, Fantasma). La UI la muestra como «elige
estilo». Para el resto de entradas no existe `typeSets`; el cliente puede usar
`entry.typeSets ?? [{ types: entry.types }]`.

### Sprites y fallback

- Hay 422 PNG únicos para 430 entradas; algunas Megas comparten el sprite de su
  forma base.
- 13 Megas custom no tienen sprite oficial y usan el sprite oficial más
  cercano con `spriteApproximate: true`: `Garchomp-Mega-Z`, `Raichu-Mega-X`,
  `Raichu-Mega-Y`, `Staraptor-Mega`, `Lucario-Mega-Z`, `Tatsugiri-Mega`,
  `Absol-Mega-Z`, `Scovillain-Mega`, `Meowstic-Mega`, `Eelektross-Mega`,
  `Scrafty-Mega`, `Chesnaught-Mega` y `Malamar-Mega`. La UI debe mostrar un
  aviso discreto de «sprite aproximado».
- Si `sprite` es `null` o la imagen no carga, la UI muestra un marcador con el
  nombre o la inicial y los colores de sus tipos. No hay un archivo de fallback
  separado.
- `Indeedee-M` usa `indeedee.png` porque es el arte correcto de la forma
  masculina; no está marcado como aproximado.

### Precios y orden

- El orden es el de la hoja leída por filas: columnas de tier 45-30, 29-20,
  19-10 y 9-1 en cada fila, de arriba abajo.
- El único recorte es el `Dodrio` de 10; se conserva el de 7. El resultado es
  430 entradas.
- Los precios se copian de la hoja y se validan contra ella. `Bidoof` cuesta 69
  y `Oricorio` 12, como fijó el ticket 03.

## Regenerar y validar

El camino principal parte del export de `/admin`:

```bash
python tools/import_master_export.py export.json
python tools/import_master_export.py export.json --check
```

Genera `data/pokedex.json` con las activas y `supabase/seed.sql` con todas,
incluidas las retiradas y su `retired_at`. El seed lleva una guarda que impide
aplicarlo sobre una base con `public.entries` no vacía.

El pipeline legado reconstruye el snapshot original desde la xlsx:

```bash
python tools/build_pokedex.py
python tools/build_pokedex.py --check
```

El generador legado:

1. Lee las 431 filas de la hoja y las alinea con el informe de tipos.
2. Aplica las correcciones del ticket 03 y elimina el Dodrio de 10.
3. Copia los sprites que falten desde el prototipo a `assets/sprites`.
4. Escribe `data/pokedex.json` con `meta`, `types` y `entries`.
5. Valida 430 entradas, 68 Megas, 18 tipos, ids y nombres únicos, precios,
   `aliases`, `typeSets` de Oricorio, sprites, las 13 aproximaciones y el tope
   de 31 participantes.

`--check` no escribe nada: reconstruye el JSON esperado y falla si el archivo
versionado no coincide con las fuentes. Es la comprobación que debe pasar antes
de publicar. Para el seed, `python tools/build_seed_sql.py --check` comprueba
que coincide con el JSON; el import desde export es la vía preferida cuando la
lista se ha editado en la app.

## Créditos

Sprites de la colección Gen 5 de [Pokémon Showdown](https://play.pokemonshowdown.com/sprites/gen5/),
usados en un proyecto de fans sin ánimo de lucro. Pokémon y los nombres de los
personajes son marcas de Nintendo, Creatures Inc. y GAME FREAK inc. El aviso
legal y los créditos visibles están en el pie de `index.html`.
