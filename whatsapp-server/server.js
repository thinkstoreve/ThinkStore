'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

process.env.WHATSAPP_SERVER_MODE = 'true';

const routes = new Map([
  'whatsapp-admin', 'whatsapp-workspace', 'whatsapp-media', 'whatsapp-webhook',
  'whatsapp-us-webhook', 'whatsapp-service-relay', 'whatsapp-debt-reminders',
  'whatsapp-leads', 'instagram-admin', 'instagram-webhook',
  'instagram-process-background'
].map(name => [name, require(`../netlify/functions/${name}`).handler]));

const port = Number(process.env.WHATSAPP_SERVER_PORT || 8091);
const host = process.env.WHATSAPP_SERVER_BIND || '127.0.0.1';
const bridgeSecret = String(process.env.WHATSAPP_BRIDGE_SECRET || '');
const maxBodyBytes = 12 * 1024 * 1024;

function sameSecret(received) {
  if (bridgeSecret.length < 32 || !received) return false;
  const a = crypto.createHash('sha256').update(bridgeSecret).digest();
  const b = crypto.createHash('sha256').update(String(received)).digest();
  return crypto.timingSafeEqual(a, b);
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body || '');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/healthz') {
    const ready = bridgeSecret.length >= 32 && !!process.env.WHATSAPP_LOCAL_SUPABASE_URL && !!process.env.WHATSAPP_LOCAL_SUPABASE_SERVICE_ROLE_KEY;
    return send(res, ready ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ ok: ready, service: 'thinkstore-whatsapp' }));
  }

  if (!sameSecret(req.headers['x-thinkstore-bridge'])) {
    return send(res, 403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ ok: false, error: 'forbidden' }));
  }

  const match = /^\/functions\/([a-z0-9-]+)$/.exec(url.pathname);
  const handler = match && routes.get(match[1]);
  if (!handler) {
    return send(res, 404, { 'Content-Type': 'application/json' }, JSON.stringify({ ok: false, error: 'not_found' }));
  }

  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBodyBytes) {
        req.destroy();
        return send(res, 413, { 'Content-Type': 'application/json' }, JSON.stringify({ ok: false, error: 'payload_too_large' }));
      }
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const queryStringParameters = Object.fromEntries(url.searchParams.entries());
    const event = {
      httpMethod: req.method,
      path: url.pathname,
      headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v || '')])),
      queryStringParameters,
      body: rawBody
    };
    const result = await handler(event);
    const status = Number(result?.statusCode) || 500;
    const headers = { 'Cache-Control': 'no-store' };
    for (const [key, value] of Object.entries(result?.headers || {})) {
      if (value !== undefined && value !== null && !['content-length', 'connection', 'transfer-encoding'].includes(key.toLowerCase())) {
        headers[key] = String(value);
      }
    }
    return send(res, status, headers, String(result?.body || ''));
  } catch (error) {
    console.error('WhatsApp server request failed:', String(error?.message || error));
    if (!res.headersSent) return send(res, 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      JSON.stringify({ ok: false, error: 'service_unavailable' }));
    res.destroy();
  }
});

server.requestTimeout = 60000;
server.headersTimeout = 65000;
server.keepAliveTimeout = 5000;
server.listen(port, host, () => console.log(`ThinkStore WhatsApp listening on ${host}:${port}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
