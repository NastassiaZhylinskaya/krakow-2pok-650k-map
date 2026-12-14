#!/usr/bin/env node
/*
 * Деплой статической карты на Render через официальный API.
 * Авторизация: device flow (как в render-cli) — скрипт печатает ссылку,
 * вы подтверждаете её в браузере, скрипт сам продолжает деплой.
 *
 * Запуск:  node render_deploy.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');

const CLIENT_ID = '429024F5E608930E2A65EF92591A25CC';
const API = 'https://api.render.com/v1';
const HOME = os.homedir();
const CLI_CFG = path.join(HOME, '.render', 'cli.yaml');
const TOKEN_CACHE = path.join(__dirname, '.render_token.json');
const GRANT_CACHE = path.join(__dirname, '.render_grant.json');

const REPO = 'https://github.com/NastassiaZhylinskaya/krakow-2pok-650k-map';
const SERVICE_NAME = 'krakow-2pok-650k-map';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function req(method, url, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = body ? JSON.stringify(body) : null;
    const r = https.request({
      hostname: u.hostname, path: u.pathname + u.search, method,
      headers: Object.assign(
        { 'User-Agent': 'krakow-map-deploy/1.0', 'Accept': 'application/json' },
        data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        token ? { 'Authorization': 'Bearer ' + token } : {}
      )
    }, res => {
      let txt = '';
      res.on('data', c => txt += c);
      res.on('end', () => {
        let json = null; try { json = txt ? JSON.parse(txt) : null; } catch (e) {}
        if (res.statusCode >= 200 && res.statusCode < 300) resolve({ status: res.statusCode, json, txt });
        else reject(Object.assign(new Error(`HTTP ${res.statusCode}: ${txt.slice(0, 500)}`), { status: res.statusCode, txt }));
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

function readFileSafe(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return ''; } }

function existingTokens() {
  const y = readFileSafe(CLI_CFG);
  const key = (y.match(/key:\s*(\S+)/) || [])[1];
  const rt = (y.match(/refreshtoken:\s*(\S+)/) || [])[1];
  let cache = {}; try { cache = JSON.parse(readFileSafe(TOKEN_CACHE) || '{}'); } catch (e) {}
  return { key: cache.key || key, refresh: cache.refresh || rt };
}

async function tryRefresh(refresh) {
  if (!refresh) return null;
  try {
    const r = await req('POST', `${API}/token/refresh/`, { body: { grant_type: 'refresh_token', refresh_token: refresh } });
    if (r.json && r.json.access_token) return r.json;
  } catch (e) { /* invalid_grant */ }
  return null;
}

async function deviceAuth() {
  // reuse pending grant if any
  let grant = null;
  try { grant = JSON.parse(readFileSafe(GRANT_CACHE) || 'null'); } catch (e) {}
  const fresh = grant && grant.createdAt && (Date.now() - grant.createdAt < (grant.expires_in - 20) * 1000);
  if (!fresh) {
    const g = await req('POST', `${API}/device-grant`, { body: { client_id: CLIENT_ID } });
    grant = Object.assign(g.json, { createdAt: Date.now() });
    fs.writeFileSync(GRANT_CACHE, JSON.stringify(grant));
  }
  console.log('\n=== АВТОРИЗАЦИЯ RENDER ===');
  console.log('Открой в браузере ссылку и подтверди доступ:');
  console.log('  ' + grant.verification_uri_complete);
  console.log('  (код: ' + grant.user_code + ')');
  console.log('Жду подтверждения... (ссылка действует ' + Math.round(grant.expires_in / 60) + ' мин)');

  const deadline = Date.now() + grant.expires_in * 1000;
  while (Date.now() < deadline) {
    await sleep(3000);
    try {
      const r = await req('POST', `${API}/device-token`, {
        body: { client_id: CLIENT_ID, device_code: grant.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }
      });
      if (r.json && r.json.access_token) {
        fs.rmSync(GRANT_CACHE, { force: true });
        return { key: r.json.access_token, refresh: r.json.refresh_token };
      }
    } catch (e) {
      if (/authorization_pending/i.test(e.txt || e.message)) continue;
      if (/slow_down/i.test(e.txt || e.message)) { await sleep(3000); continue; }
      // expired/invalid grant -> new grant next run
      fs.rmSync(GRANT_CACHE, { force: true });
      throw e;
    }
  }
  fs.rmSync(GRANT_CACHE, { force: true });
  throw new Error('Срок действия ссылки истёк — запусти скрипт ещё раз, он выдаст новую ссылку.');
}

async function getToken() {
  let { key, refresh } = existingTokens();
  if (key) {
    try { await req('GET', `${API}/owners?limit=1`, { token: key }); return key; } catch (e) { /* expired */ }
  }
  const fresh = await tryRefresh(refresh);
  if (!fresh) {
    const t = await deviceAuth();
    fs.writeFileSync(TOKEN_CACHE, JSON.stringify(t));
    return t.key;
  }
  fs.writeFileSync(TOKEN_CACHE, JSON.stringify({ key: fresh.access_token, refresh: fresh.refresh_token }));
  return fresh.access_token;
}

async function main() {
  const token = await getToken();
  console.log('✓ Авторизация Render OK');

  // owners
  const owners = (await req('GET', `${API}/owners?limit=20`, { token })).json || [];
  const owner = owners.map(o => o.owner || o)[0];
  if (!owner) throw new Error('Не найден owner в аккаунте Render');
  console.log('✓ Owner:', owner.name, owner.id);

  // existing service?
  let svc = null;
  const list = (await req('GET', `${API}/services?limit=50&name=${encodeURIComponent(SERVICE_NAME)}`, { token })).json || [];
  for (const it of list) {
    const s = it.service || it;
    if (s.name === SERVICE_NAME) { svc = s; break; }
  }

  if (!svc) {
    console.log('→ Создаю статический сайт из публичного репозитория...');
    const body = {
      type: 'static_site',
      name: SERVICE_NAME,
      ownerId: owner.id,
      repo: REPO,
      branch: 'main',
      autoDeploy: 'yes',
      serviceDetails: {
        buildCommand: '',
        publishPath: '.',
        pullRequestPreviewsEnabled: 'no'
      }
    };
    try {
      const created = (await req('POST', `${API}/services`, { token, body })).json || {};
      svc = created.service || created;
      console.log('✓ Сервис создан:', svc.id);
    } catch (e) {
      console.error('✗ Не удалось создать сервис:', e.message);
      throw e;
    }
  } else {
    console.log('✓ Сервис уже существует:', svc.id, '— запускаю новый деплой');
    await req('POST', `${API}/services/${svc.id}/deploys`, { token, body: { clearCache: 'do_not_clear' } }).catch(e => console.error('  (deploy trigger):', e.message));
  }

  const serviceId = svc.id;
  const url = (svc.serviceDetails && svc.serviceDetails.url) || `https://${SERVICE_NAME}.onrender.com`;
  console.log('→ Жду завершения деплоя...');
  const deadline = Date.now() + 8 * 60 * 1000;
  let status = 'unknown';
  while (Date.now() < deadline) {
    await sleep(6000);
    try {
      const d = (await req('GET', `${API}/services/${serviceId}/deploys?limit=1`, { token })).json || [];
      const dep = d[0] && (d[0].deploy || d[0]);
      if (dep) {
        status = dep.status;
        process.stdout.write(`  статус: ${status}\n`);
        if (status === 'live') break;
        if (['build_failed', 'update_failed', 'canceled', 'deactivated'].includes(status)) break;
      }
    } catch (e) { console.log('  (poll):', e.message); }
  }

  console.log('\n=========================================');
  console.log(status === 'live' ? '✓ ДЕПЛОЙ ГОТОВ' : '⚠ Статус деплоя: ' + status);
  console.log('URL:', url);
  console.log('Dashboard:', `https://dashboard.render.com/web/${serviceId}`);
  console.log('=========================================');
}

main().catch(e => { console.error('\nОШИБКА:', e.message); process.exit(1); });
