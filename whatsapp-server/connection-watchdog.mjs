// ThinkStore: opt-in WhatsApp Cloud API connection watchdog (Node.js 20+).
// Read-only Meta GET; never registers, reconnects, resends or changes a number.
// On ThinkServer, use the existing private whatsapp-server/.env.
// Example (one instance, every 5 min, via a systemd timer or cron + flock):
// node --env-file=.env connection-watchdog.mjs /var/lib/thinkstore/wa-health.json
// Create the state directory privately; retain it across service restarts.
// Email is optional: set WA_HEALTH_ALERT_TO and WA_HEALTH_ALERT_FROM explicitly
// (verified Resend sender), plus existing RESEND_API_KEY. No email otherwise.
// Run node connection-watchdog.mjs --self-test for offline classification tests.
// A connected result is NOT proof of end-to-end message delivery. Before/after
// changing phones, check this status AND send/receive a controlled test. If Meta
// disconnects coexistence, preserve the outbox/history and use its official
// Embedded Signup flow once cleared by support; do not call /register.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

function classify(http, body) {
  const code = Number(body?.error?.code);
  if (code === 133010) return 'disconnected';
  if (http === 401 || code === 190) return 'authentication_error';
  if (http === 403 || [10, 200].includes(code)) return 'permission_error';
  if (http < 200 || http >= 300 || body?.error) return 'unknown';
  const status = String(body?.status || '').toUpperCase();
  if (status === 'CONNECTED') return 'connected';
  if (status === 'DISCONNECTED') return 'disconnected';
  return 'unknown';
}

function advance(previous, status) {
  const count = previous.observed === status ? (previous.count || 0) + 1 : 1;
  const confirmed = count >= 2 ? status : (previous.confirmed || 'unknown');
  return { observed: status, count, confirmed, lastAlert: previous.lastAlert || null,
    checkedAt: new Date().toISOString() };
}

async function probe() {
  const id = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const version = process.env.WHATSAPP_GRAPH_VERSION || '';
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!/^\d+$/.test(id) || !/^v\d+\.\d+$/.test(version) || !token) return 'configuration_error';
  try {
    const response = await fetch('https://graph.facebook.com/' + version + '/' + id + '?fields=status', {
      method: 'GET', headers: { Authorization: 'Bearer ' + token },
      redirect: 'error', signal: AbortSignal.timeout(12000)
    });
    return classify(response.status, await response.json().catch(() => ({})));
  } catch { return 'unknown'; }
}

async function notify(state) {
  const { WA_HEALTH_ALERT_TO: to, WA_HEALTH_ALERT_FROM: from, RESEND_API_KEY: key } = process.env;
  if (!to || !from || !key) return false;
  // Do not include tokens, phone IDs, customer information or API payloads.
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject: 'ThinkStore WhatsApp: ' + state.confirmed,
        text: 'Estado confirmado: ' + state.confirmed + '. Revisar el panel de Meta y ThinkServer. No registrar nuevamente el numero de coexistencia. Una prueba de envio y recepcion es necesaria tras recuperar el enlace.' })
    });
    return response.ok;
  } catch { return false; }
}

async function main() {
  if (process.argv[2] === '--self-test') {
    assert.equal(classify(200, { status: 'CONNECTED' }), 'connected');
    assert.equal(classify(200, { status: 'DISCONNECTED' }), 'disconnected');
    assert.equal(classify(400, { error: { code: 133010 } }), 'disconnected');
    assert.equal(classify(400, { error: { code: 190 } }), 'authentication_error');
    assert.equal(classify(403, {}), 'permission_error');
    assert.equal(classify(500, {}), 'unknown');
    assert.equal(classify(200, {}), 'unknown');
    const first = advance({ confirmed: 'connected' }, 'disconnected');
    assert.equal(first.confirmed, 'connected');
    assert.equal(advance(first, 'disconnected').confirmed, 'disconnected');
    console.log('9 assertions passed'); return;
  }
  if (!process.argv[2]) throw new Error('Private persistent state path required');
  const file = resolve(process.argv[2]);
  let previous = {};
  try { previous = JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const state = advance(previous, await probe());
  // First confirmed healthy observation establishes baseline without an email.
  if (state.count >= 2 && state.confirmed !== state.lastAlert) {
    if (!state.lastAlert && state.confirmed === 'connected') state.lastAlert = 'connected';
    else if (await notify(state)) state.lastAlert = state.confirmed;
  }
  const temp = file + '.' + process.pid + '.tmp';
  await writeFile(temp, JSON.stringify(state) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temp, file);
  console.log(JSON.stringify(state));
  if (state.confirmed !== 'connected') process.exitCode = 2;
}
main().catch(() => { console.error('WhatsApp watchdog failed; inspect private configuration and state directory.'); process.exitCode = 1; });
