const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "..", "data", "requests.db");

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    ip TEXT,
    headers TEXT,
    query TEXT,
    params TEXT,
    body TEXT,
    cookies TEXT
  )
`);

const insertStmt = db.prepare(`
  INSERT INTO requests (created_at, method, path, ip, headers, query, params, body, cookies)
  VALUES (@created_at, @method, @path, @ip, @headers, @query, @params, @body, @cookies)
`);

// No guardar secretos: contraseñas, tokens, cookies de sesión ni la llave de administración
const SECRET_BODY_KEYS = new Set(["password", "authCredential", "token"]);
const SECRET_HEADERS = new Set(["authorization", "cookie", "x-mock-admin-key"]);

function redactObject(obj, keys) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    out[k] = keys.has(k.toLowerCase()) || keys.has(k) ? `[oculto: ${String(v).length} car.]` : v;
  }
  return out;
}

function logRequest(req) {
  const cookies = Object.fromEntries(Object.keys(req.cookies || {}).map((k) => [k, "[oculto]"]));
  insertStmt.run({
    created_at: new Date().toISOString(),
    method: req.method,
    path: req.originalUrl,
    ip: req.ip,
    headers: JSON.stringify(redactObject(req.headers, SECRET_HEADERS)),
    query: JSON.stringify(req.query || {}),
    params: JSON.stringify(req.params || {}),
    body: JSON.stringify(redactObject(req.body, SECRET_BODY_KEYS)),
    cookies: JSON.stringify(cookies),
  });
}

function getRequests(limit = 100) {
  const rows = db
    .prepare("SELECT * FROM requests ORDER BY id DESC LIMIT ?")
    .all(limit);

  return rows.map((row) => ({
    ...row,
    headers: JSON.parse(row.headers),
    query: JSON.parse(row.query),
    params: JSON.parse(row.params),
    body: JSON.parse(row.body),
    cookies: JSON.parse(row.cookies),
  }));
}

module.exports = { logRequest, getRequests };
