# ADR-0025: Staging paginado y compatibilidad de importadores

- **Estado:** Aceptado
- **Fecha:** 2026-11-30
- **Requisitos relacionados:** REQ-303, REQ-304
- **Sustituye a:** ninguno

## Contexto

El staging de sets guardaba una sola fila por `startgg_id`. Al reintentar una página, una fila duplicada podía cambiar su `page_number` y borrar implícitamente la representación de otra página. Además, un escritor antiguo que no conocía `page_number` podía etiquetar nuevas filas con el valor por defecto `1`, haciendo que el avance pareciera completo aunque las filas no correspondieran a esa página.

## Decisión

- La clave del staging de sets incluye importación, evento, página y `startgg_id`, de modo que cada página conserva su propio snapshot.
- Reintentar una página elimina y reemplaza solo sus filas; las filas de otras páginas permanecen.
- Si un set aparece en más de una página, el staging conserva las dos filas y la publicación selecciona de forma determinista la ocurrencia de menor `page_number` antes del upsert público.
- `page_number` es obligatorio y no tiene default. Un escritor antiguo que omita el campo falla la inserción en vez de falsear el avance.
- La migración 0015 invalida las importaciones `initializing`/`in_progress`, limpia sus filas de staging, borra `active_import_id` y las marca `superseded` antes de activar el nuevo formato. Así, solicitudes antiguas en vuelo pierden la reserva y no pueden seguir escribiendo.
- `tournament_import_standings` también requiere `page_number`; el reinicio de importaciones en curso evita atribuir filas históricas al valor por defecto de una página.

## Alternativas consideradas

- **Mantener una sola fila por set y cambiar su página en cada upsert:** descartada porque un set repetido en otra página desplaza la fila y puede vaciar la página anterior.
- **Conservar un default de página 1 para escritores antiguos:** descartada porque clasifica datos sin conocer la página real y permite publicar un avance falso.
- **Registrar únicamente una versión de escritor en `import_log`:** descartada porque cada escritura seguiría necesitando validar la versión y migrar/resolver staging ya mezclado; invalidar los importadores activos y exigir el campo en la base es más directo.

## Consecuencias

### Positivas

- Los reintentos son idempotentes a nivel de página y no eliminan datos de páginas distintas.
- Los duplicados que devuelve start.gg no provocan que el lote de publicación intente modificar dos veces la misma fila pública.
- Las escrituras de versiones incompatibles fallan cerradas, no quedan falsamente asociadas a la página 1.

### Costes y riesgos

- Las importaciones que estén activas durante la migración se marcan como sustituidas y deben iniciarse de nuevo.
- Si la misma ID de set aparece en varias páginas con datos divergentes, se conserva la ocurrencia de menor número de página; start.gg no expone aquí una versión canónica para resolver el conflicto.

## Referencias

- [Especificación](../spec.md), REQ-303 y REQ-304.
- Migración [`0015_shocking_polaris.sql`](../../drizzle/0015_shocking_polaris.sql).
