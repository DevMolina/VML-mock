const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { TEST_USER } = require("./data");
const { AUTH } = require("./leoncy");

const JWT_SECRET = process.env.JWT_SECRET || "mock-secret-via-rapida";
// La cookie sessionId de Leoncy QA vence en 1 día (sondeo A-01: Expires = login + 24 h)
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

// sessionId -> { userId, token, expiresAt }
const sessions = new Map();
// Tokens emitidos. Leoncy QA no invalida el token con el logout (sondeo A-05) y su JWT no trae "exp" (A-02)
const tokens = new Set();

function createSession(userId) {
  const sessionId = crypto.randomBytes(16).toString("hex");
  const expiresAt = Date.now() + SESSION_TTL_MS;

  // Mismos claims que el token real (A-02): nombre, correo, admin, tokenId, iat; sin vencimiento
  const token = jwt.sign(
    { nombre: TEST_USER.nombre, correo: TEST_USER.email, admin: TEST_USER.admin, tokenId: TEST_USER.tokenId, sid: sessionId },
    JWT_SECRET,
  );

  sessions.set(sessionId, { userId, token, expiresAt });
  tokens.add(token);
  if (tokens.size > 5000) tokens.delete(tokens.values().next().value);

  return { sessionId, token };
}

function getSessionToken(sessionId) {
  const session = sessions.get(sessionId);
  if (!session || session.expiresAt < Date.now()) {
    return null;
  }
  return session.token;
}

// Cierra la sesión (la cookie deja de servir para pedir token). El token ya emitido sigue válido, como en Leoncy QA (A-05)
function destroySession(sessionId) {
  return sessions.delete(sessionId);
}

// El cliente consumidor solo envía `Authorization: Bearer {jwt}` en listar-paquetes, registro-bro e inactivar/activar.
// Respuestas de Leoncy QA: sin token → 403 (D-40); token inválido → 401 (A-04)
function requireAuth(req, res, next) {
  const authHeader = req.headers["authorization"] || "";
  const [scheme, token] = authHeader.split(" ");

  if (scheme !== "Bearer" || !token) {
    return res.status(403).json(AUTH.sinToken);
  }

  try {
    jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json(AUTH.tokenInvalido);
  }
  if (!tokens.has(token)) {
    return res.status(401).json(AUTH.tokenInvalido);
  }

  req.userId = TEST_USER.id;
  next();
}

module.exports = {
  createSession,
  getSessionToken,
  destroySession,
  requireAuth,
  sessions,
};
