// Escenarios de falla por "tenant".
// Cada tenant es un prefijo de URL (/t/<tenant>/...) con su propio estado, así un servicio QA
// puede apuntar a https://<mock>/t/qa-ct y forzar fallas sin afectar a quien usa la raíz (tenant "default").

const ENDPOINTS = ["login", "token", "productos", "registro", "logout"];

// ok           respuesta normal
// timeout      espera delayMs (por defecto 65 s, mayor que el timeout del cliente) y luego responde normal
// slow         espera delayMs y responde normal (latencia sin llegar al timeout)
// http500      500 con JSON de error
// http503      503 sin cuerpo
// http400      400 de negocio con JSON de error
// http401      401 (credenciales / token rechazados)
// error200     solo registro: 200 con mensajes ["ERROR", ...] (formato observado del proveedor)
// nocookie     solo login: 200 sin cookie sessionId
// malformed    200 con cuerpo que no es JSON
// drop         cierra la conexión sin responder
const MODES = ["ok", "timeout", "slow", "http500", "http503", "http400", "http401", "error200", "nocookie", "malformed", "drop"];

const tenants = new Map();

function newTenant() {
  return {
    scenarios: Object.fromEntries(ENDPOINTS.map((e) => [e, { mode: "ok", times: null, delayMs: null, after: 0 }])),
    calls: Object.fromEntries(ENDPOINTS.map((e) => [e, 0])),
    registrations: [],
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
    if (!ENDPOINTS.includes(endpoint)) { errors.push(`endpoint desconocido: ${endpoint}`); continue; }
    const mode = (cfg && cfg.mode) || "ok";
    if (!MODES.includes(mode)) { errors.push(`modo desconocido: ${mode}`); continue; }
    if (mode === "error200" && endpoint !== "registro") { errors.push("error200 solo aplica a registro"); continue; }
    if (mode === "nocookie" && endpoint !== "login") { errors.push("nocookie solo aplica a login"); continue; }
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

function recordRegistration(name, body, result) {
  const t = getTenant(name);
  t.registrations.push({
    at: new Date().toISOString(),
    referencia: body.referencia ?? null,
    paquete_id: body.paquete_id ?? body.paqueteId ?? null,
    // Solo los últimos 4 dígitos: el estado del mock es consultable por quien tenga la llave
    identificacion: body.identificacion ? `***${String(body.identificacion).slice(-4)}` : null,
    result,
  });
  if (t.registrations.length > 500) t.registrations.shift();
}

function publicState(name) {
  const t = getTenant(name);
  const porReferencia = {};
  for (const r of t.registrations) {
    if (r.result !== "OK") continue;
    porReferencia[r.referencia] = (porReferencia[r.referencia] || 0) + 1;
  }
  return { tenant: name, ...t, registrosOkPorReferencia: porReferencia };
}

module.exports = { ENDPOINTS, MODES, getTenant, resetTenant, setScenarios, takeScenario, applyFailure, recordRegistration, publicState };
