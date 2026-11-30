# ADR-0024: Asociación histórica de start.gg independiente de la cuenta

- **Estado:** Aceptado
- **Fecha:** 2026-11-30
- **Requisitos relacionados:** REQ-211, REQ-214, REQ-303
- **Sustituye a:** ADR-0023

## Contexto

ADR-0023 conservaba la asociación de reimportación mediante filas `startgg_links` en estado `unlinked`. Estas filas tienen una clave foránea con borrado en cascada a la cuenta. Al eliminar al usuario, también desaparecía la única relación entre el ID de start.gg y el jugador local, por lo que `resolveStartggPlayers` podía crear un fantasma y reasignar futuras reimportaciones.

## Decisión

- Mantener una tabla `startgg_player_history` independiente de las filas de cuenta y de vínculo. Cada ID de jugador start.gg tiene una asociación canónica a un jugador local.
- La asociación no se elimina al desvincular ni al borrar la cuenta propietaria. El jugador local se conserva con `user_id = NULL` y la relación histórica continúa apuntando a su ID.
- `resolveStartggPlayers` consulta primero esta relación para resolver importaciones y reimportaciones. Si ya existe, nuevas verificaciones no la sustituyen.
- Al confirmar un vínculo, se crea la asociación solo si no existe. Si la fusión elimina un jugador fantasma, sus asociaciones históricas se conservan en el jugador canónico; nunca se reemplaza una asociación ya existente por el jugador de la nueva cuenta.
- La migración inicial recupera asociaciones cuyos `startgg_player_id` aún están presentes en jugadores ligados a una cuenta. Los jugadores sin cuenta pueden ser fantasmas pendientes de merge y no se marcan como canónicos. `startgg_links.startgg_user_id` identifica la cuenta, no necesariamente el jugador de torneo, así que no se usa como sustituto.

## Alternativas consideradas

- **Mantener la asociación solo en `startgg_links`:** descartada porque la FK en cascada elimina la fila al borrar la cuenta.
- **Añadir un `player_id` a la fila de vínculo histórico:** descartada porque la fila seguiría desapareciendo con la cuenta propietaria.
- **Inferir la asociación desde resultados publicados:** descartada porque standings y sets no guardan una referencia externa de jugador suficiente para reconstruir de forma unívoca el vínculo.

## Consecuencias

### Positivas

- Las importaciones y reimportaciones conservan la identidad local de los resultados aunque se elimine la cuenta que vinculó originalmente el perfil.
- Se mantiene la política de liberar el ID externo para que otra cuenta pueda verificarlo sin reclamar el historial anterior.

### Costes y riesgos

- La asociación histórica referencia al jugador local y evita que ese jugador se elimine mientras exista el vínculo. Una transferencia o purga histórica requerirá una operación explícita.
- Si la cuenta se desvinculó o eliminó antes de aplicar esta migración, `players.startgg_player_id` ya se limpió o su fila puede ser indistinguible de un fantasma y `startgg_links.startgg_user_id` no identifica necesariamente al jugador de torneo; esa asociación antigua no siempre se puede reconstruir con certeza.

## Referencias

- [Especificación](../spec.md), REQ-211, REQ-214 y REQ-303.
- [ADR-0022](0022-liberar-identidad-startgg-al-desvincular.md), liberación del ID externo.
- [ADR-0023](0023-conservar-asociacion-historica-de-jugador-startgg.md), mecanismo sustituido.
