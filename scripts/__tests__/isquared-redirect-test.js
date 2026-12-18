const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const {
  ISQUARED_PROTOTYPE_URL,
  createIsquaredRedirect,
} = require('../isquared-redirect.cjs');

const REDIRECT_PATHS = [
  '/iSquared',
  '/iSquared/',
  '/isquared/Prototype',
  '/ISQUARED/anything',
  '/iSquared/admin/',
  '/iSquared/api/x',
];

const UNCHANGED_PATHS = [
  '/portfolio/software-development/isquared',
  '/isquaredfoo',
];

function httpRequest(url, { method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: async () => Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function withApp(env, run) {
  const app = express();
  const redirect = createIsquaredRedirect(env);
  if (redirect) app.use(redirect);
  app.use((req, res) => {
    res.status(200).type('text/plain').send(`next:${req.path}`);
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

describe('iSquared prototype redirect', () => {
  test('server.js mounts the redirect before the private beta and keeps the beta', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
    const redirectAt = source.indexOf('app.use(isquaredRedirect)');
    const betaAt = source.indexOf('app.use(isquaredBeta.config.mountPath, isquaredBeta.router)');
    expect(redirectAt).toBeGreaterThan(-1);
    expect(betaAt).toBeGreaterThan(redirectAt);
    expect(source).toContain("require('./scripts/isquared-beta/index.cjs')");
    expect(source).toContain('createIsquaredBeta');
    expect(fs.existsSync(path.join(__dirname, '../isquared-beta/index.cjs'))).toBe(true);
  });

  test('flag off leaves /iSquared paths on the next handler', async () => {
    await withApp({}, async (baseUrl) => {
      for (const pathname of [...REDIRECT_PATHS, ...UNCHANGED_PATHS]) {
        const res = await httpRequest(`${baseUrl}${pathname}`);
        expect(res.status).toBe(200);
        expect(res.headers.location).toBeUndefined();
        expect(await res.text()).toBe(`next:${pathname}`);
      }
    });
  });

  test.each(['false', '0', 'TRUE', 'yes', ''])(
    'ISQUARED_REDIRECT=%j does not redirect',
    async (flag) => {
      await withApp({ ISQUARED_REDIRECT: flag, ISQUARED_REDIRECT_STATUS: '301' }, async (baseUrl) => {
        const res = await httpRequest(`${baseUrl}/iSquared/admin/`);
        expect(res.status).toBe(200);
        expect(res.headers.location).toBeUndefined();
      });
    }
  );

  test.each(['true', '1'])('ISQUARED_REDIRECT=%s redirects iSquared paths to the public prototype', async (flag) => {
    await withApp({ ISQUARED_REDIRECT: flag }, async (baseUrl) => {
      for (const pathname of REDIRECT_PATHS) {
        const res = await httpRequest(`${baseUrl}${pathname}`);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe(ISQUARED_PROTOTYPE_URL);
        expect(res.headers['cache-control']).toBe('no-store');
      }
    });
  });

  test('POST and HEAD to an iSquared subpath redirect too', async () => {
    await withApp({ ISQUARED_REDIRECT: 'true' }, async (baseUrl) => {
      const post = await httpRequest(`${baseUrl}/iSquared/api/x`, { method: 'POST' });
      expect(post.status).toBe(302);
      expect(post.headers.location).toBe(ISQUARED_PROTOTYPE_URL);

      const head = await httpRequest(`${baseUrl}/iSquared/admin/`, { method: 'HEAD' });
      expect(head.status).toBe(302);
      expect(head.headers.location).toBe(ISQUARED_PROTOTYPE_URL);
    });
  });

  test('redirect drops the original query string', async () => {
    await withApp({ ISQUARED_REDIRECT: 'true' }, async (baseUrl) => {
      const res = await httpRequest(`${baseUrl}/iSquared/Prototype?s=q1`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(ISQUARED_PROTOTYPE_URL);
    });
  });

  test('portfolio and prefix-lookalike paths stay put when the flag is on', async () => {
    await withApp({ ISQUARED_REDIRECT: 'true' }, async (baseUrl) => {
      for (const pathname of UNCHANGED_PATHS) {
        const res = await httpRequest(`${baseUrl}${pathname}`);
        expect(res.status).toBe(200);
        expect(res.headers.location).toBeUndefined();
        expect(await res.text()).toBe(`next:${pathname}`);
      }
    });
  });

  test('ISQUARED_REDIRECT_STATUS defaults to 302 and can be 301', async () => {
    await withApp({ ISQUARED_REDIRECT: 'true' }, async (baseUrl) => {
      const res = await httpRequest(`${baseUrl}/iSquared/`);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(ISQUARED_PROTOTYPE_URL);
    });

    await withApp(
      { ISQUARED_REDIRECT: '1', ISQUARED_REDIRECT_STATUS: '301' },
      async (baseUrl) => {
        const res = await httpRequest(`${baseUrl}/ISQUARED/anything`);
        expect(res.status).toBe(301);
        expect(res.headers.location).toBe(ISQUARED_PROTOTYPE_URL);
        expect(res.headers['cache-control']).toBeUndefined();
      }
    );

    await withApp(
      { ISQUARED_REDIRECT: 'true', ISQUARED_REDIRECT_STATUS: '200' },
      async (baseUrl) => {
        const res = await httpRequest(`${baseUrl}/iSquared/api/x`);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe(ISQUARED_PROTOTYPE_URL);
      }
    );
  });
});
