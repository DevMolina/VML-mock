# Mock Server - API Via Rápida

Servidor mock en Node.js/Express que implementa los endpoints documentados en
`../API_ViaRapida_Mock_Actualizada.md` y `../API_ViaRapida_OpenAPI_3.0.yaml`.

## Flujo de integración

```text
1. POST /api/auth/login          -> obtiene cookie sessionId
2. GET  /api/auth/get-user-token -> obtiene token (JWT), usando la cookie
3. GET  /api/via-rapida/listar-paquetes   (solo Authorization: Bearer)
4. POST /api/via-rapida/registro-bro      (solo Authorization: Bearer)
5. POST /api/auth/logout
```

> Ajustado según tráfico real de integración: los pasos 3 y 4 **no**
> requieren la cookie `sessionId`, solo el header `Authorization`.

## Instalación y arranque

```bash
cd mock-server
npm install
npm start          # http://localhost:3000 (o PORT=xxxx npm start)
```

Modo desarrollo con recarga automática:

```bash
npm run dev
```

## Usuario de prueba

El login del mock acepta un solo usuario, que se configura con variables de entorno (en Render, en
*Environment*). No uses las credenciales reales de Leoncy QA: el repositorio es público.

| Variable | Valor por defecto (solo local) |
|---|---|
| `MOCK_LOGIN_EMAIL` | `usuario.mock@example.com` |
| `MOCK_LOGIN_PASSWORD` | `clave-mock-local` |

Deben coincidir con el usuario y la clave que tiene guardados el servicio del simulador en Vía Rápida
(`setCredentials`) y con `MOCK_USER` / `MOCK_PASSWORD` del `.env` de la suite.

## Contrato real de Leoncy QA

Desde el 2026-12-22 el mock responde como **Leoncy QA** (`qa-services.vmltechnologies.com`), según el sondeo directo de ese ambiente (`qa/automation/src/leoncy-probe.js` en OperationIntegrationVip, 62 llamadas). Las reglas están en `src/leoncy.js`, cada una con el sondeo que la confirma; lo que el sondeo no cubrió está marcado "supuesto del mock". El mismo sondeo, ejecutado contra este mock con `leoncyReal`, da las **mismas respuestas en los 62 casos** (código HTTP y cuerpo, salvo ids, fechas y datos generados).

| | Siempre | Solo con `config.leoncyReal` (tenants) |
|---|---|---|
| Autenticación, paquetes, logout | Contrato real | — |
| `inactivar-usuario` / `activar-usuario` | Contrato real | — |
| `registro-bro` | 200 `["OK", ...]`, sin validar ni rechazar duplicados (comportamiento original, lo usa la suite CT) | Contrato real: validaciones, un plan vigente por placa, 201 |

## Endpoints

### `POST /api/auth/login`
Valida el usuario de prueba. Si es correcto responde `200` con `user` (`id`, `nombre`, `email`, `admin`, `tokenId`) y la cookie `sessionId` (`Path=/`, vence en 1 día, `HttpOnly`, `SameSite=Lax`).

Credenciales inválidas → `401` sin cookie:
```json
{ "message": "Usuario o contraseña incorrectos" }
```

### `GET /api/auth/get-user-token`
Requiere la cookie `sessionId`. Devuelve `{ "token": "<JWT>" }`. El JWT trae los mismos claims que el real (`nombre`, `correo`, `admin`, `tokenId`, `iat`) y **no vence**.

### Autorización de los endpoints de negocio
Solo `Authorization: Bearer {token}` (la cookie no se reenvía).
- Sin token → `403` `{ "auth": false, "message": "No se proporcionó token." }`
- Token inválido → `401` `{ "auth": false, "message": "Token de usuario inválido o no registrado." }`
- El token **sigue sirviendo después del logout**, como en Leoncy QA.
- Cuerpo que no es JSON → `500` `{ "message": "Error interno del servidor" }`.

### `GET /api/via-rapida/listar-paquetes`
Catálogo real de Leoncy QA: 1 Particulares ($120.000), 2 Carga ($140.000), 3 Motos ($110.000), 12 meses (`src/data.js`).

### `POST /api/via-rapida/registro-bro` con `leoncyReal`
Éxito → `201`:
```json
{ "id": 520, "identificacion": "1010101010", "nombres": "Nombre", "apellidos": "Apellido", "placa": "ABC123", "paquete_id": 1, "mensajes": ["Cuenta de usuario creada en BRO"] }
```
Validaciones → `400` con todos los errores:
```json
{ "message": "Errores de validación", "errors": [{ "field": "celular", "message": "El celular debe contener solo números (7 a 15 dígitos)" }] }
```

| Campo | Regla de Leoncy QA |
|---|---|
| `nombres`, `apellidos`, `tipoDocumento`, `identificacion`, `correo`, `celular`, `fechaNacimiento`, `placa`, `categoriaVehiculo`, `referencia`, `paquete_id` | Obligatorios: vacío o `null` → "El campo 'X' es obligatorio" |
| `tipoDocumento` | `CC`, `CE`, `NIT` aceptados; `1`, `PA`, `XX` rechazados ("El tipo de documento no es válido"). Otros tipos: supuesto del mock (rechazados) |
| `identificacion` | Solo números, mínimo 6 dígitos; acepta ceros a la izquierda y número JSON |
| `correo` | Formato de correo |
| `celular` | Solo números, 7 a 15 dígitos (sin `+57`) |
| `fechaNacimiento` | `YYYY-MM-DD` y fecha válida; obligatoria también con `NIT` |
| `nit` (con `tipoDocumento: NIT`) | `900123456-1`: 6 a 10 dígitos, guion y dígito de verificación |
| `placa` | `ABC123` o `ABC12A` (minúsculas aceptadas); con guion o de 7 caracteres → "Formato de placa inválido" |
| `categoriaVehiculo`, `paquete_nombre`, `ciudad` | No se validan (acepta `"6"`, `"livianos"`, `"null"`) |
| `paquete_id` | No se compara con el catálogo (acepta `999`) |
| `referencia` | No se valida ni evita duplicados (acepta `"null"` y la misma referencia en otra placa) |

Rechazos de negocio → `400`:
- **Un plan vigente por placa**, sin importar identificación, paquete ni referencia: `{ "success": false, "message": "El vehículo con placa ABC123 ya tiene un plan vigente asociado a un paquete.", "plan": { "fecha_inicio": "...", "fecha_fin": "..." } }`. No devuelve la referencia.
- **Cliente inactivado** que se vuelve a registrar al mismo paquete: `{ "success": false, "message": "El cliente con identificación X está inactivo para el paquete 1 y el vehiculo con placa ABC123.", "inactivo": { "placa", "id", "paquete_id", "fecha_inactivacion" } }`.

Leoncy QA **nunca** respondió 2xx con un rechazo: el escenario `error200` (200 con `["ERROR"]`) se conserva solo como escenario forzado.

### `POST /api/via-rapida/registro-bro` sin `leoncyReal`
Comportamiento original: `200` con `mensajes: ["OK", "Registro realizado correctamente", ...]`, o `["ERROR", ...]` si `paquete_id` no está en el catálogo o con el header `X-Mock-Scenario: error`. No valida campos ni rechaza duplicados.

### `PUT /api/via-rapida/inactivar-usuario` y `activar-usuario`
Buscan el plan por `identificacion` (número o texto) + `placa` + `paquete_id`.

| Caso | Respuesta |
|---|---|
| Falta `identificacion` o `paquete_id` | `400` `{ "message": "Errores de validación", "errors": [...] }` |
| No hay registro para esa identificación, placa y paquete | `404` `{ "success": false, "message": "No se encontró un registro previo para el cliente con identificación X, placa Y y paquete_id Z." }` |
| Inactivar | `200` `{ "success": true, "message": "Cliente con identifación X ha sido INACTIVADO exitosamente.", "id", "paquete_id" }` (con el error de ortografía de Leoncy) |
| Inactivar uno ya inactivo | `200` `{ "success": true, "message": "Cliente con identificación X ya se encuentra INACTIVO.", ... }` |
| Activar | `200` `{ "success": true, "message": "Cliente con placa Y ha sido ACTIVADO exitosamente." }` |
| Activar uno ya activo | `404` `{ "success": false, "message": "Cliente con placa Y ya se encuentra ACTIVO." }` |

### `POST /api/auth/logout`
Responde `200` `{ "success": true, "message": "Sesión cerrada correctamente" }` con o sin cookie. Cierra la cookie, pero el token emitido sigue válido.

### `GET /api/_debug/requests?limit=50`
Devuelve las últimas peticiones registradas en la base de datos (ver
sección siguiente), en orden descendente. Útil para ver exactamente qué
headers/body/cookies mandó el cliente real en cada llamada.

## Escenarios de error para pruebas

| Escenario | Cómo forzarlo |
|---|---|
| Login inválido | Enviar `email`/`password` distintos al usuario de prueba |
| Token sin sesión | Llamar a `get-user-token` sin la cookie `sessionId` |
| Sin autorización | Omitir o dañar el header `Authorization` en `listar-paquetes`/`registro-bro` |
| Registro fallido | Header `X-Mock-Scenario: error`, o un `paquete_id` que no exista |

## Escenarios de falla por tenant (pruebas de contingencia)

Toda la API se sirve también bajo `/t/<tenant>/...`. Cada tenant tiene escenarios, contadores y registros propios, así que un servicio QA puede usar `https://<mock>/t/qa-ct` como `serviceUrl` y fallar a pedido **sin afectar** a quien usa la raíz (tenant `default`, comportamiento original).

Control (requiere header `X-Mock-Admin-Key: <MOCK_ADMIN_KEY>` si la variable está definida):

| Método | Ruta | Uso |
|---|---|---|
| `GET` | `/api/_mock/<tenant>` | Escenarios activos, llamadas por endpoint, registros recibidos y `registrosOkPorReferencia` (detecta inscripciones dobles) |
| `PUT` | `/api/_mock/<tenant>/scenario` | `{ "registro": { "mode": "http500", "times": 2 }, "login": { "mode": "nocookie" } }` |
| `POST` | `/api/_mock/<tenant>/reset` | Todo en `ok` y contadores en cero |

Endpoints: `login`, `token`, `productos`, `registro`, `logout`, `inactivar`, `activar`. `times` = cuántas llamadas falla antes de volver a `ok` (sin `times`: falla siempre). `after` = cuántas llamadas responden `ok` antes de empezar a fallar (p. ej. `{ "login": { "mode": "http503", "after": 1, "times": 1 } }` deja pasar el 1.er login y hace fallar el 2.º).

| Modo | Efecto |
|---|---|
| `ok` | Normal |
| `timeout` | Espera `delayMs` (65 s por defecto) y responde. En `registro`, **el registro se hace** antes de esperar: si el cliente reintenta, se ve la doble inscripción |
| `slow` | Latencia de `delayMs` (5 s por defecto) |
| `http500`, `http503`, `http400`, `http401` | Error HTTP |
| `error200` | Solo `registro`: 200 con `mensajes: ["ERROR", ...]`. **No existe en Leoncy real** |
| `nocookie` | Solo `login`: 200 sin cookie `sessionId` |
| `malformed` | 200 con cuerpo no JSON |
| `drop` | Cierra la conexión sin responder |
| `dup400` | Solo `registro`: 400 "ya tiene un plan vigente" (cuerpo real de Leoncy) |
| `inactive400` | Solo `registro`: 400 "está inactivo para el paquete" (cuerpo real de Leoncy) |
| `success200false` | Solo `inactivar`/`activar`: 200 con `success: false`. **No existe en Leoncy real** (su rechazo es 404) |

### Planes y modo "Leoncy real" (tenants)

- Cada registro OK guarda el plan (`planes` en `GET /api/_mock/<tenant>`, con identificación y placa enmascaradas), con su estado `VIGENTE` o `INACTIVO`.
- `PUT /api/_mock/<tenant>/scenario` con `{ "config": { "leoncyReal": true } }` activa el contrato real del registro (ver arriba). Apagado por defecto; `reset` lo apaga.
- Con `leoncyReal` y `registro: timeout`, el registro se hace antes de esperar: el reintento del cliente recibe "ya tiene un plan vigente", como pasaría con Leoncy real.
- Cada registro guarda `contrato` (lo que Leoncy real rechazaría de ese cuerpo) y `camposFueraDelContrato`. Cada inactivación guarda `tipoIdentificacion`.

El registro de peticiones (`/api/_debug/requests`) ya no guarda contraseñas, tokens, cookies ni la llave, y exige la llave de administración.

> En Render free tier el servicio "duerme" tras ~15 min sin tráfico y tarda en despertar. Antes de una corrida, llamar a `/health` hasta obtener 200; si no, la primera llamada del servicio puede fallar por timeout y parecer un caso de contingencia.

## Registro de peticiones entrantes (SQLite)

Cada petición que llega al servidor (cualquier endpoint) se guarda en una
base de datos SQLite local: `data/requests.db` (se crea sola al arrancar; el
archivo no se versiona, está en `.gitignore`).

Se guarda: método, path, IP, headers, query, params, body y cookies, tal
como llegaron. Sirve para depurar cómo un cliente real está consumiendo el
mock (por ejemplo, si falta un header o el body no tiene el formato
esperado).

Formas de revisarlo:
- Vía API: `GET /api/_debug/requests?limit=50`
- Directamente con un cliente de SQLite (DB Browser for SQLite, extensión de
  VSCode, etc.) abriendo `mock-server/data/requests.db`, tabla `requests`.
- Ruta configurable con la variable de entorno `DB_PATH`.

> ⚠️ **En Render (free tier) el filesystem es efímero**: este archivo
> desaparece cada vez que el servicio se reinicia, redeploya o "duerme" por
> inactividad (~15 min). Sirve para depurar peticiones mientras el servicio
> está activo, no para conservar historial entre sesiones. Para persistencia
> real haría falta un plan pago con Persistent Disk, o migrar a Render
> Postgres.

## Notas de implementación

- Las sesiones se guardan **en memoria** (`Map`), se pierden al reiniciar el
  servidor y expiran a la hora de creadas.
- CORS está habilitado con `credentials: true` para poder probar desde un
  frontend en otro origen (recuerda usar `credentials: 'include'` en tus
  llamadas `fetch`/`axios`).
