# Spike T-2.0: API de start.gg

- **Fecha de ejecución:** 2026-11-27
- **Torneo de prueba:** `tournament/project-x-4-fiesta-en-la-piscina`
- **Método:** consultas GraphQL de solo lectura con `STARTGG_API_TOKEN`; no se guardaron respuestas personales.

## Resultado

La identidad `currentUser { id slug player { id gamerTag } }` funciona con el token personal. La consulta del torneo también funciona y confirma que `startAt` llega como timestamp Unix en segundos y que `state` es numérico. Para este torneo se observó `state = 3`, `startAt = 1787387400` (2026-08-22 08:30 UTC), 150 asistentes y dos eventos de Smash Ultimate (IDs de videojuego comparados con `1386`): Ladder y singles.

## Consultas y límites comprobados

- `tournament(slug:)` admite los campos `id`, `name`, `slug`, `startAt`, `city`, `isOnline`, `state`, `numAttendees` y `events { id name videogame { id } entrantSizeMin numEntrants }`.
- Standings: `event(id:) { standings(query: { page, perPage }) { nodes { placement entrant { id participants { player { id gamerTag } } } } pageInfo { total totalPages } } }`.
- Sets: `event(id:) { sets(page, perPage) { nodes { id fullRoundText displayScore completedAt winnerId slots { entrant { id participants { player { id gamerTag } } } standing { stats { score { value } } } } } pageInfo { total totalPages } } }`.
- `sets` **no acepta** el argumento `query`; usa `page` y `perPage` directamente.
- La API limita la respuesta a **1.000 objetos por petición**. Con esta selección anidada, `sets perPage: 49` fue aceptado; `perPage: 50` dio 1.001 objetos y fue rechazado. Usar 49 para sets con esta selección. Standings aceptó `perPage: 100`.
- No se consultó un contador independiente de complejidad GraphQL; se registró el límite de objetos comunicado por el servidor.

## Volumen observado

| Evento  | Entrants declarados | Standings | Sets | Páginas standings a 100 | Páginas sets a 49 |
| ------- | ------------------: | --------: | ---: | ----------------------: | ----------------: |
| Ladder  |                 136 |        57 |  195 |                       1 |                 4 |
| singles |                 137 |       137 |  273 |                       2 |                 6 |

La diferencia entre entrants declarados y filas de standings en Ladder se conserva como observación; no se asume que ambos conteos sean equivalentes. Con una consulta inicial que incluya eventos, cargar todos los datos de este torneo requeriría aproximadamente 14 peticiones: 1 inicial, 3 páginas de standings y 10 páginas de sets.

## Jugadores y DQ

- La relación consultable es `entrant.participants[].player { id gamerTag }`; también se obtiene el entrant de cada slot de un set. La implementación actual necesita `player.id` para asociar o crear el fantasma de forma idempotente.
- `Set` **no tiene** el campo `isDQ`; start.gg rechazó explícitamente esa selección. Se recorrieron todas las páginas de sets con una consulta resumida (13 peticiones incluido el torneo). En `singles`, 50 de 273 sets tenían `displayScore` exactamente `DQ`, y los 50 tenían un slot con score `-1`; no hubo discrepancias entre ambas señales. En Ladder no apareció ninguna de las dos señales en 195 sets.
- Decisión de mapeo: un set se marca DQ si `displayScore` normalizado es exactamente `DQ` o algún score de slot es negativo. Los scores negativos se guardan como `null`, no como marcador ordinario. La coincidencia exacta observada en este torneo respalda esta regla; el código conserva ambas señales para tolerar diferencias futuras del API.
- Ladder tenía 4 sets con `completedAt: null`; singles no tenía ninguno. Los sets sin completar se conservan, pero no deben alimentar el ranking.
- **Comprobación de identidad de entrants (2026-11-30):** se recorrieron todos los standings de Ladder y singles (4 peticiones). Los 194 entrants tenían participantes, `participant.id` y `player.id`; no hubo entrants multi-participante. Se observaron 53 IDs de participante repetidos entre ambos eventos y ninguno se asoció a varios `player.id`. Esta muestra no contiene ningún caso `player: null`, así que no valida aún cómo se comporta `participant.id` en un entrant invitado.
- **Segunda comprobación (2026-11-30):** `tournament/japan-weekend-valencia-2026-super-smash-bros-ultimate` tiene 84 entrants en Ultimate Singles (`entrantSizeMin = 1`) y 8 en Randubs (`entrantSizeMin = 2`). Los 92 tenían `participant.id` y `player.id`; ninguno era guest sin Player. Randubs tenía 8 entrants con múltiples participantes (evento por equipos, fuera del alcance actual). Cuatro `participant.id` se repetían entre eventos y ninguno apuntaba a distintos `player.id`.
- Ese caso sigue siendo distinto de los eventos de equipo/DQ. El importador lo rechaza con 422 para evitar crear fantasmas no idempotentes hasta validar una muestra con `player: null`.

## Decisiones para T-2.1 a T-2.3

1. Mantener el límite de 80 peticiones por 60 segundos en el cliente.
2. Paginar standings con `perPage: 100` y sets con `perPage: 49` para la selección anidada ensayada; configurar el tamaño de página para poder reducirlo si futuras consultas añaden campos.
3. Cada lote debe realizar una página por petición y persistir progreso antes de avanzar, de modo que la importación pueda reanudarse sin duplicados.
4. Importar únicamente eventos individuales: `videogameId = 1386` y `entrantSizeMin = 1`. Los eventos con `entrantSizeMin > 1` quedan excluidos hasta la futura fase de equipos.
5. No usar `Set.isDQ`: detectar DQ mediante `displayScore === "DQ"` o score negativo, y normalizar el score negativo a `null`.
6. Clasificar `state` con una tabla explícita tras verificar los valores de torneos próximos, en curso y completados; `state = 3` solo se observó en este torneo completado.

## Reproducir

```bash
pnpm startgg:spike:tournament -- project-x-4-fiesta-en-la-piscina
pnpm startgg:spike:dq -- project-x-4-fiesta-en-la-piscina
pnpm startgg:spike:ghosts -- project-x-4-fiesta-en-la-piscina
```

Se puede pasar también `tournament/<slug>`. Ambos scripts informan métricas resumidas; el spike DQ no consulta ni imprime jugadores.
