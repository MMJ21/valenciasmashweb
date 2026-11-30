# ADR-0021: Estado OAuth de start.gg en cookie temporal protegida

- **Estado:** Aceptado
- **Fecha:** 2026-11-27
- **Requisitos relacionados:** NFR-002, REQ-210, REQ-212, SEC-003
- **Sustituye a:** ninguno

## Contexto

La vinculación con start.gg usa authorization code y redirige al navegador fuera y de vuelta a ValenciaSmash. El callback debe comprobar que la respuesta corresponde a la sesión que inició el flujo, evitar CSRF y no persistir credenciales de start.gg.

## Decisión

- Generar un `state` aleatorio por flujo y guardarlo durante diez minutos en una cookie `HttpOnly`, `SameSite=Lax`, `Secure` en producción y limitada al callback.
- Vincular el contenido de la cookie a la sesión de ValenciaSmash que inició el flujo. El callback exige que `state` coincida y que la sesión actual tenga el mismo `userId` antes de intercambiar el código.
- Consumir y borrar la cookie al volver del proveedor, tanto si el usuario cancela como si el flujo falla o termina correctamente.
- Intercambiar el código en el servidor, usar el access token solo para consultar `currentUser` y no persistir access ni refresh tokens.

## Alternativas consideradas

- **Guardar `state` en una tabla con caducidad:** descartada para el flujo corto porque añade persistencia y limpieza de registros; la cookie temporal ya es host-only, HttpOnly y ligada a la sesión.
- **Usar solo el `state` recibido en la URL:** descartada porque no prueba que el navegador inició el flujo.
- **Persistir los tokens OAuth para renovarlos:** descartada porque la v1 solo necesita verificar identidad; almacenar tokens amplía el impacto de una filtración.

## Consecuencias

### Positivas

- El callback queda vinculado al navegador y a la cuenta local que inició la autorización.
- No se crea una nueva tabla temporal ni se almacenan tokens del usuario.

### Costes y riesgos

- El usuario debe completar el callback en el mismo navegador y mantener su sesión activa.
- Si se necesitan llamadas periódicas en nombre del usuario, habrá que diseñar almacenamiento cifrado y renovación de tokens mediante una decisión nueva.

## Referencias

- [Especificación](../spec.md), NFR-002, REQ-210, REQ-212 y SEC-003.
- [Documentación OAuth de start.gg](https://developer.start.gg/docs/oauth/oauth-overview).
