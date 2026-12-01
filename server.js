const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");

const { TEST_USER, PACKAGES } = require("./src/data");
const {
  createSession,
  getSessionToken,
  destroySession,
  requireAuth,
} = require("./src/auth");
const { logRequest, getRequests } = require("./src/db");
const {
  ENDPOINTS,
  MODES,
  resetTenant,
  setScenarios,
  takeScenario,
  applyFailure,
  recordRegistration,
  publicState,
} = require("./src/scenarios");

const app = express();
const PORT = process.env.PORT || 3000;
// Llave para los endpoints de control (/api/_mock/*) y de depuración. Si no se define,
// quedan abiertos como antes (solo recomendable en local).
const ADMIN_KEY = process.env.MOCK_ADMIN_KEY || "";

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(cookieParser());

// Registra en SQLite (data/requests.db) cada petición entrante (con contraseñas y tokens ocultos).
app.use((req, res, next) => {
  logRequest(req);
  next();
});

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next();
  if (req.headers["x-mock-admin-key"] === ADMIN_KEY) return next();
  return res.status(403).json({ success: false, message: "Se requiere header X-Mock-Admin-Key" });
}

app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// Consulta las últimas peticiones registradas: GET /api/_debug/requests?limit=50
app.get("/api/_debug/requests", requireAdmin, (req, res) => {
  const limit = Number(req.query.limit) || 50;
  res.status(200).json({ requests: getRequests(limit) });
});

// ------------------------- Control de escenarios -------------------------
// GET  /api/_mock/:tenant            estado: escenarios, llamadas por endpoint, registros recibidos
// PUT  /api/_mock/:tenant/scenario   { "registro": { "mode": "http500", "times": 2 } }
// POST /api/_mock/:tenant/reset      todo en "ok", contadores en cero
app.get("/api/_mock/:tenant", requireAdmin, (req, res) => {
  res.json({ endpoints: ENDPOINTS, modes: MODES, ...publicState(req.params.tenant) });
});
app.put("/api/_mock/:tenant/scenario", requireAdmin, (req, res) => {
  const { errors } = setScenarios(req.params.tenant, req.body);
  res.status(errors.length ? 400 : 200).json({ errors, ...publicState(req.params.tenant) });
});
app.post("/api/_mock/:tenant/reset", requireAdmin, (req, res) => {
  resetTenant(req.params.tenant);
  res.json(publicState(req.params.tenant));
});

// ------------------------- API simulada del proveedor -------------------------
// Se monta en la raíz (tenant "default", comportamiento original) y en /t/:tenant
const api = express.Router({ mergeParams: true });
const tenantOf = (req) => req.params.tenant || "default";

api.post("/api/auth/login", async (req, res) => {
  const sc = takeScenario(tenantOf(req), "login");
  if (await applyFailure(res, sc)) return;

  const { email, password } = req.body || {};
  if (email !== TEST_USER.email || password !== TEST_USER.password) {
    return res.status(401).json({ success: false, message: "Credenciales inválidas" });
  }

  const { sessionId } = createSession(TEST_USER.id);
  if (sc.mode !== "nocookie") {
    res.cookie("sessionId", sessionId, { httpOnly: true, sameSite: "lax" });
  }
  res.status(200).json({
    user: {
      id: TEST_USER.id,
      nombre: TEST_USER.nombre,
      email: TEST_USER.email,
      admin: TEST_USER.admin,
      tokenId: TEST_USER.tokenId,
    },
  });
});

api.get("/api/auth/get-user-token", async (req, res) => {
  const sc = takeScenario(tenantOf(req), "token");
  if (await applyFailure(res, sc)) return;

  const sessionId = req.cookies ? req.cookies.sessionId : undefined;
  if (!sessionId) {
    return res.status(401).json({
      success: false,
      message: "Cookie 'sessionId' requerida (inicia sesión primero)",
    });
  }
  const token = getSessionToken(sessionId);
  if (!token) {
    return res.status(401).json({ success: false, message: "Sesión inválida o expirada" });
  }
  res.status(200).json({ token });
});

// Tolerante: cierra la sesión si hay cookie; responde éxito aunque no la haya (como el cliente real).
api.post("/api/auth/logout", async (req, res) => {
  const sc = takeScenario(tenantOf(req), "logout");
  if (await applyFailure(res, sc)) return;

  const sessionId = req.cookies ? req.cookies.sessionId : undefined;
  if (sessionId) destroySession(sessionId);
  res.clearCookie("sessionId");
  res.status(200).json({ success: true, message: "Sesión cerrada correctamente" });
});

api.get("/api/via-rapida/listar-paquetes", requireAuth, async (req, res) => {
  const sc = takeScenario(tenantOf(req), "productos");
  if (await applyFailure(res, sc)) return;
  res.status(200).json({ paquetes: PACKAGES });
});

// Id autoincremental (en memoria) para simular el id generado por el proveedor.
let nextRegistroId = 1;

api.post("/api/via-rapida/registro-bro", requireAuth, async (req, res) => {
  const tenant = tenantOf(req);
  const body = req.body || {};
  const sc = takeScenario(tenant, "registro");
  if (sc.mode === "timeout") {
    // El proveedor SÍ registra pero responde tarde: sirve para probar idempotencia (doble inscripción)
    recordRegistration(tenant, body, "OK");
    await applyFailure(res, sc);
    if (res.headersSent || res.socket.destroyed) return;
    return res.status(200).json({ id: nextRegistroId++, mensajes: ["OK", "Registro realizado (respuesta tardía)", "mock"] });
  }
  if (await applyFailure(res, sc)) {
    recordRegistration(tenant, body, sc.mode);
    return;
  }

  const forceError = sc.mode === "error200" || req.headers["x-mock-scenario"] === "error";
  const paqueteExiste = PACKAGES.some((p) => p.paquete_id === body.paquete_id);

  const base = {
    id: nextRegistroId++,
    identificacion: body.identificacion ?? null,
    nombres: body.nombres ?? null,
    apellidos: body.apellidos ?? null,
  };

  if (forceError || !paqueteExiste) {
    recordRegistration(tenant, body, "ERROR");
    return res.status(200).json({
      ...base,
      mensajes: [
        "ERROR",
        "Error realizando el registro",
        forceError
          ? "Escenario de error forzado (escenario error200 o header X-Mock-Scenario: error)"
          : `paquete_id ${body.paquete_id} no existe en el catálogo`,
      ],
    });
  }

  recordRegistration(tenant, body, "OK");
  res.status(200).json({
    ...base,
    mensajes: ["OK", "Registro realizado correctamente", "Respuesta original del proveedor"],
  });
});

app.use("/t/:tenant", api);
app.use("/", api);

app.listen(PORT, () => {
  console.log(`Mock Via Rápida escuchando en http://localhost:${PORT}`);
});
