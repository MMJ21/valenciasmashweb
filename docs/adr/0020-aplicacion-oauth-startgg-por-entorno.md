# ADR-0020: Aplicación OAuth de start.gg por entorno

- **Estado:** Aceptado
- **Fecha:** 2026-11-27
- **Requisitos relacionados:** NFR-002, REQ-210, REQ-212
- **Sustituye a:** ninguno

## Contexto

start.gg requiere registrar una URL de callback para OAuth. El desarrollo local usa `http://localhost:3000`, mientras producción usa `https://valenciasmash.com`; los previews de Workers pueden usar otros hosts. Compartir credenciales y callbacks entre entornos aumenta el riesgo de exponer secretos y complica la validación exacta de la URI.

## Decisión

Mantener aplicaciones OAuth separadas de start.gg para local y producción, cada una con su propio `client_id`, `client_secret` y callback registrada. Las credenciales se configuran como secretos del servidor, nunca en el cliente ni en el repositorio. La app local usa `http://localhost:3000/api/startgg/callback` y producción `https://valenciasmash.com/api/startgg/callback`.

Los previews no usarán OAuth salvo que se registre explícitamente una app adicional para ese entorno. El token de API personal usado para importar datos es independiente de las credenciales OAuth.

## Alternativas consideradas

- **Una sola app OAuth para todos los entornos:** descartada porque requiere compartir credenciales y callbacks entre entornos.
- **Túnel HTTPS para desarrollo:** descartado como opción predeterminada porque añade dependencia operativa y la URL puede cambiar.
- **Registrar callbacks de preview en la app de producción:** descartado porque amplía los hosts autorizados de la app de producción.

## Consecuencias

### Positivas

- Aislamiento de credenciales de desarrollo y producción.
- Callback explícita y estable por entorno.

### Costes y riesgos

- Hay que mantener dos juegos de secretos.
- OAuth no funcionará en previews hasta registrar una app y callback específicas.

## Referencias

- [Especificación](../spec.md), NFR-002 y REQ-210..212.
