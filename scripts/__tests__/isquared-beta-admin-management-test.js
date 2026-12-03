// Tester management from the admin dashboard: service rules and the protected admin routes.
// Every test uses synthetic testers in an in-memory database.
const express = require('express');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { loadAgreement } = require('../isquared-beta/agreement.cjs');
const { openDatabase } = require('../isquared-beta/db.cjs');
const { createIsquaredBeta } = require('../isquared-beta/index.cjs');
const { BetaError, createBetaService } = require('../isquared-beta/service.cjs');
const { hashPassword } = require('../isquared-beta/security.cjs');

const TEST_PEPPER = '1234567890123456789012345678901234567890';
const ADMIN_PASS = 'admin-secret-password-123';

function eventCount(db) {
  return db.prepare('SELECT count(*) AS n FROM beta_events').get().n;
}

describe('isquared-beta service: admin tester management', () => {
  let db;
  let service;
  let agreement;
  let fakeNowMs;

  beforeEach(() => {
    fakeNowMs = Date.parse('2026-11-10T12:00:00.000Z');
    agreement = loadAgreement();
    db = openDatabase(':memory:').db;
    service = createBetaService({
      db,
      agreement,
      now: () => fakeNowMs,
      config: {
        mountPath: '/iSquared',
        pepper: TEST_PEPPER,
        sessionTtlMs: 12 * 3600_000,
        idleTimeoutMs: 240 * 60_000,
        visitGapMs: 30 * 60_000,
        adminSessionTtlMs: 8 * 3600_000,
        limits: {
          ipFailures: 50,
          ipWindowMs: 15 * 60_000,
          globalFailures: 500,
          globalWindowMs: 60 * 60_000,
          messageIpAttempts: 50,
          messageGlobalAttempts: 500,
          adminIpFailures: 5,
          adminGlobalFailures: 30,
        },
        admin: { username: 'admin', passwordHash: hashPassword('admin-password-123') },
      },
    });
    service.registerAgreement();
  });

  afterEach(() => db.close());

  const login = (code) =>
    service.authenticate({ code, accepted: true, agreementVersion: agreement.version, agreementDigest: agreement.digest });

  it('reports invalid manual codes as bad_code without creating or changing anything', () => {
    expect(() => service.createTester({ name: 'Short Code', code: 'AB1' })).toThrow(
      expect.objectContaining({ name: 'BetaError', code: 'bad_code' })
    );
    expect(() => service.findTester('Short Code')).toThrow(BetaError);

    const { tester } = service.createTester({ name: 'Keeps Code', code: 'KEEP55' });
    expect(() => service.rotateCode(tester.id, 'bad*code!')).toThrow(expect.objectContaining({ code: 'bad_code' }));
    expect(login('KEEP55').ok).toBe(true);
  });

  it('rejects every per-tester change for a missing tester inside the transaction, writing no event', () => {
    const before = eventCount(db);
    for (const change of [
      () => service.setActive(999, false),
      () => service.setExpiry(999, '2027-01-01'),
      () => service.setMessage(999, 'hello'),
      () => service.rotateCode(999),
      () => service.rotateCode(999, 'MISSING9'),
      () => service.getTesterMessage(999),
      () => service.setActive('1', false),
    ]) {
      expect(change).toThrow(expect.objectContaining({ code: 'not_found' }));
    }
    expect(eventCount(db)).toBe(before);
    expect(db.prepare('SELECT count(*) AS n FROM beta_testers').get().n).toBe(0);
  });

  it('refuses to rotate to the same code and does not revoke sessions', () => {
    const { tester } = service.createTester({ name: 'Same Code', code: 'HELLO7' });
    const auth = login('HELLO7');
    const before = eventCount(db);
    expect(() => service.rotateCode(tester.id, 'hel-lo 7')).toThrow(expect.objectContaining({ code: 'same_code' }));
    expect(service.validateSession(auth.token)).not.toBeNull();
    expect(eventCount(db)).toBe(before);

    const other = service.createTester({ name: 'Other Code', code: 'OTHER9' });
    expect(() => service.rotateCode(tester.id, 'OTHER9')).toThrow(expect.objectContaining({ code: 'duplicate_code' }));
    expect(service.validateSession(auth.token)).not.toBeNull();
    expect(other.tester.id).not.toBe(tester.id);

    const rotated = service.rotateCode(tester.id);
    expect(rotated.generated).toBe(true);
    expect(rotated.code).toHaveLength(12);
    expect(rotated.revokedSessions).toBe(1);
    expect(service.validateSession(auth.token)).toBeNull();
  });

  it('revokes only the target tester and does not restore revoked sessions on enable', () => {
    const a = service.createTester({ name: 'Tester A', code: 'AAAAA1' });
    const b = service.createTester({ name: 'Tester B', code: 'BBBBB2' });
    const aAuth = login('AAAAA1');
    const bAuth = login('BBBBB2');

    expect(service.setActive(a.tester.id, false).revokedSessions).toBe(1);
    expect(service.validateSession(aAuth.token)).toBeNull();
    expect(service.validateSession(bAuth.token)).not.toBeNull();
    expect(service.setActive(a.tester.id, true).revokedSessions).toBe(0);
    expect(service.validateSession(aAuth.token)).toBeNull();
    expect(login('AAAAA1').ok).toBe(true);

    service.rotateCode(b.tester.id, 'BNEW22');
    expect(service.validateSession(bAuth.token)).toBeNull();
    expect(login('BBBBB2').ok).toBe(false);
    expect(login('BNEW22').ok).toBe(true);
  });

  it('keeps the existing expiry parsing: rollover, clearing and past dates on update', () => {
    const { tester } = service.createTester({ name: 'Expiry Rules', code: 'EXPIR1' });
    expect(service.setExpiry(tester.id, '2027-02-30').expires_at).toBe('2027-03-02T23:59:59.999Z');
    for (const clear of [null, '', 'none', undefined]) {
      service.setExpiry(tester.id, '2027-01-01');
      expect(service.setExpiry(tester.id, clear).expires_at).toBeNull();
    }
    expect(() => service.setExpiry(tester.id, 'not a date')).toThrow(expect.objectContaining({ code: 'bad_expiry' }));
    expect(() => service.createTester({ name: 'Past', code: 'PAST11', expiresAt: '2026-11-09' })).toThrow(
      expect.objectContaining({ code: 'bad_expiry' })
    );
    // A past date is accepted on update and expires the tester immediately.
    const updated = service.setExpiry(tester.id, '2026-11-09');
    expect(service.adminTesterView(updated).status).toBe('expired');
  });

  it('lets an expiry extension resume an earlier session that was not revoked, within its own limits', () => {
    const { tester } = service.createTester({ name: 'Resume Tester', code: 'RESUME1' });
    const auth = login('RESUME1');
    expect(service.validateSession(auth.token)).not.toBeNull();

    // Moving the expiry into the past blocks the session but does not revoke it.
    service.setExpiry(tester.id, '2026-11-09');
    expect(service.validateSession(auth.token)).toBeNull();
    expect(db.prepare('SELECT revoked_at FROM beta_sessions').get().revoked_at).toBeNull();

    // Extending (or removing) the expiry lets that same session work again.
    service.setExpiry(tester.id, '2026-12-31');
    expect(service.validateSession(auth.token)).not.toBeNull();

    // A session is still capped at the tester expiry in force at login: extending later does not lengthen it.
    service.setExpiry(tester.id, '2026-11-10');
    const capped = login('RESUME1');
    expect(db.prepare('SELECT expires_at FROM beta_sessions WHERE token_hash IS NOT NULL ORDER BY created_at DESC, rowid DESC').get().expires_at)
      .toBe('2026-11-10T23:59:59.999Z');
    fakeNowMs = Date.parse('2026-11-11T00:30:00.000Z');
    service.setExpiry(tester.id, null);
    expect(service.validateSession(capped.token)).toBeNull();
  });

  it('accepts full 500-unit multibyte messages, rejects 501, and keeps message text out of stats and views', () => {
    const { tester } = service.createTester({ name: 'Message Size', code: 'MSIZE1' });
    const cjk = '一'.repeat(500);
    service.setMessage(tester.id, cjk);
    expect(service.getTesterMessage(tester.id)).toBe(cjk);
    const emoji = '\u{1F600}'.repeat(250);
    expect(emoji.length).toBe(500);
    service.setMessage(tester.id, emoji);
    expect(service.getTesterMessage(tester.id)).toBe(emoji);
    expect(() => service.setMessage(tester.id, `${emoji}x`)).toThrow(expect.objectContaining({ code: 'bad_message' }));
    expect(() => service.setMessage(tester.id, 'hi ‮ there')).toThrow(expect.objectContaining({ code: 'bad_message' }));

    const view = service.adminTesterView(service.getTester(tester.id));
    expect(Object.keys(view).sort()).toEqual(['active', 'expiresAt', 'hasMessage', 'id', 'name', 'status']);
    expect(view.hasMessage).toBe(true);
    const stats = JSON.stringify(service.stats({ days: 30 }));
    expect(stats).not.toContain('\u{1F600}');
    expect(stats).not.toContain('code_hash');
    expect(service.stats({ days: 30 }).testers[0]).toMatchObject({ active: true, hasMessage: true });

    service.setMessage(tester.id, '   \n ');
    expect(service.getTesterMessage(tester.id)).toBeNull();
    expect(service.stats({ days: 30 }).testers[0].hasMessage).toBe(false);
  });
});

function httpRequest(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      { hostname: u.hostname, port: u.port, path: `${u.pathname}${u.search}`, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function parseSetCookies(res) {
  const raw = res.headers['set-cookie'];
  const cookies = {};
  for (const item of Array.isArray(raw) ? raw : raw ? [raw] : []) {
    const match = item.match(/^([^=]+)=([^;]*)/);
    if (match) cookies[match[1].trim()] = match[2].trim();
  }
  return cookies;
}

const cookieHeader = (map) =>
  Object.entries(map)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');

describe('isquared-beta admin routes: tester management', () => {
  let beta;
  let server;
  let base;
  let cookies;
  let csrf;
  const logLines = [];
  const secrets = new Set();

  beforeAll(async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'isq-admin-manage-'));
    const webDir = path.join(tempDir, 'web');
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>Prototype</title>');
    const record = (...args) => logLines.push(args.map(String).join(' '));
    beta = createIsquaredBeta({
      appRoot: tempDir,
      env: {
        ISQUARED_BETA_CODE_PEPPER: TEST_PEPPER,
        ISQUARED_BETA_DB_PATH: ':memory:',
        ISQUARED_BETA_WEB_DIR: webDir,
        ISQUARED_BETA_INSECURE_COOKIES: '1',
        ISQUARED_ADMIN_USERNAME: 'admin',
        ISQUARED_ADMIN_PASSWORD_HASH: hashPassword(ADMIN_PASS),
      },
      logger: { log: record, error: record, warn: record },
    });
    const app = express();
    app.use(beta.config.mountPath, beta.router);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    const page = await httpRequest(`${base}/iSquared/admin/`);
    cookies = parseSetCookies(page);
    csrf = cookies.isq_csrf;
    const signIn = await httpRequest(`${base}/iSquared/admin/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: cookieHeader(cookies) },
      body: JSON.stringify({ username: 'admin', password: ADMIN_PASS }),
    });
    cookies.isq_admin = parseSetCookies(signIn).isq_admin;
    expect(cookies.isq_admin).toBeTruthy();
  });

  afterAll(async () => {
    // Nothing the tests created (codes or message text) may appear in server logs.
    for (const line of logLines) {
      for (const secret of secrets) expect(line).not.toContain(secret);
    }
    if (beta) beta.close();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  function post(route, body, { headers = {}, cookieMap = cookies, raw } = {}) {
    return httpRequest(`${base}/iSquared/admin/api${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: cookieHeader(cookieMap), ...headers },
      body: raw !== undefined ? raw : JSON.stringify(body),
    });
  }

  function readMessage(query, { headers = {}, cookieMap = cookies } = {}) {
    return httpRequest(`${base}/iSquared/admin/api/testers/message${query}`, {
      headers: { 'X-CSRF-Token': csrf, Cookie: cookieHeader(cookieMap), ...headers },
    });
  }

  function login(code) {
    const { agreement } = beta.service;
    const result = beta.service.authenticate({
      code,
      accepted: true,
      agreementVersion: agreement.version,
      agreementDigest: agreement.digest,
    });
    expect(result.ok).toBe(true);
    return result.token;
  }

  async function prototypeStatus(token) {
    const res = await httpRequest(`${base}/iSquared/Prototype`, { headers: { Accept: 'text/html', Cookie: `isq_beta=${token}` } });
    return res.status;
  }

  function lookup(code) {
    return httpRequest(`${base}/iSquared/api/personal-message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: cookieHeader({ isq_csrf: csrf }) },
      body: JSON.stringify({ code }),
    }).then((res) => res.json());
  }

  function snapshot(id) {
    return beta.db.prepare('SELECT name, code_hash, active, expires_at, personal_message FROM beta_testers WHERE id = ?').get(id);
  }

  it('protects every new mutation with origin, CSRF, media type, method and admin-session checks', async () => {
    const { tester } = beta.service.createTester({ name: 'Guarded Tester', code: 'GUARD1' });
    beta.service.setMessage(tester.id, 'guarded note');
    secrets.add('GUARD1');
    secrets.add('guarded note');
    const before = snapshot(tester.id);
    const testerCount = () => beta.db.prepare('SELECT count(*) AS n FROM beta_testers').get().n;
    const count = testerCount();
    const cases = [
      ['/testers/create', { name: 'Should Not Exist', codeMode: 'generate' }],
      ['/testers/rotate-code', { testerId: tester.id, codeMode: 'generate' }],
      ['/testers/active', { testerId: tester.id, active: false }],
      ['/testers/expiry', { testerId: tester.id, expiresAt: '2026-01-01' }],
      ['/testers/message', { testerId: tester.id, message: 'changed' }],
    ];
    for (const [route, body] of cases) {
      expect((await post(route, body, { cookieMap: { isq_csrf: csrf } })).status).toBe(401);
      expect((await post(route, body, { headers: { 'X-CSRF-Token': 'x'.repeat(43) } })).status).toBe(403);
      expect((await post(route, body, { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
      expect((await post(route, body, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
      expect((await post(route, body, { headers: { 'Content-Type': 'text/plain' } })).status).toBe(415);
      const testerOnly = { isq_csrf: csrf, isq_beta: login('GUARD1') };
      expect((await post(route, body, { cookieMap: testerOnly })).status).toBe(401);
      const wrongMethod = await httpRequest(`${base}/iSquared/admin/api${route}`, {
        method: 'PUT',
        headers: { Cookie: cookieHeader(cookies) },
      });
      expect(wrongMethod.status).toBe(405);
    }
    expect(snapshot(tester.id)).toEqual(before);
    expect(testerCount()).toBe(count);
  });

  it('creates testers with generated or manual codes and validates input types before mutating', async () => {
    const created = await post('/testers/create', { name: 'Generated Gina', codeMode: 'generate', expiresAt: null });
    expect(created.status).toBe(200);
    expect(created.headers['cache-control']).toContain('no-store');
    const data = created.json();
    secrets.add(data.code);
    expect(data.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(data.generated).toBe(true);
    expect(Object.keys(data.tester).sort()).toEqual(['active', 'expiresAt', 'hasMessage', 'id', 'name', 'status']);
    expect(data.tester).toMatchObject({ name: 'Generated Gina', status: 'invited', active: true, expiresAt: null, hasMessage: false });
    expect(created.text).not.toMatch(/code_hash|personal_message/);
    expect(await prototypeStatus(login(data.code))).toBe(200);

    const manual = await post('/testers/create', { name: 'Manual Max', codeMode: 'manual', code: 'max-77 q', expiresAt: '2027-02-30' });
    expect(manual.status).toBe(200);
    expect(manual.json()).toMatchObject({ code: 'MAX77Q', generated: false, tester: { expiresAt: '2027-03-02T23:59:59.999Z' } });
    secrets.add('MAX77Q');

    const rejects = [
      [{ name: 'manual max', codeMode: 'generate' }, 409, 'duplicate_name'],
      [{ name: 'Code Clash', codeMode: 'manual', code: 'MAX77Q' }, 409, 'duplicate_code'],
      [{ name: 42, codeMode: 'generate' }, 400, 'bad_name'],
      [{ name: ['Array'], codeMode: 'generate' }, 400, 'bad_name'],
      [{ name: '   ', codeMode: 'generate' }, 400, 'bad_name'],
      [{ name: 'No Mode' }, 400, 'bad_code'],
      [{ name: 'Blank Manual', codeMode: 'manual', code: '  ' }, 400, 'bad_code'],
      [{ name: 'Number Code', codeMode: 'manual', code: 12345 }, 400, 'bad_code'],
      [{ name: 'Both Choices', codeMode: 'generate', code: 'ABCDE' }, 400, 'bad_code'],
      [{ name: 'Weird Mode', codeMode: true }, 400, 'bad_code'],
      [{ name: 'Bad Manual', codeMode: 'manual', code: 'AB' }, 400, 'bad_code'],
      [{ name: 'Number Expiry', codeMode: 'generate', expiresAt: 20270101 }, 400, 'bad_expiry'],
      [{ name: 'Past Expiry', codeMode: 'generate', expiresAt: '2020-01-01' }, 400, 'bad_expiry'],
      [{ name: 'Junk Expiry', codeMode: 'generate', expiresAt: 'soon' }, 400, 'bad_expiry'],
    ];
    for (const [body, status, error] of rejects) {
      const res = await post('/testers/create', body);
      expect([body, res.status]).toEqual([body, status]);
      expect(res.json().error).toBe(error);
      expect(res.json().message).toEqual(expect.any(String));
    }
    expect(() => beta.service.findTester('Code Clash')).toThrow(BetaError);
    expect(() => beta.service.findTester('Bad Manual')).toThrow(BetaError);

    // Non-message routes keep the 2kb body limit.
    const oversized = await post('/testers/create', { name: 'x'.repeat(3000), codeMode: 'generate' });
    expect(oversized.status).toBe(400);
  });

  it('rotates codes, revokes only that tester, rejects the same code, and validates tester IDs', async () => {
    const a = beta.service.createTester({ name: 'Rotate A', code: 'ROTATEA1' });
    const b = beta.service.createTester({ name: 'Rotate B', code: 'ROTATEB1' });
    ['ROTATEA1', 'ROTATEB1', 'ROTATEA2'].forEach((code) => secrets.add(code));
    const aToken = login('ROTATEA1');
    const bToken = login('ROTATEB1');

    const same = await post('/testers/rotate-code', { testerId: a.tester.id, codeMode: 'manual', code: 'rotate-a1' });
    expect(same.status).toBe(409);
    expect(same.json().error).toBe('same_code');
    expect(await prototypeStatus(aToken)).toBe(200);

    const clash = await post('/testers/rotate-code', { testerId: a.tester.id, codeMode: 'manual', code: 'ROTATEB1' });
    expect(clash.status).toBe(409);
    expect(clash.json().error).toBe('duplicate_code');
    expect(await prototypeStatus(aToken)).toBe(200);

    const manual = await post('/testers/rotate-code', { testerId: a.tester.id, codeMode: 'manual', code: 'ROTATEA2' });
    expect(manual.status).toBe(200);
    expect(manual.headers['cache-control']).toContain('no-store');
    expect(manual.json()).toMatchObject({ code: 'ROTATEA2', generated: false, revokedSessions: 1, tester: { id: a.tester.id } });
    expect(await prototypeStatus(aToken)).toBe(401);
    expect(await prototypeStatus(bToken)).toBe(200);
    expect(beta.service.authenticate({ code: 'ROTATEA1', accepted: true, agreementVersion: beta.service.agreement.version, agreementDigest: beta.service.agreement.digest }).ok).toBe(false);

    const generated = await post('/testers/rotate-code', { testerId: a.tester.id, codeMode: 'generate' });
    expect(generated.status).toBe(200);
    const generatedCode = generated.json().code;
    secrets.add(generatedCode);
    expect(generatedCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(await prototypeStatus(login(generatedCode))).toBe(200);

    const invalid = await post('/testers/rotate-code', { testerId: a.tester.id, codeMode: 'manual', code: 'no!' });
    expect(invalid.status).toBe(400);
    expect(invalid.json().error).toBe('bad_code');
    for (const testerId of [String(a.tester.id), 1.5, 0, -1, null, 2 ** 53, [a.tester.id]]) {
      expect((await post('/testers/rotate-code', { testerId, codeMode: 'generate' })).status).toBe(400);
    }
    const missing = await post('/testers/rotate-code', { testerId: 987654, codeMode: 'generate' });
    expect(missing.status).toBe(404);
    expect(missing.json().error).toBe('not_found');
    expect(await prototypeStatus(bToken)).toBe(200);
  });

  it('enables and disables one tester without touching others or restoring revoked sessions', async () => {
    const a = beta.service.createTester({ name: 'Switch A', code: 'SWITCHA1' });
    beta.service.createTester({ name: 'Switch B', code: 'SWITCHB1' });
    secrets.add('SWITCHA1');
    secrets.add('SWITCHB1');
    const aToken = login('SWITCHA1');
    const bToken = login('SWITCHB1');

    for (const active of ['false', 0, null]) {
      expect((await post('/testers/active', { testerId: a.tester.id, active })).status).toBe(400);
    }
    const off = await post('/testers/active', { testerId: a.tester.id, active: false });
    expect(off.status).toBe(200);
    expect(off.json()).toMatchObject({ revokedSessions: 1, tester: { active: false, status: 'disabled' } });
    expect(await prototypeStatus(aToken)).toBe(401);
    expect(await prototypeStatus(bToken)).toBe(200);
    expect(await lookup('SWITCHA1')).toEqual({ message: null });

    const on = await post('/testers/active', { testerId: a.tester.id, active: true });
    expect(on.json()).toMatchObject({ revokedSessions: 0, tester: { active: true } });
    expect(await prototypeStatus(aToken)).toBe(401);
    expect(await prototypeStatus(login('SWITCHA1'))).toBe(200);
    expect((await post('/testers/active', { testerId: 987654, active: true })).status).toBe(404);
  });

  it('sets, clears and validates expiry with the service parsing rules', async () => {
    const { tester } = beta.service.createTester({ name: 'Expiry Route', code: 'EXPROUTE1' });
    secrets.add('EXPROUTE1');
    const token = login('EXPROUTE1');

    const past = await post('/testers/expiry', { testerId: tester.id, expiresAt: '2020-01-01' });
    expect(past.status).toBe(200);
    expect(past.json().tester).toMatchObject({ status: 'expired', expiresAt: '2020-01-01T23:59:59.999Z' });
    expect(await prototypeStatus(token)).toBe(401);

    // Documented semantics: the session was not revoked, so removing the expiry lets it resume.
    const cleared = await post('/testers/expiry', { testerId: tester.id, expiresAt: null });
    expect(cleared.json().tester.expiresAt).toBeNull();
    expect(await prototypeStatus(token)).toBe(200);

    expect((await post('/testers/expiry', { testerId: tester.id, expiresAt: 'none' })).json().tester.expiresAt).toBeNull();
    for (const expiresAt of [undefined, 20270101, true, { date: '2027-01-01' }, 'x'.repeat(65)]) {
      const res = await post('/testers/expiry', { testerId: tester.id, expiresAt });
      expect(res.status).toBe(400);
      expect(res.json().error).toBe('bad_expiry');
    }
    const junk = await post('/testers/expiry', { testerId: tester.id, expiresAt: 'whenever' });
    expect(junk.status).toBe(400);
    expect(junk.json().error).toBe('bad_expiry');
    expect((await post('/testers/expiry', { testerId: 987654, expiresAt: null })).status).toBe(404);
  });

  it('sets, replaces and clears messages, exposing text only through the protected on-demand read', async () => {
    const a = beta.service.createTester({ name: 'Message A', code: 'MESSAGEA1' });
    const b = beta.service.createTester({ name: 'Message B', code: 'MESSAGEB1' });
    const note = 'Welcome aboard, A! <b>not html</b>';
    [note, 'Second note for A', 'MESSAGEA1', 'MESSAGEB1'].forEach((value) => secrets.add(value));

    const set = await post('/testers/message', { testerId: a.tester.id, message: note });
    expect(set.status).toBe(200);
    expect(set.text).not.toContain('Welcome aboard');
    expect(set.json().tester).toMatchObject({ id: a.tester.id, hasMessage: true });
    expect(await lookup('MESSAGEA1')).toEqual({ message: note });
    expect(await lookup('MESSAGEB1')).toEqual({ message: null });
    expect(await lookup('NOBODY99')).toEqual({ message: null });

    const read = await readMessage(`?testerId=${a.tester.id}`);
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toContain('no-store');
    expect(read.json()).toEqual({ message: note });
    expect((await readMessage(`?testerId=${b.tester.id}`)).json()).toEqual({ message: null });

    expect((await readMessage(`?testerId=${a.tester.id}`, { headers: { 'X-CSRF-Token': '' } })).status).toBe(403);
    expect((await readMessage(`?testerId=${a.tester.id}`, { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await readMessage(`?testerId=${a.tester.id}`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
    expect((await readMessage(`?testerId=${a.tester.id}`, { cookieMap: { isq_csrf: csrf } })).status).toBe(401);
    for (const query of ['', '?testerId=abc', '?testerId=0', '?testerId=1.5', `?testerId=${a.tester.id}&testerId=${b.tester.id}`, '?testerId[x]=1', '?testerId=99999999999999999']) {
      expect([query, (await readMessage(query)).status]).toEqual([query, 400]);
    }
    expect((await readMessage('?testerId=987654')).status).toBe(404);

    // Summary JSON and dashboard HTML show only whether a message exists.
    const summary = await httpRequest(`${base}/iSquared/admin/api/summary`, { headers: { Cookie: cookieHeader(cookies) } });
    expect(summary.text).not.toContain('Welcome aboard');
    expect(summary.json().testers.find((row) => row.id === a.tester.id).hasMessage).toBe(true);
    const dashboard = await httpRequest(`${base}/iSquared/admin/`, { headers: { Cookie: cookieHeader(cookies) } });
    expect(dashboard.text).not.toContain('Welcome aboard');
    expect(dashboard.text).toContain(`data-tester-id="${a.tester.id}" data-tester-name="Message A" data-tester-active="1"`);

    await post('/testers/message', { testerId: a.tester.id, message: 'Second note for A' });
    expect(await lookup('MESSAGEA1')).toEqual({ message: 'Second note for A' });
    const clear = await post('/testers/message', { testerId: a.tester.id, message: '' });
    expect(clear.json().tester.hasMessage).toBe(false);
    expect(await lookup('MESSAGEA1')).toEqual({ message: null });

    for (const [message, error] of [[42, 'bad_message'], [null, 'bad_message'], ['x'.repeat(501), 'bad_message'], ['bad \u0007 bell', 'bad_message']]) {
      const res = await post('/testers/message', { testerId: a.tester.id, message });
      expect(res.status).toBe(400);
      expect(res.json().error).toBe(error);
    }
    expect((await post('/testers/message', { testerId: 987654, message: 'hi' })).status).toBe(404);
  });

  it('accepts a worst-case JSON-escaped 500-unit message and still caps the body size', async () => {
    const { tester } = beta.service.createTester({ name: 'Escaped Message', code: 'ESCAPED1' });
    secrets.add('ESCAPED1');
    const text = '一'.repeat(500);
    const escaped = `{"testerId":${tester.id},"message":"${'\\u4e00'.repeat(500)}"}`;
    expect(Buffer.byteLength(escaped)).toBeGreaterThan(3000);
    const res = await post('/testers/message', null, { raw: escaped });
    expect(res.status).toBe(200);
    expect(beta.service.getTesterMessage(tester.id)).toBe(text);

    const tooBig = await post('/testers/message', null, { raw: JSON.stringify({ testerId: tester.id, message: 'x'.repeat(5000) }) });
    expect(tooBig.status).toBe(400);
    expect(tooBig.json()).toEqual({ error: 'bad_request' });
  });

  it('answers a busy database with 503 and leaves the code unchanged', async () => {
    const { tester } = beta.service.createTester({ name: 'Busy Tester', code: 'BUSY1234' });
    secrets.add('BUSY1234');
    const before = snapshot(tester.id);
    const original = beta.service.rotateCode;
    beta.service.rotateCode = () => {
      const error = new Error('database is locked');
      error.code = 'SQLITE_BUSY';
      throw error;
    };
    try {
      const res = await post('/testers/rotate-code', { testerId: tester.id, codeMode: 'generate' });
      expect(res.status).toBe(503);
      expect(res.json().error).toBe('busy');
    } finally {
      beta.service.rotateCode = original;
    }
    expect(snapshot(tester.id)).toEqual(before);
  });

  it('renders the management controls with escaped names and keeps delete and the access switch', async () => {
    beta.service.createTester({ name: '<img src=x onerror=alert(1)>', code: 'ESCAPE77' });
    secrets.add('ESCAPE77');
    const dashboard = await httpRequest(`${base}/iSquared/admin/`, { headers: { Cookie: cookieHeader(cookies) } });
    const html = dashboard.text;
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    for (const id of ['create-form', 'code-reveal', 'manage-panel', 'manage-message', 'delete-panel', 'access-switch']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('It is not private.');
    expect(html).not.toContain('Creating testers, codes, expiry, and messages stays on the command line');
    expect(html).toContain('data-delete-tester');
  });
});
