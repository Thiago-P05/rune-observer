# rune-observer — Observador local (etapa 1)

Plugin independiente de Rune para ver métricas agregadas y sesiones desde un servidor de Observer por
Tailscale. Abrí **Observador** debajo de Bots o usá `/observador`. La vista ocupa la ventana. Cerrala con **Cerrar** o Esc. El token sigue en Ajustes → Observador.

## Camino rápido

1. Revisá el contrato de abajo y el adaptador en `plugin/activity-client.js`.
2. Corré los tests locales desde esta carpeta:

   ```powershell
   node --test test/activity-model.test.js test/activity-client.test.js ^
     test/observer-panel.test.js test/observer-view.test.js test/plugin.test.js
   ```

3. Resultado esperado de esta unidad: **todos los tests pasan, 0 fail** (evidencia al final).
4. No instales: la instalación y la prueba contra un Rune real son otra unidad.

## Contrato del backend

| Tema | Decisión |
|---|---|
| Endpoint | `GET http://127.0.0.1:8790/v1/activity` |
| Transporte | `Http.FetchAsync` del host (el mismo servicio que usa el plugin Bots). No se usa `fetch`, `curl` ni un proceso. |
| Auth | `Authorization: Bearer <token>`; el token no va en la URL ni en parámetros |
| Sesiones | el backend entrega las últimas 100; el panel lee como máximo 100 entradas y las ordena por `updatedAt` descendente |
| Pendientes | lo calcula el backend: sesiones que alcanzaron 10 mensajes sin revisar |
| Respuesta | JSON, solo los campos de abajo |

```json
{
  "sessions": [
    { "id": "string", "messages": 0, "tools": 0, "errors": 0, "updatedAt": 0 }
  ],
  "pending": 0
}
```

`updatedAt` es unix en milisegundos. El modelo `plugin/activity-model.js` valida el contrato y
**copia solo esos cinco campos por sesión**: títulos, mensajes, nombres de herramientas y cuerpos de
error que el backend agregue se descartan antes de llegar a la vista.

## Panel

- **Métricas:** sesiones, mensajes, herramientas, errores y pendientes (agregados).
- **Sesiones:** id, contadores y antigüedad. No hay detalle ni contenido de la conversación.
- **Refresco manual:** el botón **Actualizar** es la única entrada. Abrir o re-renderizar el panel no
  consulta el backend; no hay polling ni timers.
- **Estados:** sin datos cargados, consultando, error (con **Reintentar**) y vacío
  (`Sin actividad todavía`). Si un refresco falla, se conservan los últimos datos correctos y se
  avisa que son los últimos.
- **Ajustes → Observador → Token:** campo `secure`, botón **Guardar token** y **Quitar**. El valor guardado no se vuelve a
  mostrar. La configuración queda en el Store global `observerSettings`.

## Transporte: decisión y límite

El adaptador usa el servicio `Http` del host, con `FetchAsync({ url, method, timeout, headers })`.
Es el transporte viable observado en los plugins locales (`rune-bots-remote/overlay`). Un build que
no exponga `Http.FetchAsync` muestra **Transporte HTTP no disponible** y el adaptador devuelve un
error `transport` sin lanzar.

No se eligió `Process.RunAsync` con `curl`/PowerShell porque el token quedaría en la línea de
comandos y en el registro del proceso. Si en el futuro el host no ofrece `Http`, la unidad siguiente
debe aportar un transporte que no exponga el token; hoy el adaptador está probado con dobles y con un
servidor loopback real de fixture, pero **no contra el backend previsto ni contra Rune instalado**.

## Seguridad

- El token no está hardcodeado, no se imprime, no se registra y no se incluye en mensajes de error.
  La vista recibe solo `tokenConfigured: boolean`.
- La URL se limita al VPS de Tailscale y a pruebas en loopback (`127.0.0.1`, `localhost`, `[::1]`), `http:` y sin ruta,
  query ni credenciales. El panel usa siempre `127.0.0.1:8790`.
- Los errores del backend se reducen a código HTTP o a un mensaje propio; el cuerpo de la respuesta
  no se muestra ni se registra.
- **Límite:** el token queda en el Store local de Rune, sin cifrado adicional de este plugin. Es el
  mismo almacenamiento local que usan otras preferencias; solo se envía al destino privado autorizado.

## Archivos

| Archivo | Rol |
|---|---|
| `plugin/plugin.toml` | id `rune-observer`, contrato `1.15`, entry `init.js`, Store global `observerSettings` |
| `plugin/init.js` | `defineWindow` → `observer-panel.js` |
| `plugin/observer-panel.js` | registro del acceso lateral y del diálogo de pantalla completa y del comando `/observador`, estado y token |
| `plugin/observer-view.js` | panel: métricas, sesiones, configuración, error/vacío |
| `plugin/activity-client.js` | GET por Tailscale, Bearer, validación de transporte y errores seguros |
| `plugin/activity-model.js` | contrato JSON, agregados y tiempo relativo |
| `plugin/observer-theme.js` | paleta clara/oscura y lectura opcional de `Theme` |
| `plugin/icons/observer.svg` | icono del launcher |
| `test/*.test.js` | contrato, transporte, vista y wrapper |

## Pruebas y evidencia

- `node --test` desde `extra/rune-observer`: **57 pass, 0 fail**. El mismo resultado se
  observó nombrando los cinco archivos del camino rápido.
- `node --check` sobre los 11 archivos JS (producción y tests): **OK**.
- La prueba con un Rune instalado, con el backend real y con el enlace de Tailscale activo queda
  **NO COMPROBADO** a propósito: no se instaló nada. Los tests cubren el contrato, el adaptador con
  un servidor loopback real de fixture, la vista y el wrapper.

## Próxima etapa (fuera de alcance)

- Backend / companion que sirva `GET /v1/activity` desde Tailscale en `127.0.0.1:8790`.
- Instalación local del plugin, recarga de Rune y recorrido visual real en claro/oscuro y 350/720 pt.
- Verificación de que `Http.FetchAsync` del build instalado acepta `Authorization` y timeout tal como
  se observó en el plugin Bots.
