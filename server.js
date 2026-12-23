const express = require("express");
const cookieParser = require("cookie-parser");
const cors = require("cors");

const { TEST_USER, PACKAGES } = require("./src/data");
const L = require("./src/leoncy");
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
    return res.status(401).json(L.AUTH.loginInvalido); // Leoncy QA, sondeo A-03
  }

  const { sessionId } = createSession(TEST_USER.id);
  if (sc.mode !== "nocookie") {
    // Atributos de la cookie real (A-01): Path=/; Expires = +1 día; HttpOnly; SameSite=Lax
    res.cookie("sessionId", sessionId, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 24 * 60 * 60 * 1000 });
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

// Tolerante: cierra la sesión si hay cookie; responde éxito aunque no la haya. El token ya emitido sigue sirviendo (Leoncy QA, A-05).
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

// Ids autoincrementales (en memoria): id del registro (C-01: 520…) e id del cliente Bro que devuelve inactivar (E-01: 124…)
let nextRegistroId = 1;
let nextBroId = 1;

const today = () => new Date().toISOString().slice(0, 10);
const inOneYear = () => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d.toISOString().slice(0, 10); };
const up = (v) => String(v ?? "").toUpperCase();

function savePlan(tenant, body, id) {
  getTenant(tenant).planes[String(id)] = {
    id, broId: nextBroId++, identificacion: body.identificacion ?? null, placa: body.placa ?? null, paquete_id: body.paquete_id ?? null,
    estado: "VIGENTE", referencia: body.referencia ?? null, fecha_registro: new Date().toISOString(),
    fecha_inicio: today(), fecha_fin: inOneYear(), fecha_inactivacion: null,
  };
}
// Supuesto del mock: la placa se compara sin distinguir mayúsculas (Leoncy acepta minúsculas, D-24; no se probó el duplicado)
const plansByPlaca = (tenant, placa) => Object.values(getTenant(tenant).planes).filter((p) => up(p.placa) === up(placa));

// Rechazos de negocio de Leoncy QA: un plan vigente por placa (C-02…C-05) e inactivo para el paquete (E-03)
function leoncyConflict(tenant, body) {
  const plans = plansByPlaca(tenant, body.placa);
  const vigente = plans.find((p) => p.estado === "VIGENTE");
  if (vigente) return { result: "RECHAZO_PLAN_VIGENTE", body: L.planVigente(body.placa, vigente) };
  // Leoncy QA, sondeo G (2026-12-23): mismo cliente y paquete → "está inactivo" (G-03); otro paquete u otra
  // identificación con la placa → "ya tiene un plan vigente" (G-04, G-05): la placa queda bloqueada tras cancelar
  const inactivos = plans.filter((p) => p.estado === "INACTIVO");
  const mismo = inactivos.find((p) => Number(p.paquete_id) === Number(body.paquete_id) && String(p.identificacion) === String(body.identificacion));
  if (mismo) return { result: "RECHAZO_INACTIVO", body: L.inactivoParaPaquete(body, mismo) };
  if (inactivos.length) return { result: "RECHAZO_PLAN_VIGENTE", body: L.planVigente(body.placa, inactivos[0]) };
  return null;
}
// Escenarios forzados dup400 / inactive400: mismos cuerpos reales sin necesidad de un plan previo
const dupBody = (b) => L.planVigente(b.placa, { fecha_inicio: today(), fecha_fin: inOneYear() });
const inactiveBody = (b) => L.inactivoParaPaquete(b, { placa: b.placa ?? null, broId: 0, paquete_id: b.paquete_id ?? null, fecha_inactivacion: new Date().toISOString() });

api.post("/api/via-rapida/registro-bro", requireAuth, async (req, res) => {
  const tenant = tenantOf(req);
  const body = req.body || {};
  const sc = takeScenario(tenant, "registro");
  const real = getTenant(tenant).config.leoncyReal;
  if (sc.mode === "dup400") { recordRegistration(tenant, body, "RECHAZO_PLAN_VIGENTE"); return res.status(400).json(dupBody(body)); }
  if (sc.mode === "inactive400") { recordRegistration(tenant, body, "RECHAZO_INACTIVO"); return res.status(400).json(inactiveBody(body)); }
  if (real) {
    const errors = L.validateRegistro(body);
    if (errors.length) { recordRegistration(tenant, body, "RECHAZO_VALIDACION"); return res.status(400).json(L.validationBody(errors)); }
    const largo = L.datoMuyLargo(body);
    if (largo) { recordRegistration(tenant, body, "ERROR_500_DATO_LARGO"); return res.status(500).json(largo); }
    const c = leoncyConflict(tenant, body);
    if (c) { recordRegistration(tenant, body, c.result); return res.status(400).json(c.body); }
  }
  if (sc.mode === "timeout") {
    // El proveedor SÍ registra pero responde tarde: con leoncyReal el reintento recibe "ya tiene un plan vigente" (DEF-48)
    const id = nextRegistroId++;
    recordRegistration(tenant, body, "OK");
    savePlan(tenant, body, id);
    await applyFailure(res, sc);
    if (res.headersSent || res.socket.destroyed) return;
    if (real) return res.status(201).json(L.registroOk(id, body));
    return res.status(200).json({ id, mensajes: ["OK", "Registro realizado (respuesta tardía)", "mock"] });
  }
  if (await applyFailure(res, sc)) {
    recordRegistration(tenant, body, sc.mode);
    return;
  }

  // error200 no existe en Leoncy real (sondeo 2026-12-22): se conserva solo como escenario forzado
  const forceError = sc.mode === "error200" || req.headers["x-mock-scenario"] === "error";
  const paqueteExiste = PACKAGES.some((p) => p.paquete_id === body.paquete_id);
  const id = nextRegistroId++;

  if (forceError || (!real && !paqueteExiste)) {
    recordRegistration(tenant, body, "ERROR");
    return res.status(200).json({
      id, identificacion: body.identificacion ?? null, nombres: body.nombres ?? null, apellidos: body.apellidos ?? null,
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
  savePlan(tenant, body, id);
  // Leoncy real: 201 y acepta un paquete_id que no está en el catálogo (D-34)
  if (real) return res.status(201).json(L.registroOk(id, body));
  res.status(200).json({
    id, identificacion: body.identificacion ?? null, nombres: body.nombres ?? null, apellidos: body.apellidos ?? null,
    mensajes: ["OK", "Registro realizado correctamente", "Respuesta original del proveedor"],
  });
});

// PUT inactivar-usuario / activar-usuario: respuestas reales de Leoncy QA (sondeo E-01…E-08), en todos los tenants.
// El cliente se busca por identificación + placa + paquete (E-06: otra placa → 404). identificacion llega como número o
// texto (los dos se aceptan, E-01 / E-04); tipoIdentificacion queda en el registro como evidencia.
function planToggle(op) {
  const endpoint = op === "INACTIVAR" ? "inactivar" : "activar";
  return async (req, res) => {
    const tenant = tenantOf(req);
    const body = req.body || {};
    const sc = takeScenario(tenant, endpoint);
    if (await applyFailure(res, sc)) { recordInactivation(tenant, op, body, sc.mode, res.statusCode); return; }
    const errors = L.validateToggle(body);
    if (errors.length) {
      recordInactivation(tenant, op, body, "CAMPO_REQUERIDO", 400);
      return res.status(400).json(L.validationBody(errors));
    }
    if (sc.mode === "success200false") {
      recordInactivation(tenant, op, body, "SUCCESS_FALSE", 200);
      return res.status(200).json({ success: false, message: `No fue posible ${op === "INACTIVAR" ? "inactivar" : "activar"} el cliente (mock success=false)` });
    }
    const plan = Object.values(getTenant(tenant).planes).find((p) => String(p.identificacion) === String(body.identificacion)
      && Number(p.paquete_id) === Number(body.paquete_id) && (body.placa === undefined || up(p.placa) === up(body.placa)));
    // Supuesto del mock: activar un cliente que no existe responde como inactivar (404 sin registro)
    if (!plan) { recordInactivation(tenant, op, body, "SIN_REGISTRO", 404); return res.status(404).json(L.sinRegistro(body)); }
    if (op === "INACTIVAR") {
      if (plan.estado === "INACTIVO") { recordInactivation(tenant, op, body, "YA_INACTIVO", 200); return res.status(200).json(L.yaInactivo(body, plan)); }
      plan.estado = "INACTIVO";
      plan.fecha_inactivacion = new Date().toISOString();
      recordInactivation(tenant, op, body, "OK", 200);
      return res.status(200).json(L.inactivado(body, plan));
    }
    if (plan.estado === "VIGENTE") { recordInactivation(tenant, op, body, "YA_ACTIVO", 404); return res.status(404).json(L.yaActivo(body)); }
    plan.estado = "VIGENTE";
    plan.fecha_inactivacion = null;
    recordInactivation(tenant, op, body, "OK", 200);
    return res.status(200).json(L.activado(body));
  };
}
api.put("/api/via-rapida/inactivar-usuario", requireAuth, planToggle("INACTIVAR"));
api.put("/api/via-rapida/activar-usuario", requireAuth, planToggle("ACTIVAR"));

app.use("/t/:tenant", api);
app.use("/", api);

// Cuerpo que no es JSON: Leoncy QA responde 500 {"message":"Error interno del servidor"} (sondeo D-39)
app.use((err, req, res, next) => {
  if (err && err.type === "entity.parse.failed") return res.status(500).json(L.AUTH.errorInterno);
  next(err);
});

app.listen(PORT, () => {
  console.log(`Mock Via Rápida escuchando en http://localhost:${PORT}`);
});
