# Pruebas

## Automáticas y de arnés

```bash
python tools/build_pokedex.py --check
python tools/build_seed_sql.py --check
python -m unittest discover -s tests -p "test_*.py"
```

- `build_pokedex.py --check` reconstruye `data/pokedex.json` desde la xlsx y el
  informe de tipos y falla si el JSON versionado no coincide: 430 entradas, 68
  Megas, 18 tipos, precios/orden, alias, Oricorio y sprites. Es el pipeline
  legado/bootstrap; la fuente de verdad es `public.entries`.
- `build_seed_sql.py --check` comprueba que `supabase/seed.sql` coincide con el
  JSON y que tiene 430 filas. El seed incluye la guarda que impide reejecutarlo
  sobre una base con datos.
- `python -m unittest discover -s tests` prueba el import/export de la lista
  maestra: round-trip a `data/pokedex.json`, retiradas solo en el seed, mínimo
  `null` y guarda de bootstrap.
- `python tools/import_master_export.py export.json --check` es la herramienta
  documentada para regenerar ambos ficheros desde el export de `/admin`; sin
  `--check` los escribe.

### Arnés SQL con PGlite

Abre `http://127.0.0.1:8765/tests/sql-harness.html` con el servidor local.
PGlite ejecuta Postgres en el navegador (WASM). El arnés crea stubs de `auth` y
`extensions` (PGlite no trae pgcrypto) y comprueba:

- las siete migraciones y el seed;
- 430 entradas, 68 Megas y Meowth en el orden 296 sin Mew;
- la sustitución de Mew registrada en `entry_history`, su RLS y el borrado;
- nombre único solo entre activas, orden global y `min_spend` nullable;
- que `anon` solo ve activas y no lee secretos, tokens, historial ni escribe
  tablas directamente;
- capacidad recomendada con la maestra y con la copia (100/31, 120/100/38,
  30/8 y 20/3) y capacidad mínima para abrir el draft;
- ajustes de liga: presupuesto, mínimo 0→null, máximo sobre el recomendado,
  máximo por debajo de los participantes y presupuesto sin capacidad;
- CRUD de maestra: alta con slug/orden, validación de precio/tipos/sprite,
  renombrado con alias, colisión con alias activos, retirada, restauración con
  nombre ocupado y `entry_history`;
- «ambas» atómico: maestra y copia en una transacción, un registro en cada
  historial y rechazo si la maestra está retirada;
- copia de liga: alta, edición solo-liga, borrado real sin tocar la maestra,
  precio máximo del presupuesto, solo lectura en draft y rechazo si el cambio
  deja sin capacidad a los participantes actuales;
- alta de 8 participantes, nombre duplicado, cierre de inscripción y sorteo;
- un draft completo de 80 picks con todos los equipos en 10 picks y ≤100;
- un segundo draft completo con mínimo 50 y todos los equipos en 50–100;
- deshacer (reabre, pausa y libera), reponer y quitar un pick con penalización;
- repesca en fase de penalización hasta final;
- edición de equipo 9/10 con avisos y exclusividad obligatoria;
- restauración de acceso con el secreto nuevo, rechazo del anterior y de la
  liga archivada;
- reinicio de draft y de torneo, y archivo de la liga anterior.

No sustituye a probar RLS y concurrencia contra un proyecto Supabase real: el
arnés corre como superusuario y usa un hash de prueba en vez de pgcrypto.

### Mock visual

`tests/mock-app.html` carga la app real contra una API simulada. Parámetros:

- `?state=registration` · inscripción con enlace válido.
- `?state=draft` · draft en curso con 48 picks.
- `?state=draft&me=1` · Marta tiene el turno y puede elegir.
- `?state=final` · liga finalizada con 80 picks válidos.
- `?state=archived#/archive` · archivo.
- `?state=draft#/recover` · recuperación de acceso; usa el secreto `mock-secret`
  (cualquier otro devuelve error).
- `&admin=1` · sesión de admin simulada. `#/admin` muestra el editor de listas
  con pestañas Liga/Maestra; Magikarp está retirada en la maestra pero sigue en
  la copia de la liga para probar el aviso y «Quitar de la liga». La copia
  conserva Mew en el 296 sin entrada en la maestra: su ficha debe mostrar
  «Solo en esta liga» y el checkbox de la maestra desactivado. La tarjeta «Liga,
  presupuesto y plazas» permite renombrar; «Cancelar liga» archiva y deja el
  panel sin liga activa.
- `?noleague=1&admin=1#/admin` · sin liga activa: solo la pestaña Maestra y el
  bloque de crear liga.

Los ficheros de `tests/` no se publican en Pages.

## Checklist manual en Supabase

### Auth y RLS

- [ ] Login del admin con email/contraseña; sesión persistente al recargar.
- [ ] Una cuenta autenticada que no está en `admins` no ve el panel y no puede
      ejecutar RPCs de admin.
- [ ] `anon` no puede hacer `select` de `admins`, `participant_secrets` ni
      `league_invite_tokens`.
- [ ] `anon` no puede `insert/update/delete` en `entries`, `picks`, `leagues`
      ni el resto de tablas.
- [ ] El token de invitación no aparece en ninguna vista pública.
- [ ] El secreto de participante solo se devuelve en `join_draft` y al
      regenerarlo el admin.
- [ ] Recuperar acceso con el secreto nuevo; el secreto viejo falla con un aviso.
- [ ] Abrir el enlace de recuperación del admin, confirmar y quedar como el
      participante en ese navegador.
- [ ] Una liga archivada rechaza la recuperación aunque el secreto sea válido.

### Lista maestra y capacidad

- [ ] Crear una entrada desde Maestra: id slug, orden al final, tipo(s), Mega,
      especie base y sprite por URL.
- [ ] Renombrar añade el nombre anterior a alias; volver a un alias propio lo
      elimina; un nombre que choca con nombre o alias activo se rechaza.
- [ ] Retirar oculta la entrada para `anon`, la conserva para el admin y no la
      borra de las copias de liga existentes.
- [ ] Restaurar conserva el orden; si el nombre está ocupado, pide renombrar
      antes.
- [ ] Editar desde Liga con «Guardar también en la lista maestra» actualiza
      ambas en una transacción; si falla una, no cambia la otra.
- [ ] «Solo liga» no toca la maestra; la copia guarda el nombre anterior como
      alias local.
- [ ] La lista de la liga solo se edita en inscripción; en draft/final/archivada
      las RPCs rechazan.
- [ ] El máximo recomendado se calcula con presupuesto, mínimo y lista; se puede
      fijar un máximo superior con aviso, pero no bajarlo de los participantes
      actuales.
- [ ] Un cambio de presupuesto, precio o baja de entrada que deje sin capacidad
      a los participantes actuales se rechaza.
- [ ] `start_draft` rechaza una liga que ya no cabe en el recomendado.

### Editor de listas (UI)

- [ ] `/admin` con liga muestra pestañas Liga/Maestra; sin liga solo Maestra y
      el bloque de crear liga.
- [ ] Sin liga, la lista pública y el editor muestran la maestra de `entries`
      (no el snapshot JSON) y cuentan solo las activas.
- [ ] Buscar por nombre, alias o tipo; los filtros Todas/Activas/Retiradas de
      Maestra se combinan con la búsqueda.
- [ ] Alta desde Maestra crea la entrada y no toca la copia de la liga; alta
      desde Liga la crea en la maestra y la copia en una sola operación.
- [ ] Editar desde Liga con «Guardar también en la lista maestra» actualiza
      ambas; desmarcado actualiza solo la copia y el botón lo dice.
- [ ] Una entrada retirada en la maestra se marca en Liga, el checkbox queda
      desmarcado y deshabilitado, y se puede quitar de la copia.
- [ ] Retirar/restaurar desde Maestra; restaurar con nombre ocupado muestra el
      error del servidor en la ficha.
- [ ] Oricorio muestra sus cuatro formas con los tipos fijados y deshabilitados.
- [ ] En draft/final la pestaña Liga es solo lectura y no ofrece alta, quitar ni
      guardar; Maestra sigue editable.
- [ ] «Exportar lista maestra (JSON)» descarga activas y retiradas con `order`, `retiredAt`,
      `createdAt`, `updatedAt` y `typeSets` etiquetados en Oricorio; el fichero
      se puede importar con `python tools/import_master_export.py export.json`
      en una copia del repo para regenerar snapshot y seed.
- [ ] Un sprite con URL rota cae a la inicial sin romper la fila ni la ficha.

### Liga, presupuesto y plazas (UI)

- [ ] Crear liga con presupuesto 100, mínimo vacío y máximo rellenado con el
      recomendado (31 con la lista actual); el diálogo muestra «Recomendado: 31».
- [ ] Cambiar presupuesto o mínimo en «Crear liga» recalcula el recomendado tras
      el debounce y actualiza el máximo solo si no se ha tocado; si el máximo
      escrito supera el recomendado aparece el aviso rojo antes de guardar.
- [ ] Un recomendado menor que 8 bloquea la creación con error rojo.
- [ ] Editar nombre, presupuesto, mínimo y máximo desde la tarjeta «Liga,
      presupuesto y plazas» en inscripción; el nombre vacío se rechaza y un
      fallo de capacidad no deja el nombre cambiado a medias.
- [ ] «Cancelar liga» en inscripción pide escribir CANCELAR, archiva la liga,
      conserva participantes/picks/historial en el archivo y deja el panel sin
      liga activa para crear otra. Fuera de inscripción no se ofrece y la RPC la
      rechaza.
- [ ] Bajar el máximo por debajo de los participantes actuales o dejar el
      recomendado por debajo de ellos bloquea con un mensaje que explica subir
      el presupuesto o ajustar el mínimo/lista; el error del backend aparece
      inline y en toast.
- [ ] Al abrir el draft, la tarjeta pasa a solo lectura con el resumen y «Los
      ajustes quedan bloqueados al abrir el draft.».
- [ ] Con identidad de participante o turno de admin, la lista y el draft
      muestran el chip de saldo (`68 pts de saldo · Nombre · 32/100`) y se pone
      rojo si el saldo es negativo.

### Inscripción y draft

- [ ] Crear liga copia solo las entradas activas a `league_entries`; los precios
      se pueden ajustar en inscripción y se congelan al abrir el draft.
- [ ] El enlace admite altas; sin token o con token regenerado no.
- [ ] Nombre duplicado (mayúsculas/tildes) se rechaza.
- [ ] Con menos de 8 no se puede abrir el draft; con 8 sí.
- [ ] El orden es serpiente y cada participante tiene 10 turnos.
- [ ] Dos pestañas en el mismo turno: solo una gana; la otra recibe error y
      recarga.
- [ ] Un pick que rompe el presupuesto o el mínimo se rechaza también desde el
      admin.
- [ ] Pausa bloquea al participante y no al admin.
- [ ] Deshacer devuelve el turno, libera el Pokémon y pausa; en final reabre.
- [ ] El botón “Quitar un pick” aparece en /draft junto a Pausar/Deshacer y abre
      el diálogo existente.
- [ ] Quitar un pick concreto libera el Pokémon, pausa y crea la obligación de
      repesca; el resto del draft no se mueve.
- [ ] La fase de penalización respeta el orden serpiente y cierra en final.
- [ ] Editar un equipo con 9/10 o fuera de presupuesto solo avisa; duplicar una
      entrada se rechaza.
- [ ] Archivar con equipos inválidos pide confirmación extra; después ningún
      RPC de escritura funciona sobre la liga.
- [ ] Reiniciar draft conserva participantes/secretos, borra picks y re-sortea.
- [ ] Reiniciar torneo archiva la liga anterior y abre una nueva sin
      participantes y con token nuevo.

### UI

- [ ] Favoritos sobreviven a recarga y cambio de liga; el total cuenta todos
      los favoritos, incluso los filtrados.
- [ ] Los favoritos elegidos siguen arriba, atenuados, con “Elegido por…”.
- [ ] Buscar por alias (`Beeduf`, `Mega Charizard X`) encuentra la entrada.
- [ ] Oricorio aparece al filtrar por Fuego, Volador, Eléctrico, Psíquico o
      Fantasma.
- [ ] Filtros de disponibilidad, Mega, precio, tipo y favoritos se combinan.
- [ ] Arrastre de favoritos y alternativa con flechas del teclado.
- [ ] Móvil 390 sin overflow; foco, diálogos, `aria-live` y contraste.
- [ ] Lighthouse 100 en accesibilidad, buenas prácticas y SEO.
- [ ] Consola sin errores.

### Operación

- [ ] Exportar un backup antes de cada temporada (Supabase Free no tiene
      backups automáticos).
- [ ] Keep-alive semanal para evitar la pausa por inactividad.
- [ ] Probar la restauración del backup en un proyecto de staging.
