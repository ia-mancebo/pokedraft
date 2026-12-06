# Draft de Pokémon

Contexto único de la web de draft: una liga activa con participantes, un admin y una lista de Pokémon con precios.

## Lista y entradas

**Entrada de la lista**:
Un Pokémon draftable de la lista maestra, con nombre canónico, precio, tipos y condición de Mega.
_Avoid_: fila, carta, Pokémon (cuando se habla de la unidad draftable)

**Entrada de la liga**:
La copia de una entrada de la lista en una liga concreta; conserva su `id` y puede cambiar nombre, precio, tipos, condición de Mega, especie base y sprite durante la inscripción.
_Avoid_: entrada maestra, fila de la liga

**Precio**:
Puntos que cuesta una entrada. El de la lista maestra es la referencia para las ligas nuevas; la copia de una liga puede ajustarlo durante la inscripción y lo conserva congelado al abrir el draft.
_Avoid_: coste, valor

**Nombre canónico**:
Grafía normalizada y visible que identifica una entrada.
_Avoid_: nombre original, nombre corregido

**Alias de búsqueda**:
Grafía alternativa (original, errata o variante amigable) que encuentra una entrada al buscar, pero que no se muestra.
_Avoid_: nombre alternativo, sinónimo

**Catálogo de tipos**:
Los 18 tipos con un id estable en inglés y un nombre visible en español; las entradas referencian el id.
_Avoid_: lista de tipos, tabla de tipos

**Conjunto de tipos**:
Combinación de uno o dos tipos que una entrada puede adoptar; Oricorio tiene cuatro.
_Avoid_: type set, tipos alternativos

**Especie base**:
Especie a la que pertenece una forma o Mega.
_Avoid_: Pokémon padre, evolución

**Mega**:
Entrada separada de su especie base, con precio propio; no es una mejora ni una evolución de esa entrada.
_Avoid_: evolución, forma potenciada

**Lista maestra**:
La lista autoritativa de `public.entries` en Supabase, editable desde `/admin`; las altas y cambios solo llegan a las ligas nuevas o a la copia de una liga en inscripción, nunca a una lista congelada.
_Avoid_: lista congelada, xlsx

**Lista de la liga**:
Copia de las entradas y precios de la lista maestra creada con la liga; el admin la ajusta solo durante la inscripción y se congela al abrir el draft.
_Avoid_: lista maestra, lista congelada

**Lista congelada**:
Estado de la lista de la liga desde que se abre el draft: sus entradas, precios y tipos ya no cambian hasta archivar o reiniciar.
_Avoid_: lista maestra, copia

**Retirada**:
Baja lógica de una entrada de la lista maestra: deja de ofrecerse y de copiarse a ligas nuevas, pero se conserva con su historial y no altera las copias existentes.
_Avoid_: borrado, eliminación

**Restauración**:
Vuelta a la lista maestra de una entrada retirada, con su identidad y orden; si su nombre está ocupado por otra activa, hay que renombrarla antes.
_Avoid_: recuperar, desarchivar

**Favorito**:
Marca personal de un navegador sobre una entrada de la lista que la fija arriba y permite filtrarla; se conserva por identidad aunque la entrada se renombre o se retire, y no es estado de la liga ni se comparte.
_Avoid_: wishlist, shortlist, destacado

**Oricorio**:
Una única entrada que puede adoptar cuatro estilos de combate con tipos distintos.
_Avoid_: Oricorio-Todos

## Liga y draft

**Liga**:
Instancia de draft con su lista de la liga, participantes, orden y picks; solo hay una activa a la vez. Su nombre y sus ajustes se editan durante la inscripción.
_Avoid_: sala, temporada

**Presupuesto**:
Máximo de puntos que puede gastar cada equipo en una liga; 100 por defecto y configurable por el admin antes de abrir el draft.
_Avoid_: tope de gasto, límite de puntos

**Mínimo de gasto**:
Mínimo opcional de puntos que debe alcanzar cada equipo al cerrar; vacío significa sin mínimo y nunca se muestra como «0 mínimo».
_Avoid_: mínimo 0, suelo de gasto

**Máximo recomendado**:
Número de equipos que caben con la lista activa, el presupuesto y el mínimo; el admin puede fijar un máximo superior con aviso, pero no bajarlo por debajo de los participantes actuales.
_Avoid_: capacidad máxima, límite técnico

**Cancelar liga**:
Archivar una liga en inscripción para liberar el hueco de la liga activa; conserva participantes, picks e historial en el archivo, cierra el enlace y no se puede restaurar desde la app.
_Avoid_: borrar liga, eliminar liga

**Inscripción**:
Periodo anterior al draft en el que los participantes se unen, el admin ajusta la lista de la liga y las reglas, y termina al abrir el draft.
_Avoid_: registro, fase de altas

**Participante**:
Persona que se une a la liga con un nombre único, sin cuenta, y elige en su turno con su secreto.
_Avoid_: jugador, usuario

**Token de invitación**:
Enlace bearer de una liga que solo habilita el alta de nuevos participantes; no protege la visualización ni identifica a quien ya se apuntó.
_Avoid_: contraseña de la liga, token de acceso

**Secreto de participante**:
Credencial aleatoria devuelta al apuntarse que permite al participante auto-renombrarse antes del draft y elegir en su turno; no es una cuenta.
_Avoid_: token de invitación, contraseña

**Admin**:
Único usuario con cuenta de Supabase Auth que media el draft (pausa, corrige picks, edita equipos, archiva), edita la lista maestra, ajusta la lista de la liga, el presupuesto y las plazas durante la inscripción, y puede renombrar o cancelar la liga antes de abrirla; no tiene equipo propio.
_Avoid_: organizador, moderador

**Pick**:
Elección de una entrada disponible durante el turno de un participante; la hace el propio participante o el admin por él.
_Avoid_: selección, elección

**Turno**:
Posición del participante en el orden serpiente que habilita su pick; solo el participante del turno (o el admin por él) puede elegir.
_Avoid_: ronda

**Deshacer**:
Acción del admin que retira el último pick y devuelve el turno al participante para que elija de nuevo; no genera penalización.
_Avoid_: rebobinar, revertir

**Quitar pick**:
Acción del admin que retira una entrada concreta de un equipo, libera la entrada y genera un pick de penalización; no es Deshacer.
_Avoid_: eliminar pick, borrar pick

**Pick de penalización**:
Pick que un equipo con picks retirados hace después de que todos los demás equipos tengan 10, en el orden serpiente.
_Avoid_: compensación, compensatorio

**Fase de penalización**:
Periodo final del draft en el que los equipos con picks retirados reponen hasta llegar a 10, después de que los demás hayan cerrado.
_Avoid_: ronda extra, compensación

**Pausa**:
Estado del draft en el que solo el admin puede actuar y los participantes no pueden elegir.
_Avoid_: bloqueo, parón

**Equipo**:
Conjunto de entradas elegidas por un participante.
_Avoid_: roster, plantilla
