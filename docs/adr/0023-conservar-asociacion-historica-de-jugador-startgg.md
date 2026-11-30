# ADR-0023: Conservar la asociación histórica del jugador start.gg

- **Estado:** Sustituido por ADR-0024
- **Fecha:** 2026-11-30
- **Requisitos relacionados:** REQ-211, REQ-214, REQ-303
- **Relación:** Amplía la política de liberación de identidad de ADR-0022; no la sustituye.

## Contexto

ADR-0022 libera el ID externo al desvincular y conserva los resultados en el jugador local anterior. Sin embargo, al reimportar torneos, `ensureStartggPlayers` podría crear un jugador fantasma nuevo para ese ID. Si otra cuenta lo verifica antes de publicar la reimportación, el merge podría reasignar esos resultados al nuevo jugador de cuenta.

## Decisión

- Las filas históricas `startgg_links` con estado `unlinked` conservan la asociación entre el ID externo y el jugador local que tenía esa cuenta.
- Para importaciones y reimportaciones, `ensureStartggPlayers` prioriza esa asociación histórica sobre cualquier jugador asociado posteriormente al mismo ID externo.
- Si existen varias asociaciones `unlinked` para el mismo ID, se usa la más antigua como jugador canónico para resultados importados. Una nueva verificación no modifica las referencias históricas publicadas ni las temporales.
- Esta regla no impide que otra cuenta verifique el ID ni mueve el historial al jugador de esa cuenta. La transferencia requeriría un flujo explícito separado.

## Alternativas consideradas

- **Crear un jugador fantasma nuevo al reimportar:** descartada porque la posterior aprobación del vínculo podría fusionar ese jugador y reasignar resultados que pertenecían al jugador histórico.
- **Bloquear para siempre la vinculación del ID a otra cuenta:** descartada porque contradice la decisión de liberar el ID al desvincular de ADR-0022.
- **Reasignar el historial al nuevo jugador verificado:** descartada porque verificar una identidad externa no autoriza a reclamar resultados del jugador anterior.

## Consecuencias

### Positivas

- Los reintentos y reimportaciones mantienen estable la identidad local de los resultados anteriores a través de desvinculaciones y nuevas verificaciones.
- Se mantiene la posibilidad de vincular el ID a una cuenta posterior sin transferencia implícita de resultados.

### Costes y riesgos

- Las nuevas importaciones de ese ID también usan el jugador histórico canónico. Si se quisiera separar resultados nuevos de los anteriores, haría falta una política y un flujo explícitos de migración de identidad.
- La asociación depende de conservar la fila histórica `unlinked`; la eliminación de la cuenta propietaria elimina esa fila según el borrado en cascada existente.

## Referencias

- [Especificación](../spec.md), REQ-211, REQ-214 y REQ-303.
- [ADR-0022](0022-liberar-identidad-startgg-al-desvincular.md), liberación del ID externo.
