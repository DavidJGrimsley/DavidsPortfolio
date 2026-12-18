const fs = require('node:fs');
const path = require('node:path');

const LOADER_ROUTES = [
  { pattern: /^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/api(?:\/index)?\/?$/, key: 'apiIndex' },
  { pattern: /^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/api\/([^/]+)\/?$/, key: 'apiDetail' },
  { pattern: /^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/mcp(?:\/index)?\/?$/, key: 'mcpIndex' },
  { pattern: /^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/mcp\/([^/]+)\/?$/, key: 'mcpDetail' },
];
const LOCAL_API_PAGES = new Set([
  '/api/registry',
  '/api/portfolio/[id]',
  '/api/public/[id]/[...segments]',
]);
const CACHE_CONTROL = 'no-cache, no-store, must-revalidate';

function findLoader(pathname) {
  for (const route of LOADER_ROUTES) {
    const match = route.pattern.exec(pathname);
    if (match) return { key: route.key, id: match[1] };
  }
  return null;
}

async function loadResponse(builders, loader, origin) {
  const headers = { 'Cache-Control': CACHE_CONTROL };
  try {
    const id = loader.id === undefined ? undefined : decodeURIComponent(loader.id);
    return Response.json(await builders[loader.key](origin, id), { headers });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500, headers }
    );
  }
}

function createBuiltApiDispatcher(serverBuildDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(serverBuildDir, '_expo/routes.json'), 'utf8'));
  const routes = manifest.apiRoutes
    .filter((route) => LOCAL_API_PAGES.has(route.page))
    .map((route) => ({ ...route, regex: new RegExp(route.namedRegex) }));

  return (request) => {
    const pathname = new URL(request.url).pathname;
    for (const route of routes) {
      const match = route.regex.exec(pathname);
      if (!match) continue;
      const params = Object.fromEntries(
        Object.entries(route.routeKeys).map(([key, group]) => [group, decodeURIComponent(match.groups[key])])
      );
      const { GET } = require(path.resolve(serverBuildDir, route.file));
      return GET(request, params);
    }
    throw new Error(`Missing built public data API route for ${pathname}`);
  };
}

function isLocalDataApi(pathname) {
  return /^\/api\/registry\/?$/.test(pathname) ||
    /^\/api\/portfolio\/[^/]+\/?$/.test(pathname) ||
    /^\/api\/public\/(?:quantum|quantum-echo-api)\/v1\/(?:portfolio\.json|health)\/?$/.test(pathname);
}

// Passenger replaces the TCP listen port with a Unix socket. Dispatch known
// loader and metadata GETs in process, so SSR never needs to re-enter its own
// Passenger request queue. Actual registry/MCP/Quantum upstream calls stay on fetch.
function createPublicFacingLoaderFetch({ builders, getOrigin, dispatchApi, baseFetch }) {
  return (input, init) => {
    const origin = getOrigin();
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const target = input instanceof Request ? input.url : String(input);
    if (origin && method === 'GET') {
      const url = new URL(target, origin);
      const requestOrigin = new URL(origin);
      // Expo's HTTP adapter constructs loader URLs from the unencrypted
      // Passenger socket, so an HTTPS public request may yield an HTTP URL
      // for its own host. Upgrade only our allowlisted internal GETs.
      const sameApp = url.origin === requestOrigin.origin ||
        (requestOrigin.protocol === 'https:' && url.protocol === 'http:' &&
          url.host === requestOrigin.host);
      if (sameApp) {
        const loader = findLoader(url.pathname);
        if (loader) return loadResponse(builders, loader, origin);
        if (isLocalDataApi(url.pathname)) {
          url.protocol = requestOrigin.protocol;
          const options = input instanceof Request ? new Request(input, init) : init;
          return dispatchApi(new Request(url, options));
        }
      }
    }
    if (origin && target.startsWith('/_expo/loaders/')) {
      return baseFetch(new URL(target, origin), init);
    }
    return baseFetch(input, init);
  };
}

module.exports = { LOADER_ROUTES, createBuiltApiDispatcher, createPublicFacingLoaderFetch, findLoader, loadResponse };
