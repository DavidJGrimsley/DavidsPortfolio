/** @jest-environment node */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createBuiltApiDispatcher, createPublicFacingLoaderFetch, findLoader, loadResponse,
} = require('../public-facing-loader-dispatch.cjs');

const origin = 'https://portfolio.example';

it('dispatches relative SSR loaders and their nested metadata requests without a listening HTTP server', async () => {
  const baseFetch = jest.fn(async () => { throw new Error('Unexpected network request'); });
  const dispatchApi = jest.fn(async request => {
    const url = new URL(request.url);
    if (url.pathname === '/api/registry') return Response.json({ servers: ['quantum'] });
    return Response.json({ name: 'Quantum API' });
  });
  let fetch;
  const builders = {
    apiIndex: async requestOrigin => {
      const registry = await fetch(`${requestOrigin}/api/registry?type=api`);
      expect(await registry.json()).toEqual({ servers: ['quantum'] });
      const portfolio = await fetch(`${requestOrigin}/api/portfolio/quantum`);
      return { apis: [await portfolio.json()] };
    },
    apiDetail: async (requestOrigin, id) => ({ requestOrigin, id }),
  };
  fetch = createPublicFacingLoaderFetch({ builders, getOrigin: () => origin, dispatchApi, baseFetch });

  const result = await fetch('/_expo/loaders/(tabs)/public-facing/api/index');
  expect(result.ok).toBe(true);
  expect(await result.json()).toEqual({ apis: [{ name: 'Quantum API' }] });
  expect(await (await fetch('/_expo/loaders/public-facing/api/quantum')).json())
    .toEqual({ requestOrigin: origin, id: 'quantum' });
  expect(dispatchApi).toHaveBeenCalledTimes(2);
  expect(baseFetch).not.toHaveBeenCalled();
});

it('dispatches only known metadata GETs on the active request origin', async () => {
  const dispatchApi = jest.fn(async () => Response.json({ ok: true }));
  const baseFetch = jest.fn(async () => Response.json({ external: true }));
  const fetch = createPublicFacingLoaderFetch({ builders: {}, getOrigin: () => origin, dispatchApi, baseFetch });
  await fetch(`${origin}/api/public/quantum/v1/portfolio.json`);
  await fetch(`${origin}/api/public/quantum/v1/health`);
  await fetch(`${origin}/api/public/quantum/v1/gates/run`, { method: 'POST' });
  await fetch('https://upstream.example/api/registry');
  await fetch(`${origin}/secret/registry.json`);
  expect(dispatchApi).toHaveBeenCalledTimes(2);
  expect(baseFetch).toHaveBeenCalledTimes(3);
});

it('upgrades same-host HTTP metadata requests from an HTTPS reverse-proxied loader', async () => {
  const dispatchApi = jest.fn(async request => Response.json({ url: request.url, accept: request.headers.get('accept') }));
  const baseFetch = jest.fn(async () => Response.json({ external: true }));
  const builders = {
    mcpIndex: async requestOrigin => ({ requestOrigin }),
  };
  const fetch = createPublicFacingLoaderFetch({ builders, getOrigin: () => origin, dispatchApi, baseFetch });
  const loader = await fetch('http://portfolio.example/_expo/loaders/public-facing/mcp');
  expect(await loader.json()).toEqual({ requestOrigin: origin });
  const request = new Request('http://portfolio.example/api/registry?type=mcp', {
    headers: { Accept: 'application/json' },
  });
  expect(await (await fetch(request)).json()).toEqual({
    url: `${origin}/api/registry?type=mcp`,
    accept: 'application/json',
  });
  await fetch('http://portfolio.example/api/public/quantum/v1/portfolio.json');
  expect(dispatchApi.mock.calls[1][0].url).toBe(`${origin}/api/public/quantum/v1/portfolio.json`);
  await fetch('http://upstream.example/api/registry');
  await fetch('http://portfolio.example/unrelated');
  expect(dispatchApi).toHaveBeenCalledTimes(2);
  expect(baseFetch).toHaveBeenCalledTimes(2);
});

it('returns the same JSON error status for failed loader data', async () => {
  const builders = { mcpIndex: async () => { throw new Error('metadata unavailable'); } };
  const response = await loadResponse(builders, findLoader('/_expo/loaders/public-facing/mcp'), origin);
  expect(response.status).toBe(500);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect(await response.json()).toEqual({ error: 'metadata unavailable' });
});

it('invokes the exported API route using its Expo manifest and decoded route parameters', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-data-dispatch-'));
  try {
    fs.mkdirSync(path.join(root, '_expo'));
    fs.writeFileSync(path.join(root, '_expo/routes.json'), JSON.stringify({
      apiRoutes: [
        {
          file: 'public.cjs',
          page: '/api/public/[id]/[...segments]',
          namedRegex: '^/api/public/(?<id>[^/]+?)(?:/(?<segments>.+?))?(?:/)?$',
          routeKeys: { id: 'id', segments: 'segments' },
        },
      ],
    }));
    fs.writeFileSync(path.join(root, 'public.cjs'), 'exports.GET=(request, params)=>Response.json({url: request.url, params});');
    const dispatcher = createBuiltApiDispatcher(root);
    const url = `${origin}/api/public/quantum/v1/portfolio.json`;
    expect(await (await dispatcher(new Request(url))).json()).toEqual({
      url,
      params: { id: 'quantum', segments: 'v1/portfolio.json' },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
