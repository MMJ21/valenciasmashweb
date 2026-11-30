# ADR-0022: Liberar la identidad de start.gg al desvincular

- **Estado:** Aceptado
- **Fecha:** 2026-11-30
- **Requisitos relacionados:** REQ-211, REQ-214, SEC-001, SEC-006
- **Sustituye a:** ninguno

## Contexto

Al desvincular una cuenta, el jugador local conserva sus resultados históricos. Debe definirse si el ID de start.gg queda reservado para esa cuenta o puede vincularse a otra cuenta local. La reserva evita que otra cuenta reclame la identidad; la liberación permite cambiar el vínculo, pero no debe transferir silenciosamente el historial asociado al jugador anterior.

## Decisión

- Un vínculo `unlinked` no reserva el ID externo. El índice de unicidad de `startgg_user_id` se aplica únicamente a vínculos `verified`.
- Al desvincular, se limpia `players.startgg_player_id` y `players.startgg_slug`, pero se conservan el jugador local, sus resultados y la fila histórica `startgg_links` con estado `unlinked`.
- Otra cuenta puede verificar el mismo ID de start.gg. Si queda un jugador fantasma independiente con ese `startgg_player_id`, se reclama mediante el merge normal; el historial del jugador que pertenecía a la cuenta anterior no se mueve.
- Volver a vincular desde la misma cuenta reactiva su fila histórica `unlinked`.

## Alternativas consideradas

- **Mantener la reserva tras desvincular:** descartada porque impide que otra cuenta vincule la identidad incluso después de que el usuario la haya soltado.
- **Transferir automáticamente el historial al siguiente usuario:** descartada porque los resultados pertenecen al jugador local anterior y una nueva vinculación no demuestra por sí sola que deba transferirse esa ficha completa.

## Consecuencias

### Positivas

- La desvinculación libera el recurso externo y mantiene el historial histórico.
- La vinculación ordinaria sigue bloqueando IDs con estado `verified` y fusiona fantasmas independientes.

### Costes y riesgos

- El historial del jugador anterior no se reclama automáticamente por una cuenta posterior, incluso si ambas representan a la misma persona; se necesita un flujo explícito si la comunidad quiere transferirlo.

## Referencias

- [Especificación](../spec.md), REQ-211 y REQ-214.
