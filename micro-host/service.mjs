import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const bridge = readFileSync(new URL('./bridge.js', import.meta.url), 'utf8');
const client = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
const maxHtml = 256 * 1024,
  maxState = 64 * 1024;
const hash = (value) => createHash('sha256').update(value).digest();
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
async function json(req, limit) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    fail(415, 'Send application/json');
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) fail(413, 'Request too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    fail(400, 'Invalid JSON');
  }
}
function stateText(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(400, 'State must be a JSON object');
  const data = JSON.stringify(value);
  if (Buffer.byteLength(data) > maxState) fail(413, 'App state exceeds 64 KiB');
  return data;
}

export function openHost({ path, token, now = Date.now, capacity = 100 }) {
  if (typeof token !== 'string' || token.length < 32)
    throw new Error('Set MICRO_HOST_TOKEN to a random secret of at least 32 characters');
  const expected = hash('Bearer ' + token);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // A dedicated DB with FULL auto-vacuum returns unused trailing pages on commit.
  db.exec(`PRAGMA auto_vacuum=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS apps (
      id TEXT PRIMARY KEY, html TEXT NOT NULL, expires INTEGER NOT NULL,
      state TEXT NOT NULL, close_hash BLOB NOT NULL, revision INTEGER NOT NULL DEFAULT 0
    ); CREATE INDEX IF NOT EXISTS expiry ON apps(expires);`);
  const sweep = () => db.prepare('DELETE FROM apps WHERE expires <= ?').run(now());
  sweep();
  const timer = setInterval(sweep, 30000);
  timer.unref();
  const server = createServer(async (req, res) => {
    const send = (status, value, type = 'application/json') => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.writeHead(status, { 'Content-Type': type });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    };
    try {
      const route = req.url?.split('?')[0] || '';
      if (req.method === 'GET' && route === '/health') return send(200, { ready: true });
      if (req.method === 'GET' && route === '/bridge.js')
        return send(200, bridge, 'text/javascript');
      if (route === '/apps' && req.method === 'POST') {
        if (!timingSafeEqual(expected, hash(req.headers.authorization || '')))
          fail(401, 'Publisher credential required');
        const input = await json(req, maxHtml * 3);
        const { html, ttlSeconds = 86400, state = {} } = input ?? {};
        if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > maxHtml)
          fail(400, 'Provide up to 256 KiB of HTML');
        if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 2592000)
          fail(400, 'Lifetime must be 1 to 2592000 seconds');
        const data = stateText(state);
        sweep();
        const id = randomBytes(24).toString('hex');
        const finishToken = randomBytes(32).toString('base64url');
        const expires = now() + ttlSeconds * 1000;
        const insert = db.prepare(
          'INSERT INTO apps(id,html,expires,state,close_hash) SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM apps) < ?',
        );
        if (!insert.run(id, html, expires, data, hash('Bearer ' + finishToken), capacity).changes)
          fail(409, 'Host capacity reached');
        return send(201, {
          id,
          path: '/a/' + id,
          finishToken,
          expiresAt: new Date(expires).toISOString(),
        });
      }
      const match = /^\/a\/([a-f0-9]{48})(?:\/(page|state))?$/.exec(route);
      if (!match) fail(404, 'Unavailable');
      const [, id, resource] = match;
      if (req.method === 'DELETE' && !resource) {
        const credential = hash(req.headers.authorization || '');
        if (!timingSafeEqual(expected, credential)) {
          const row = db.prepare('SELECT close_hash FROM apps WHERE id=?').get(id);
          if (!row || !timingSafeEqual(credential, row.close_hash))
            fail(401, 'Finish or publisher credential required');
        }
        db.prepare('DELETE FROM apps WHERE id=?').run(id);
        return send(200, { closed: true });
      }
      if (resource === 'state' && req.method === 'PUT') {
        const { revision, state } = (await json(req, maxState + 1024)) ?? {};
        if (!Number.isSafeInteger(revision) || revision < 0) fail(400, 'Expected a state revision');
        const data = stateText(state);
        const changed = db
          .prepare(
            'UPDATE apps SET state=?, revision=revision+1 WHERE id=? AND expires>? AND revision=?',
          )
          .run(data, id, now(), revision).changes;
        if (changed) return send(200, { revision: revision + 1, state });
        if (db.prepare('SELECT 1 FROM apps WHERE id=? AND expires>?').get(id, now()))
          fail(409, 'State changed. Read the latest revision and reapply your change.');
        fail(404, 'App closed or expired');
      }
      if (req.method !== 'GET') fail(405, 'Unsupported method');
      const columns = resource === 'page' ? 'html' : resource === 'state' ? 'state,revision' : 'id';
      const row = db
        .prepare('SELECT ' + columns + ' FROM apps WHERE id=? AND expires>?')
        .get(id, now());
      if (!row) fail(404, 'App closed or expired');
      if (resource === 'state')
        return send(200, { revision: row.revision, state: JSON.parse(row.state) });
      if (resource === 'page') {
        res.setHeader(
          'Content-Security-Policy',
          "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        );
        return send(
          200,
          row.html.replace('<!-- studio:db -->', () => '<script>' + client + '</script>'),
          'text/html; charset=utf-8',
        );
      }
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; frame-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      );
      return send(
        200,
        `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shared micro-app</title><style>body{margin:0}iframe{display:block;width:100%;height:100dvh;border:0}</style><iframe title="Shared application" sandbox="allow-scripts allow-downloads"></iframe><script src="/bridge.js"></script></html>`,
        'text/html; charset=utf-8',
      );
    } catch (error) {
      if (!error.status) console.error('Micro-app host request failed', error.code || error.name);
      if (!res.destroyed)
        send(error.status || 500, { error: error.status ? error.message : 'Host error' });
    }
  });
  server.on('close', () => {
    clearInterval(timer);
    db.close();
  });
  return { server, sweep };
}
