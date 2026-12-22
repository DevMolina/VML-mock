// Escenarios de falla por "tenant".
// Cada tenant es un prefijo de URL (/t/<tenant>/...) con su propio estado, así un servicio QA
// puede apuntar a https://<mock>/t/qa-ct y forzar fallas sin afectar a quien usa la raíz (tenant "default").

const ENDPOINTS = ["login", "token", "productos", "registro", "logout", "inactivar", "activar"];

// ok           respuesta normal
// timeout      espera delayMs (por defecto 65 s, mayor que el timeout del cliente) y luego responde normal
// slow         espera delayMs y responde normal (latencia sin llegar al timeout)
// http500      500 con JSON de error
// http503      503 sin cuerpo
// http400      400 de negocio con JSON de error
// http401      401 (credenciales / token rechazados)
// error200     solo registro: 200 con mensajes ["ERROR", ...]. NO observado en Leoncy real (sondeo 2026-12-22: todo rechazo es 4xx)
// nocookie     solo login: 200 sin cookie sessionId
// dup400       solo registro: 400 "ya tiene un plan vigente" (cuerpo real de Leoncy, sondeo C-02)
// inactive400  solo registro: 400 "está inactivo para el paquete" (cuerpo real de Leoncy, sondeo E-03)
// success200false solo inactivar/activar: 200 con success=false. NO observado en Leoncy real (su rechazo es 404, sondeo E-06/E-07)
// malformed    200 con cuerpo que no es JSON
// drop         cierra la conexión sin responder
const MODES = ["ok", "timeout", "slow", "http500", "http503", "http400", "http401", "error200", "nocookie", "malformed", "drop", "dup400", "inactive400", "success200false"];

const { validateRegistro } = require("./leoncy");

const tenants = new Map();

function newTenant() {
  return {
    scenarios: Object.fromEntries(ENDPOINTS.map((e) => [e, { mode: "ok", times: null, delayMs: null, after: 0 }])),
    calls: Object.fromEntries(ENDPOINTS.map((e) => [e, 0])),
    registrations: [],
    // Planes registrados: { "<id>": { id, broId, identificacion, placa, paquete_id, estado, referencia, fecha_registro, fecha_inicio, fecha_fin, fecha_inactivacion } }
    planes: {},
    // leoncyReal: el registro aplica el contrato real de Leoncy QA (src/leoncy.js): validaciones con 400 "Errores de validación",
    // un plan vigente por placa (400 "ya tiene un plan vigente"), 400 "inactivo para el paquete" y 201 "Cuenta de usuario creada en BRO".
    // Apagado: el registro no valida ni rechaza duplicados (comportamiento original del mock, usado por la suite CT).
    // Autenticación, paquetes e inactivar/activar siguen el contrato real siempre.
    config: { leoncyReal: false },
    inactivations: [],
    updatedAt: new Date().toISOString(),
  };
}

function getTenant(name = "default") {
  if (!tenants.has(name)) tenants.set(name, newTenant());
  return tenants.get(name);
}

function resetTenant(name) {
  tenants.set(name, newTenant());
  return getTenant(name);
}

// body: { registro: { mode: "http500", times: 2, delayMs: 0 }, login: { mode: "http503", after: 1, times: 1 } }
// after: llamadas que responden ok antes de empezar a fallar (p. ej. la falla en el 2.º login y no en el 1.º)
function setScenarios(name, body) {
  const t = getTenant(name);
  const errors = [];
  for (const [endpoint, cfg] of Object.entries(body || {})) {
    if (endpoint === "config") {
      if (cfg && typeof cfg.leoncyReal === "boolean") t.config.leoncyReal = cfg.leoncyReal;
      else errors.push("config: se espera { leoncyReal: true|false }");
      continue;
    }
    if (!ENDPOINTS.includes(endpoint)) { errors.push(`endpoint desconocido: ${endpoint}`); continue; }
    const mode = (cfg && cfg.mode) || "ok";
    if (!MODES.includes(mode)) { errors.push(`modo desconocido: ${mode}`); continue; }
    if (mode === "error200" && endpoint !== "registro") { errors.push("error200 solo aplica a registro"); continue; }
    if (mode === "nocookie" && endpoint !== "login") { errors.push("nocookie solo aplica a login"); continue; }
    if (["dup400", "inactive400"].includes(mode) && endpoint !== "registro") { errors.push(`${mode} solo aplica a registro`); continue; }
    if (mode === "success200false" && !["inactivar", "activar"].includes(endpoint)) { errors.push("success200false solo aplica a inactivar/activar"); continue; }
    t.scenarios[endpoint] = {
      mode,
      times: Number.isInteger(cfg.times) && cfg.times > 0 ? cfg.times : null,
      delayMs: Number.isInteger(cfg.delayMs) && cfg.delayMs >= 0 ? cfg.delayMs : null,
      after: Number.isInteger(cfg.after) && cfg.after > 0 ? cfg.after : 0,
    };
  }
  t.updatedAt = new Date().toISOString();
  return { tenant: t, errors };
}

// Devuelve el modo a aplicar en esta llamada y descuenta "times" (al llegar a 0 vuelve a ok)
function takeScenario(name, endpoint) {
  const t = getTenant(name);
  t.calls[endpoint] += 1;
  const s = t.scenarios[endpoint];
  if (s.after > 0) {
    s.after -= 1;
    return { mode: "ok", times: null, delayMs: null, after: 0 };
  }
  const current = { ...s };
  if (s.mode !== "ok" && s.times !== null) {
    s.times -= 1;
    if (s.times <= 0) t.scenarios[endpoint] = { mode: "ok", times: null, delayMs: null, after: 0 };
  }
  return current;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Aplica un modo de falla genérico. Devuelve true si ya respondió (el handler no debe seguir).
async function applyFailure(res, scenario) {
  switch (scenario.mode) {
    case "timeout":
      await sleep(scenario.delayMs ?? 65000);
      return false;
    case "slow":
      await sleep(scenario.delayMs ?? 5000);
      return false;
    case "http500":
      res.status(500).json({ success: false, message: "Error interno simulado (mock)" });
      return true;
    case "http503":
      res.status(503).end();
      return true;
    case "http400":
      res.status(400).json({ success: false, message: "Rechazo de negocio simulado (mock)" });
      return true;
    case "http401":
      res.status(401).json({ success: false, message: "No autorizado (mock)" });
      return true;
    case "malformed":
      res.status(200).type("text/plain").send("<html>respuesta no JSON (mock)</html>");
      return true;
    case "drop":
      res.socket.destroy();
      return true;
    default:
      return false;
  }
}

const mask = (v) => (v === undefined || v === null || v === "" ? null : `***${String(v).slice(-4)}`);

// Lo que Leoncy real rechazaría de este cuerpo (src/leoncy.js) y los campos que su contrato no define. No bloquea: informa.
const CONTRACT_FIELDS = new Set(["nombres", "apellidos", "tipoDocumento", "identificacion", "correo", "celular", "placa", "categoriaVehiculo", "referencia", "fechaNacimiento", "ciudad", "nit", "fechaConstitucion", "paquete_id", "paquete_nombre"]);
function contractIssues(body) {
  const issues = validateRegistro(body).map((e) => `${e.field}: ${e.message}`);
  return { issues, extra: Object.keys(body).filter((k) => !CONTRACT_FIELDS.has(k)) };
}

function recordRegistration(name, body, result) {
  const t = getTenant(name);
  const c = contractIssues(body || {});
  t.registrations.push({
    at: new Date().toISOString(),
    referencia: body.referencia ?? null,
    paquete_id: body.paquete_id ?? body.paqueteId ?? null,
    // Solo los últimos 4 dígitos: el estado del mock es consultable por quien tenga la llave
    identificacion: mask(body.identificacion),
    tipoDocumento: body.tipoDocumento ?? null,
    categoriaVehiculo: body.categoriaVehiculo ?? null,
    contrato: c.issues,
    camposFueraDelContrato: c.extra,
    result,
  });
  if (t.registrations.length > 500) t.registrations.shift();
}

function recordInactivation(name, op, body, result, status) {
  const t = getTenant(name);
  t.inactivations.push({
    at: new Date().toISOString(),
    op,
    identificacion: mask(body.identificacion),
    tipoIdentificacion: typeof body.identificacion,
    paquete_id: body.paquete_id ?? null,
    placa: body.placa ? mask(body.placa) : null,
    status,
    result,
  });
  if (t.inactivations.length > 500) t.inactivations.shift();
}

function publicState(name) {
  const t = getTenant(name);
  const porReferencia = {};
  for (const r of t.registrations) {
    if (r.result !== "OK") continue;
    porReferencia[r.referencia] = (porReferencia[r.referencia] || 0) + 1;
  }
  const planes = Object.fromEntries(Object.entries(t.planes).map(([k, v]) => [k, { ...v, identificacion: mask(v.identificacion), placa: mask(v.placa) }]));
  return { tenant: name, ...t, planes, registrosOkPorReferencia: porReferencia };
}

module.exports = { ENDPOINTS, MODES, getTenant, resetTenant, setScenarios, takeScenario, applyFailure, recordRegistration, recordInactivation, contractIssues, publicState };
