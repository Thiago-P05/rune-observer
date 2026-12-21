# Observador para Rune

Panel nativo para supervisar bots de OpenCode. El [backend de Observer](https://github.com/Thiago-P05/opencode-observer) reúne actividad y prepara diagnósticos en el VPS. Rune muestra los resultados y permite decidir qué cambios aplicar.

## Instalación y primera consulta

1. [Prepará el VPS y los bots](https://github.com/Thiago-P05/opencode-observer#qué-hay-que-crear). Para auditorías con IA necesitás el perfil `bot-observer` en el servidor. El panel no crea el bot ni activa un proveedor.
2. En Windows copiá **todo el contenido** de `plugin/` a `%APPDATA%\rune-opencode\plugins\rune-observer\`. `plugin.toml` debe quedar directamente dentro de `rune-observer`, junto con `init.js`, `bot-faces.js`, la licencia de avatares y `icons/`. Respaldá la versión anterior fuera de `plugins/`.
3. Recargá Observador en **Ajustes → Extensiones**. El manifiesto requiere el permiso `network`. Por defecto el panel usa `http://127.0.0.1:8790`. Para consultar el backend en otro equipo, editá `DEFAULT_BASE_URL` en `plugin/activity-client.js` con la URL privada (por ejemplo, la IP de tu Tailscale) y recargá el plugin. En ese mismo archivo se acepta también loopback para pruebas locales.
4. En **Ajustes → Observador** guardá el token de lectura para consultar metadatos o la clave de gestión para ver evidencia y decidir propuestas. Usá solo el valor de la credencial, sin `Bearer`. No la pegues en el chat.
5. Abrí `/observador` o **Panel derecho → + → Observador** y pulsá **Actualizar**. Abrir el panel no dispara consultas.

## Cómo usar el panel

| Pestaña | Qué hacer |
|---|---|
| Resumen | Consultá las decisiones pendientes y abrí la ficha de un bot. |
| Agentes | Expandí un bot y pulsá **Ver archivo** para leer la versión inventariada. Requiere gestión y no habilita edición directa. Con gestión, **Revisar** solicita una revisión de su conversación más reciente entre las sesiones recibidas; no ejecuta una auditoría semanal. |
| Mejoras | Leé el problema y la recomendación. Elegí un destino editable, ajustá el texto y proponé. Al editar, solo se modifica el agregado. Compará ambas versiones antes de aprobar o rechazar. |
| Informes | Consultá la automatización, las auditorías por semana, su evidencia y el informe consolidado cuando esté disponible. |
| Historial | Los extractos subrayados indican líneas y fragmentos eliminados (− rojo) y agregados (+ verde). Revisá los cambios detectados y revertí los que sean elegibles. Si el archivo cambió, actualizá antes de decidir. |

**Ejemplo:** Informes muestra una regla incumplida; Mejoras reúne casos relacionados y permite proponer una corrección; Historial registra la intervención. Esto adapta [las tres ideas de SWO](https://github.com/Thiago-P05/opencode-observer#cómo-adaptamos-swo). Un cambio aplicado no es una mejora comprobada.

## Si no aparecen datos

- **Copia guardada:** pulsá Actualizar. Si falla, revisá la red privada, el servicio y la credencial.
- **Transporte HTTP no disponible:** verificá el permiso de red y que Rune exponga `Http.FetchAsync`; recargá la extensión.
- **Sin informe o grupos:** verificá el acceso de gestión y si ya terminó una auditoría con evidencia. Actualizar no genera informes ni consume inferencia.
- **Sin Revisar:** verificá que haya una sesión del mismo ID `bot-*` en la muestra, permisos de gestión y una versión compatible del backend.

## Contrato y pruebas

`GET /v1/activity` aporta las sesiones y `GET /v1/overview` el inventario, revisiones, historial, automatización y resultados permitidos. Las decisiones usan `POST /v1/review`, `/v1/propose`, `/v1/approve`, `/v1/reject` o `/v1/revert`. Consultá el [contrato del servidor](https://github.com/Thiago-P05/opencode-observer#api-http).

Ejecutá `node --test` desde la raíz del repositorio. Las pruebas incluyen el render con una interfaz simulada, los formatos del servidor y los controles de gestión. Para verificar el host real, recargá el plugin, actualizá y abrí un informe con títulos y texto normal.

## Seguridad y límites de gestión

- Las mutaciones (proponer, aprobar, rechazar, revertir, revisar) exigen token de gestión: el panel
  las bloquea con el aviso exacto cuando `canManage === false` y la vista no las ofrece.
- La allowlist de edición se aplica en el modelo, la vista, el panel y el adaptador de transporte.
  No se aceptan prefijos, segmentos anidados, traversal, barra invertida ni `archive.md`.
- Proponer solo crea una revisión; nunca aplica la recomendación ni amplía permisos. La adición se
  valida como texto no vacío, sin NUL y de hasta 1500 caracteres antes de cualquier POST.
- Aprobar y revertir nunca se disparan con un primer clic: requieren confirmación explícita con
  advertencia de impacto. El backend sigue siendo quien valida hash, autor, contenido y permisos.
- El token no está hardcodeado, no se imprime, no se registra y no se incluye en errores. La vista
  recibe solo `tokenConfigured: boolean`.
- La URL solo puede ser el `DEFAULT_BASE_URL` configurado o una dirección loopback para pruebas,
  `http:`, sin ruta, query ni credenciales.
- Los errores del backend se reducen a un código HTTP o a `{error:codigo}`; nunca se muestra el
  cuerpo completo. Un 403 con código de operación (`management_required`, `read_only_path`,
  `cross_site`, `not_allowed`) se informa como error de acción sin borrar los datos; un 401 o un
  403 con un cuerpo desconocido se tratan como rechazo de autorización.
- **Límite:** el token queda en el Store local `observerSettings` de Rune, sin cifrado adicional de
  este plugin. No se comparte con otros plugins.

## Última actualización local

Al pulsar **Actualizar**, el panel guarda la última respuesta completa validada de actividad y panorama en el Store local de Rune. Se restaura al abrir, incluso sin red. Cambiar de pestaña o abrir un agente no consulta el VPS. Al aprobar o rechazar se actualizan los datos automáticamente, incluso si otra persona ya resolvió la propuesta. No se repite la escritura. **Ver archivo** usa `POST /v1/file` con ID del bot, ruta inventariada y hash; su respuesta se mantiene fuera del Store.

La copia puede incluir títulos, resúmenes, grupos, textos de versiones y contenidos editables cuando hay permisos de gestión. No tiene cifrado adicional. Se invalida al cambiar o quitar el token o si el servidor rechaza la autenticación. Los fallos de red no reemplazan la copia. Si Rune no ofrece Store, se conserva solo en memoria.

## Licencia

MIT. Ver [LICENSE](LICENSE).
