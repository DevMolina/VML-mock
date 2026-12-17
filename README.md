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

```json
{
  "email": "viarapidapruebas@peajes.com",
  "password": "123456789"
}
```

## Endpoints

### `POST /api/auth/login`
Valida el usuario de prueba. Si es correcto:
- Crea una sesión en memoria (con un JWT ya asociado, válido 1 hora) y
  devuelve la cookie `Set-Cookie: sessionId=<valor>`.
- Devuelve solo el `user` documentado (sin token; el token se obtiene en el
  siguiente paso).

Credenciales inválidas → `401`:
```json
{ "success": false, "message": "Credenciales inválidas" }
```

### `GET /api/auth/get-user-token`
Requiere la cookie `sessionId` obtenida en el login. Devuelve el JWT asociado
a esa sesión para usarlo como `Authorization: Bearer {token}` en los
endpoints protegidos.

```json
{ "token": "eyJhbGciOiJIUzI1NiIs..." }
```

Sin cookie o sesión inválida/expirada → `401`:
```json
{ "success": false, "message": "Sesión inválida o expirada" }
```

### `GET /api/via-rapida/listar-paquetes`
Protegido: requiere `Authorization: Bearer {token}` de una sesión activa. La
cookie `sessionId` **no** es necesaria en este endpoint (ajustado tras ver
que el cliente real no la reenvía). Devuelve un catálogo de 3 paquetes de
ejemplo.

### `POST /api/via-rapida/registro-bro`
Protegido igual que el anterior (solo `Authorization: Bearer {token}`).
Responde `200` con `id` (long autoincremental, en memoria), `identificacion`,
`nombres` y `apellidos` tomados del request, y un arreglo `mensajes`:

```json
{
  "id": 12,
  "identificacion": "1049625159",
  "nombres": "Yeison Daniel",
  "apellidos": "Molina Monsalve",
  "mensajes": ["OK", "Registro realizado correctamente", "Respuesta original del proveedor"]
}
```

- `mensajes[0] = "OK"` si `paquete_id` existe en el catálogo.
- `mensajes[0] = "ERROR"` (con el detalle en `mensajes[2]`) si `paquete_id`
  no existe, **o** si se envía el header `X-Mock-Scenario: error` para forzar
  el escenario de fallo en cualquier prueba.

### `POST /api/auth/logout`
Endpoint no incluido en la especificación original; agregado al confirmarse
en tráfico real que la aplicación lo consume. Cierra la sesión de la cookie
`sessionId` si está presente; si no lo está (como ocurre en el consumo real
observado), responde éxito igualmente.

```json
{ "success": true, "message": "Sesión cerrada correctamente" }
```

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
| Sesión cerrada/expirada | Llamar a `logout` y luego reusar el mismo `token` en un endpoint protegido |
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
| `error200` | Solo `registro`: 200 con `mensajes: ["ERROR", ...]` |
| `nocookie` | Solo `login`: 200 sin cookie `sessionId` |
| `malformed` | 200 con cuerpo no JSON |
| `drop` | Cierra la conexión sin responder |
| `dup400` | Solo `registro`: 400 "ya tiene un plan vigente" (cuerpo del contrato de Leoncy) |
| `inactive400` | Solo `registro`: 400 "está inactivo para el paquete" (cuerpo del contrato de Leoncy) |
| `success200false` | Solo `inactivar`/`activar`: 200 con `success: false` |

### Planes, inactivación y modo "Leoncy real" (tenants)

- Cada registro OK guarda el plan del cliente por `identificacion` (`planes` en `GET /api/_mock/<tenant>`, con la identificación enmascarada).
- `PUT /api/via-rapida/inactivar-usuario` y `PUT /api/via-rapida/activar-usuario` (Bearer) siguen el contrato de Leoncy: 400 "El campo identificacion o paquete_id es requerido." si faltan; 200 `{ success, message, id, paquete_id }` si el plan existe. **Supuesto del mock**: si el cliente no tiene plan para ese paquete responde 400 (el contrato no lo documenta).
- Cada llamada queda en `inactivations` con `tipoIdentificacion` (el contrato pide string; sirve para evidenciar si el cliente envía número).
- `PUT /api/_mock/<tenant>/scenario` con `{ "config": { "leoncyReal": true } }`: el registro responde **201** `mensajes: ["Cuenta de usuario creada"]` (como Leoncy real) y rechaza con 400 del contrato a quien ya tiene plan vigente o está inactivo para el paquete. Apagado por defecto; `reset` lo apaga.
- Cada registro guarda `contrato` (campos obligatorios vacíos, `tipoDocumento` que no es sigla, `categoriaVehiculo` fuera de Livianos/Pesados/Motos) y `camposFueraDelContrato`.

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
