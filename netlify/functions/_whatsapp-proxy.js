'use strict';

const HOP_BY_HOP = new Set([
  'connection', 'content-length', 'host', 'keep-alive', 'proxy-authenticate',
  'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade',
  'accept-encoding'
]);

function response(statusCode, error) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify({ ok: false, error })
  };
}

async function route(event, functionName, localHandler) {
  if (process.env.WHATSAPP_SERVER_MODE === 'true') return localHandler(event);
  const base = String(process.env.WHATSAPP_SERVER_BACKEND_URL || '').trim().replace(/\/+$/, '');
  if (!base) return localHandler(event);

  const bridgeSecret = String(process.env.WHATSAPP_BRIDGE_SECRET || '');
  if (bridgeSecret.length < 32) {
    console.error('WhatsApp bridge is configured without a sufficiently long shared secret');
    return response(503, 'La conexión segura con WhatsApp no está configurada.');
  }

  try {
    const target = new URL(`${base}/functions/${encodeURIComponent(functionName)}`);
    for (const [key, value] of Object.entries(event.queryStringParameters || {})) {
      if (value !== undefined && value !== null) target.searchParams.set(key, String(value));
    }
    const headers = {};
    for (const [key, value] of Object.entries(event.headers || {})) {
      if (!HOP_BY_HOP.has(key.toLowerCase()) && value !== undefined && value !== null) {
        headers[key] = String(value);
      }
    }
    headers['X-ThinkStore-Bridge'] = bridgeSecret;

    const method = String(event.httpMethod || 'POST').toUpperCase();
    let body;
    if (event.body !== undefined && event.body !== null && !['GET', 'HEAD'].includes(method)) {
      body = event.isBase64Encoded
        ? Buffer.from(String(event.body), 'base64')
        : String(event.body);
    }

    const upstream = await fetch(target, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      signal: AbortSignal.timeout(25000),
      redirect: 'manual'
    });
    const text = await upstream.text();
    const outHeaders = { 'Cache-Control': 'no-store' };
    const contentType = upstream.headers.get('content-type');
    if (contentType) outHeaders['Content-Type'] = contentType;
    return { statusCode: upstream.status, headers: outHeaders, body: text };
  } catch (error) {
    console.error(`WhatsApp server proxy failed (${functionName}):`, String(error?.message || error));
    return response(503, 'El servidor de WhatsApp no está disponible. Se reintentará.');
  }
}

module.exports = { route };
