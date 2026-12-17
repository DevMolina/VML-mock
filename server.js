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
  recordInactivation,
  getTenant,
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

const today = () => new Date().toISOString().slice(0, 10);
const inOneYear = () => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d.toISOString().slice(0, 10); };

// Guarda el plan del cliente (por identificación) para que inactivar/activar y el modo leoncyReal lo encuentren
function savePlan(tenant, body, id) {
  if (body.identificacion === undefined || body.identificacion === null) return;
  getTenant(tenant).planes[String(body.identificacion)] = {
    id, paquete_id: body.paquete_id ?? null, estado: "VIGENTE", referencia: body.referencia ?? null,
    fecha_registro: new Date().toISOString(), fecha_inicio: today(), fecha_fin: inOneYear(), fecha_inactivacion: null,
  };
}

// Cuerpos 400 del contrato de Leoncy (swagger_leoncy.yaml, registro-bro)
function leoncyConflict(tenant, body) {
  const plan = getTenant(tenant).planes[String(body.identificacion)];
  if (!plan) return null;
  if (plan.estado === "VIGENTE") {
    return { result: "RECHAZO_PLAN_VIGENTE", body: {
      success: false, message: `El cliente con identificación ${body.identificacion} ya tiene un plan vigente.`,
      plan: { fecha_inicio: plan.fecha_inicio, fecha_fin: plan.fecha_fin },
      registro: { id: plan.id, paquete_id: plan.paquete_id, fecha_registro: plan.fecha_registro },
    } };
  }
  if (plan.estado === "INACTIVO" && plan.paquete_id === body.paquete_id) {
    return { result: "RECHAZO_INACTIVO", body: {
      success: false, message: `El cliente con identificación ${body.identificacion} está inactivo para el paquete ${body.paquete_id}.`,
      inactivo: { id: plan.id, paquete_id: plan.paquete_id, fecha_inactivacion: plan.fecha_inactivacion },
    } };
  }
  return null;
}
const dupBody = (b) => ({ success: false, message: `El cliente con identificación ${b.identificacion} ya tiene un plan vigente.`, plan: { fecha_inicio: today(), fecha_fin: inOneYear() }, registro: "No hay registro guardado anteriormente." });
const inactiveBody = (b) => ({ success: false, message: `El cliente con identificación ${b.identificacion} está inactivo para el paquete ${b.paquete_id}.`, inactivo: { id: 0, paquete_id: b.paquete_id ?? null, fecha_inactivacion: new Date().toISOString() } });

api.post("/api/via-rapida/registro-bro", requireAuth, async (req, res) => {
  const tenant = tenantOf(req);
  const body = req.body || {};
  const sc = takeScenario(tenant, "registro");
  const real = getTenant(tenant).config.leoncyReal;
  if (sc.mode === "dup400") { recordRegistration(tenant, body, "RECHAZO_PLAN_VIGENTE"); return res.status(400).json(dupBody(body)); }
  if (sc.mode === "inactive400") { recordRegistration(tenant, body, "RECHAZO_INACTIVO"); return res.status(400).json(inactiveBody(body)); }
  if (real) {
    const c = leoncyConflict(tenant, body);
    if (c) { recordRegistration(tenant, body, c.result); return res.status(400).json(c.body); }
  }
  if (sc.mode === "timeout") {
    // El proveedor SÍ registra pero responde tarde: sirve para probar idempotencia (doble inscripción)
    const id = nextRegistroId++;
    recordRegistration(tenant, body, "OK");
    savePlan(tenant, body, id);
    await applyFailure(res, sc);
    if (res.headersSent || res.socket.destroyed) return;
    if (real) return res.status(201).json({ id, identificacion: body.identificacion ?? null, nombres: body.nombres ?? null, apellidos: body.apellidos ?? null, mensajes: ["Cuenta de usuario creada"] });
    return res.status(200).json({ id, mensajes: ["OK", "Registro realizado (respuesta tardía)", "mock"] });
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
  savePlan(tenant, body, base.id);
  if (real) {
    // Respuesta real de Leoncy (log del servicio 2026-12-15 11:10 y swagger): 201 Created
    return res.status(201).json({ ...base, mensajes: ["Cuenta de usuario creada"] });
  }
  res.status(200).json({
    ...base,
    mensajes: ["OK", "Registro realizado correctamente", "Respuesta original del proveedor"],
  });
});

// PUT inactivar-usuario / activar-usuario (contrato de Leoncy). identificacion es string en el contrato;
// el mock acepta número o string y registra el tipo recibido (tipoIdentificacion) para evidenciarlo.
function planToggle(op) {
  const endpoint = op === "INACTIVAR" ? "inactivar" : "activar";
  return async (req, res) => {
    const tenant = tenantOf(req);
    const body = req.body || {};
    const sc = takeScenario(tenant, endpoint);
    if (await applyFailure(res, sc)) { recordInactivation(tenant, op, body, sc.mode, res.statusCode); return; }
    if (body.identificacion === undefined || body.identificacion === null || body.identificacion === "" || body.paquete_id === undefined || body.paquete_id === null) {
      recordInactivation(tenant, op, body, "CAMPO_REQUERIDO", 400);
      return res.status(400).json({ success: false, message: "El campo identificacion o paquete_id es requerido." });
    }
    if (sc.mode === "success200false") {
      recordInactivation(tenant, op, body, "SUCCESS_FALSE", 200);
      return res.status(200).json({ success: false, message: `No fue posible ${op === "INACTIVAR" ? "inactivar" : "activar"} el cliente (mock success=false)` });
    }
    const plan = getTenant(tenant).planes[String(body.identificacion)];
    // El contrato no documenta la respuesta cuando el cliente no existe: el mock responde 400 (supuesto del mock)
    if (!plan || plan.paquete_id !== body.paquete_id) {
      recordInactivation(tenant, op, body, "SIN_REGISTRO", 400);
      return res.status(400).json({ success: false, message: `No existe registro del cliente con identificacion ${body.identificacion} para el paquete ${body.paquete_id}.` });
    }
    plan.estado = op === "INACTIVAR" ? "INACTIVO" : "VIGENTE";
    plan.fecha_inactivacion = op === "INACTIVAR" ? new Date().toISOString() : null;
    recordInactivation(tenant, op, body, "OK", 200);
    res.status(200).json({ success: true, message: `Cliente con identifiacion ${body.identificacion} ha sido ${op === "INACTIVAR" ? "INACTIVADO" : "ACTIVADO"} correctamente`, id: plan.id, paquete_id: plan.paquete_id });
  };
}
api.put("/api/via-rapida/inactivar-usuario", requireAuth, planToggle("INACTIVAR"));
api.put("/api/via-rapida/activar-usuario", requireAuth, planToggle("ACTIVAR"));

app.use("/t/:tenant", api);
app.use("/", api);

app.listen(PORT, () => {
  console.log(`Mock Via Rápida escuchando en http://localhost:${PORT}`);
});
