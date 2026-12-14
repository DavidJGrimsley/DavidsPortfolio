#!/usr/bin/env node

const path = require('path');
const fs = require('node:fs');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const express = require('express');
const compression = require('compression');
const morgan = require('morgan');
const { createRequestHandler } = require('expo-server/adapter/express');
const { loadFirstEnvFile } = require('./scripts/env-loader.cjs');
const { assertSsrBuild } = require('./scripts/assert-ssr-build.cjs');
const { registerWebPreview } = require('./scripts/web-preview-lease.cjs');
const { createIsquaredBeta } = require('./scripts/isquared-beta/index.cjs');
const { createIsquaredRedirect } = require('./scripts/isquared-redirect.cjs');

const loadedEnv = loadFirstEnvFile({ cwd: __dirname, prefix: '[startup]' });

const CLIENT_BUILD_DIR = path.join(__dirname, 'dist/client');
const SERVER_BUILD_DIR = path.join(__dirname, 'dist/server');
const ROUTES_MANIFEST_PATH = path.join(SERVER_BUILD_DIR, '_expo/routes.json');
const BUILD_METADATA_PATH = path.join(CLIENT_BUILD_DIR, '__djsportfolio_build.json');
const SERVICE_WORKER_PATH = path.join(CLIENT_BUILD_DIR, 'sw.js');
const port = process.env.PORT || 3000;

// Expo SDK 57 uses relative loader URLs during Node SSR. Resolve those
// requests against this server's loopback origin so dynamic pages can render.
const nodeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  if (typeof input === 'string' && input.startsWith('/_expo/loaders/')) {
    const headers = new Headers(init?.headers);
    const siteOrigin = parseOriginValue(
      process.env.EXPO_PUBLIC_SITE_ORIGIN || process.env.EXPO_PUBLIC_SITE_URL
    );
    if (siteOrigin) {
      const siteUrl = new URL(siteOrigin);
      headers.set('X-Forwarded-Host', siteUrl.host);
      headers.set('X-Forwarded-Proto', siteUrl.protocol.slice(0, -1));
    }
    return nodeFetch(new URL(input, `http://127.0.0.1:${port}`), { ...init, headers });
  }
  return nodeFetch(input, init);
};

const app = express();
const PUBLIC_RUNTIME_ENV_KEYS = [
  'EXPO_PUBLIC_PUBLIC_FACING_DEBUG',
  'EXPO_PUBLIC_QUANTUM_API_BASE_URL',
  'EXPO_PUBLIC_QUANTUM_API_KEY',
  'EXPO_PUBLIC_QUANTUM_RUNTIME_PROXY_BASE_URL',
  'EXPO_PUBLIC_SITE_ORIGIN',
  'EXPO_PUBLIC_SITE_URL',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_SUPABASE_AUTH_FLOW',
  'EXPO_PUBLIC_SUPABASE_KEY',
  'EXPO_PUBLIC_SUPABASE_URL',
];
const HOSTED_ENV_FILES = new Set(['.env.test', '.env.production', '.env.plesk']);
const HOSTED_RUNTIME_REQUIRED_ENV_KEYS = [
  'EXPO_PUBLIC_SITE_ORIGIN',
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_QUANTUM_API_BASE_URL',
  'QUANTUM_BACKEND_API_KEY',
];
const HOSTED_RUNTIME_DEPRECATED_ENV_KEYS = ['QUANTUM_UPSTREAM_URL'];
const ENABLE_LOCAL_QUANTUM_PROXY = process.env.ENABLE_LOCAL_QUANTUM_PROXY !== 'false';
const DEFAULT_QUANTUM_UPSTREAM_BASE_URL_LOCAL = 'http://127.0.0.1:8000/v1';
const DISALLOWED_QUANTUM_BACKEND_PROXY_PATHS = ['/keys', '/ibm/profiles'];
const STAGING_HOST_CLEAR_SITE_DATA_MARKERS = ['quizzical-hofstadter.', '.plesk.page'];
const QUANTUM_API_DOCS_PATH = '/public-facing/api/quantum';
const QUANTUM_API_MARKDOWN_PATH = '/public-facing/api/quantum.md';
const LLMS_TXT_PATH = '/llms.txt';
const quantumIntegrationDocsManifest = require('./src/constants/json/quantum-integration-docs.json');
const agentGuidesManifest = require('./src/constants/json/agent-guides.json');
const DOCUMENTATION_LINKS = new Map([
  ...agentGuidesManifest.guides.map((guide) => [guide.path, guide.markdownPath]),
  [QUANTUM_API_DOCS_PATH, QUANTUM_API_MARKDOWN_PATH],
  ...quantumIntegrationDocsManifest.docs.map((doc) => [doc.path, doc.markdownPath]),
]);
const MARKDOWN_CANONICAL_PATHS = new Map(
  [...DOCUMENTATION_LINKS].map(([htmlPath, markdownPath]) => [markdownPath, htmlPath])
);

function buildPublicRuntimeConfig() {
  return PUBLIC_RUNTIME_ENV_KEYS.reduce((config, key) => {
    if (typeof process.env[key] === 'string') {
      config[key] = process.env[key];
    }

    return config;
  }, {});
}

function getExpoCssAssets() {
  try {
    const routesManifest = JSON.parse(fs.readFileSync(ROUTES_MANIFEST_PATH, 'utf8'));
    const cssAssets = routesManifest?.assets?.css;

    if (!Array.isArray(cssAssets)) {
      return [];
    }

    return cssAssets.filter((asset) => typeof asset === 'string' && asset.length > 0);
  } catch {
    return [];
  }
}

function buildCssBootstrapScript() {
  const cssAssets = getExpoCssAssets();

  return `(() => {
  try {
    const assets = ${JSON.stringify(cssAssets)};
    for (const href of assets) {
      const exists = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
        .some((link) => link.getAttribute('href') === href);
      if (exists) continue;

      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.setAttribute('data-djsportfolio-css-bootstrap', '');
      document.head.appendChild(link);
    }
  } catch {}
})();
`;
}

function parseSiteOriginOrThrow(rawSiteOrigin) {
  let parsed;
  try {
    parsed = new URL(rawSiteOrigin);
  } catch {
    throw new Error('[startup] EXPO_PUBLIC_SITE_ORIGIN must be a valid absolute URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('[startup] EXPO_PUBLIC_SITE_ORIGIN must use http:// or https://.');
  }

  const hasNonRootPath = parsed.pathname !== '/' && parsed.pathname !== '';
  if (hasNonRootPath || parsed.search || parsed.hash) {
    throw new Error(
      '[startup] EXPO_PUBLIC_SITE_ORIGIN must be an origin without path, query, or hash (for example: "https://example.com").'
    );
  }

  return parsed;
}

function isLoopbackHostname(hostname) {
  const normalized = String(hostname || '').toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1' || normalized === '[::1]';
}

function shouldClearStagingSiteData(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return false;
  }

  const host = String(req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (!STAGING_HOST_CLEAR_SITE_DATA_MARKERS.every((marker) => host.includes(marker))) {
    return false;
  }

  const accept = String(req.headers.accept || '');
  return accept.includes('text/html');
}

function assertHostedRuntimeEnvHealth() {
  if (!HOSTED_ENV_FILES.has(loadedEnv.sourceFile)) {
    return;
  }

  const missingKeys = HOSTED_RUNTIME_REQUIRED_ENV_KEYS.filter(
    (key) => !String(process.env[key] || '').trim()
  );
  if (missingKeys.length > 0) {
    console.warn(
      `[startup] ${loadedEnv.sourceFile} is missing environment variables: ${missingKeys.join(', ')}`
    );
  }

  const deprecatedKeys = HOSTED_RUNTIME_DEPRECATED_ENV_KEYS.filter((key) =>
    Boolean(String(process.env[key] || '').trim())
  );
  if (deprecatedKeys.length > 0) {
    if (loadedEnv.sourceFile === '.env.plesk') {
      console.warn(
        `[startup] Ignoring deprecated legacy .env.plesk variables: ${deprecatedKeys.join(', ')}`
      );
    } else {
      console.warn(
        `[startup] Hosted env contains deprecated environment variables that are ignored: ${deprecatedKeys.join(', ')}`
      );
    }
  }

  const rawSiteOrigin = String(process.env.EXPO_PUBLIC_SITE_ORIGIN || '').trim();
  if (rawSiteOrigin) {
    try {
      const parsedSiteOrigin = parseSiteOriginOrThrow(rawSiteOrigin);
      if (isLoopbackHostname(parsedSiteOrigin.hostname)) {
        console.warn(
          `[startup] ${loadedEnv.sourceFile} uses a loopback EXPO_PUBLIC_SITE_ORIGIN; browser runtime origin will be used for hosted redirects.`
        );
      }
    } catch (error) {
      console.warn(error instanceof Error ? error.message : String(error));
    }
  }

  console.log(`[startup] Hosted env ${loadedEnv.sourceFile} finished runtime checks.`);
}

function normalizeQuantumUpstreamBaseUrl() {
  const raw = process.env.EXPO_PUBLIC_QUANTUM_API_BASE_URL
    ? String(process.env.EXPO_PUBLIC_QUANTUM_API_BASE_URL).trim()
    : '';

  if (raw.length > 0) {
    const trimmed = raw.replace(/\/+$/, '');
    return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
  }

  return process.env.NODE_ENV === 'production' ? null : DEFAULT_QUANTUM_UPSTREAM_BASE_URL_LOCAL;
}

const QUANTUM_UPSTREAM_BASE_URL = normalizeQuantumUpstreamBaseUrl();
app.set('trust proxy', true);
app.use(compression());
app.disable('x-powered-by');
app.use(morgan('tiny'));
assertHostedRuntimeEnvHealth();

app.use((req, res, next) => {
  if (shouldClearStagingSiteData(req)) {
    res.setHeader('Clear-Site-Data', '"cache"');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  }

  next();
});

// Optional redirect of /iSquared (any case, any subpath, including /admin and /api)
// to the public prototype. Off unless ISQUARED_REDIRECT is "true" or "1".
// Mounted before the private beta so those paths never reach the gate. The beta
// router, database, and admin stay in place; unsetting the flag restores today.
const isquaredRedirect = createIsquaredRedirect();
if (isquaredRedirect) {
  app.use(isquaredRedirect);
}

// iSquared private beta: access-code login, sessions, usage tracking and the authenticated
// prototype files. Mounted before static serving so nothing under /iSquared can bypass it.
// Stays off (and the site unchanged) unless ISQUARED_BETA_CODE_PEPPER is configured.
const isquaredBeta = createIsquaredBeta({ appRoot: __dirname });
if (isquaredBeta.enabled) {
  app.use(isquaredBeta.config.mountPath, isquaredBeta.router);
}

function assertBuildArtifact(filePath, description) {
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `${description} not found at ${filePath}. ` +
        'Run "npm run serve:prod:fresh" for a local production rebuild and server start, ' +
        'or run "npm run build:web:deploy" before "npm run serve:prod" to serve an existing dist.'
    );
  }
}

assertBuildArtifact(CLIENT_BUILD_DIR, 'Client build directory');
assertBuildArtifact(SERVER_BUILD_DIR, 'Server build directory');
assertBuildArtifact(ROUTES_MANIFEST_PATH, 'Generated Expo routes manifest');
assertBuildArtifact(BUILD_METADATA_PATH, 'Build metadata');
assertSsrBuild(SERVER_BUILD_DIR);

function normalizeRemoteAddress(address) {
  const normalized = String(address || '').toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return normalized.slice(7);
  }
  return normalized;
}

function isLoopbackAddress(address) {
  const normalized = normalizeRemoteAddress(address);
  return normalized === '::1' || normalized === '127.0.0.1' || normalized.startsWith('127.');
}

function isLocalhostRequest(req) {
  if (!ENABLE_LOCAL_QUANTUM_PROXY) {
    return false;
  }

  const remoteAddress = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : req.ip;
  return isLoopbackAddress(remoteAddress);
}

function getHeaderValue(value) {
  if (!value) {
    return '';
  }

  if (Array.isArray(value)) {
    return value.filter(Boolean).join(', ');
  }

  return String(value);
}

function getFirstHeaderValue(value) {
  if (!value) {
    return '';
  }

  if (Array.isArray(value)) {
    return value.find(Boolean) || '';
  }

  return String(value);
}

function normalizeRequestProtocol(value) {
  const normalized = String(value || '').trim().replace(/:$/, '').toLowerCase();
  return normalized === 'http' || normalized === 'https' ? normalized : '';
}

function parseOriginValue(value) {
  const raw = String(value || '').trim();
  if (!raw) {
    return null;
  }

  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function sameOriginHost(left, right) {
  try {
    return new URL(left).host.toLowerCase() === new URL(right).host.toLowerCase();
  } catch {
    return false;
  }
}

function isHttpsHostedHostname(hostname) {
  const normalized = String(hostname || '').toLowerCase();
  return (
    normalized === 'davidjgrimsley.com' ||
    normalized === 'www.davidjgrimsley.com' ||
    normalized.endsWith('.plesk.page')
  );
}

function canonicalizeHostedOrigin(origin) {
  if (!origin) {
    return null;
  }

  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === 'http:' &&
      !isLoopbackHostname(parsed.hostname) &&
      isHttpsHostedHostname(parsed.hostname)
    ) {
      parsed.protocol = 'https:';
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function buildQuantumProxyHeaders(req, options = {}) {
  const headers = new Headers();
  const accept = getHeaderValue(req.headers.accept);
  const contentType = getFirstHeaderValue(req.headers['content-type']);
  const authorization = getFirstHeaderValue(req.headers.authorization);
  const apiKey = options.apiKey ?? getFirstHeaderValue(req.headers['x-api-key']);
  const requestId = getFirstHeaderValue(req.headers['x-request-id']);

  headers.set('Accept', accept || 'application/json');

  if (contentType) {
    headers.set('Content-Type', contentType);
  }

  if (authorization) {
    headers.set('Authorization', authorization);
  }

  if (apiKey) {
    headers.set('X-API-Key', apiKey);
  }

  if (requestId) {
    headers.set('X-Request-ID', requestId);
  }

  return headers;
}

function getRequestOrigin(req) {
  const configuredSiteOrigin =
    parseOriginValue(process.env.EXPO_PUBLIC_SITE_ORIGIN) ||
    parseOriginValue(process.env.EXPO_PUBLIC_SITE_URL);
  const forwardedProto =
    normalizeRequestProtocol(getFirstHeaderValue(req.headers['x-forwarded-proto']).split(',')[0]) ||
    normalizeRequestProtocol(getFirstHeaderValue(req.headers['x-forwarded-protocol']).split(',')[0]) ||
    normalizeRequestProtocol(getFirstHeaderValue(req.headers['x-forwarded-scheme']).split(',')[0]);
  const forwardedHost = (
    getFirstHeaderValue(req.headers['x-forwarded-host']) ||
    getFirstHeaderValue(req.headers['x-original-host'])
  )
    .split(',')[0]
    .trim();
  const host = forwardedHost || getFirstHeaderValue(req.headers.host).split(',')[0].trim();
  const protocol = forwardedProto || normalizeRequestProtocol(req.protocol) || 'http';

  if (!host) {
    const fallbackPort = String(process.env.PORT || 3000);
    return `http://127.0.0.1:${fallbackPort}`;
  }

  const requestOrigin = canonicalizeHostedOrigin(`${protocol}://${host}`);
  if (
    configuredSiteOrigin &&
    (sameOriginHost(configuredSiteOrigin, requestOrigin) || sameOriginHost(configuredSiteOrigin, `http://${host}`))
  ) {
    return configuredSiteOrigin;
  }

  return requestOrigin || `${protocol}://${host}`;
}

async function fetchJsonOrThrow(url) {
  const response = await fetch(url, {
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }

  return response.json();
}

async function fetchRegistry(origin, type) {
  const response = await fetchJsonOrThrow(`${origin}/api/registry?type=${encodeURIComponent(type)}`);
  return response?.data || response;
}

async function fetchPortfolio(origin, id) {
  return fetchJsonOrThrow(`${origin}/api/portfolio/${encodeURIComponent(id)}`);
}

async function buildApiIndexLoaderPayload(origin) {
  const registry = await fetchRegistry(origin, 'api');
  const apiServers = Array.isArray(registry?.servers) ? registry.servers : [];
  const apiCards = await Promise.all(
    apiServers.map(async (server) => {
      try {
        const wrapped = await fetchPortfolio(origin, server.id);
        const portfolio = wrapped?.data?.portfolio ?? wrapped;
        const api = portfolio?.api;
        if (!api) {
          return null;
        }

        return {
          id: api.id || server.id,
          name: api.name,
          version: api.version,
          icon: api.icon ?? '',
          description: api.description ?? '',
          baseUrl: api.baseUrl,
          docsUrl: api.docsUrl,
          healthUrl: api.healthUrl,
          status: api.status,
          featured: api.featured,
          tags: api.tags ?? [],
          uptime: api.uptime,
          endpoints: Array.isArray(portfolio?.endpoints) ? portfolio.endpoints.length : 0,
        };
      } catch {
        return null;
      }
    })
  );

  return {
    apis: apiCards.filter(Boolean),
    fromCache: false,
    loadedAt: new Date().toISOString(),
    method: 'data-loader',
  };
}

async function buildApiDetailLoaderPayload(origin, id) {
  const result = await fetchPortfolio(origin, id);
  if (!result?.success) {
    throw new Error(result?.error || `Failed to fetch API portfolio for ${id}`);
  }

  return {
    portfolio: result.data.portfolio,
    registryEntry: result.data.registryEntry,
    loadedAt: result.fetchedAt,
    source: result.source,
    params: { id },
    method: 'data-loader',
  };
}

async function buildMcpIndexLoaderPayload(origin) {
  const registry = await fetchRegistry(origin, 'mcp');
  const mcpServers = Array.isArray(registry?.servers) ? registry.servers : [];
  const mcpCards = await Promise.all(
    mcpServers.map(async (server) => {
      try {
        const wrapped = await fetchPortfolio(origin, server.id);
        const portfolio = wrapped?.data?.portfolio ?? wrapped;
        const mcp = portfolio?.mcp ?? portfolio?.server;
        if (!mcp) {
          return null;
        }

        return {
          id: server.id,
          name: mcp.name || server.id,
          version: mcp.version || '1.0.0',
          icon: mcp.icon ?? '',
          description: mcp.description ?? '',
          status: mcp.status || 'active',
          featured: mcp.featured ?? false,
          tags: mcp.tags ?? [],
          resources: Array.isArray(portfolio?.resources) ? portfolio.resources.length : 0,
          tools: Array.isArray(portfolio?.tools) ? portfolio.tools.length : 0,
          prompts: Array.isArray(portfolio?.prompts) ? portfolio.prompts.length : 0,
        };
      } catch {
        return null;
      }
    })
  );

  return {
    servers: mcpCards.filter(Boolean),
    loadedAt: new Date().toISOString(),
  };
}

async function buildMcpDetailLoaderPayload(origin, id) {
  const result = await fetchPortfolio(origin, id);
  if (!result?.success) {
    throw new Error(result?.error || `Failed to fetch MCP portfolio for ${id}`);
  }

  return {
    portfolio: result.data.portfolio,
    registryEntry: result.data.registryEntry,
    loadedAt: result.fetchedAt,
    source: result.source,
    params: { id },
    method: 'data-loader',
  };
}

async function proxyToQuantumOrigin(req, res, targetUrl, options = {}) {
  const abortController = new AbortController();
  const abortUpstream = () => {
    abortController.abort();
  };

  req.on('aborted', abortUpstream);
  res.on('close', abortUpstream);

  try {
    const headers = buildQuantumProxyHeaders(req, options);

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const response = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: hasBody ? Readable.toWeb(req) : undefined,
      duplex: hasBody ? 'half' : undefined,
      redirect: 'manual',
      signal: abortController.signal,
    });

    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'connection') return;
      res.setHeader(key, value);
    });

    if (!response.body) {
      res.end();
      return;
    }

    await pipeline(Readable.fromWeb(response.body), res);
  } catch (error) {
    if (abortController.signal.aborted || req.destroyed) {
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    const message = error instanceof Error ? error.message : String(error);
    if (!res.headersSent) {
      res.status(502).json({ error: 'Quantum proxy failed', message });
      return;
    }

    if (!res.writableEnded) {
      res.destroy(error instanceof Error ? error : undefined);
    }
  } finally {
    req.off('aborted', abortUpstream);
    res.off('close', abortUpstream);
  }
}

function isDisallowedQuantumBackendProxyPath(pathname) {
  return DISALLOWED_QUANTUM_BACKEND_PROXY_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isUserKeyQuantumBackendPath(pathname) {
  return pathname === '/jobs/circuits' || pathname.startsWith('/jobs/');
}

function buildSafeQuantumBackendProxySearch(pathname, searchParams) {
  const query = new URLSearchParams(searchParams);

  if (pathname === '/list_backends') {
    const provider = String(query.get('provider') || '').trim().toLowerCase();
    const simulatorOnly = query.get('simulator_only');

    if (!provider) {
      query.set('provider', 'aer');
    }

    if (!simulatorOnly && query.get('provider') !== 'ibm') {
      query.set('simulator_only', 'true');
    }
  }

  const serialized = query.toString();
  return serialized ? `?${serialized}` : '';
}

app.use('/api/quantum-backend', async (req, res, next) => {
  if (!isLocalhostRequest(req)) {
    return next();
  }

  if (!QUANTUM_UPSTREAM_BASE_URL) {
    return next();
  }

  const requestUrl = new URL(req.originalUrl, 'http://localhost');
  const suffix = requestUrl.pathname.slice('/api/quantum-backend'.length);
  let normalizedSuffix = suffix.startsWith('/') ? suffix : `/${suffix}`;
  if (normalizedSuffix === '/v1' || normalizedSuffix.startsWith('/v1/')) {
    normalizedSuffix = normalizedSuffix.slice(3);
    if (normalizedSuffix.length > 0 && !normalizedSuffix.startsWith('/')) {
      normalizedSuffix = `/${normalizedSuffix}`;
    }
  }

  if (isDisallowedQuantumBackendProxyPath(normalizedSuffix)) {
    res.status(403).json({
      error: 'proxy_path_disallowed',
      message:
        'This route is intentionally blocked on quantum-backend. Call the upstream endpoint directly with user JWT.',
    });
    return;
  }

  const requiresUserApiKey = isUserKeyQuantumBackendPath(normalizedSuffix);
  const userApiKey = getFirstHeaderValue(req.headers['x-api-key']).trim();
  const backendApiKey = process.env.QUANTUM_BACKEND_API_KEY?.trim() ?? '';
  const apiKey = requiresUserApiKey ? userApiKey : backendApiKey;

  if (requiresUserApiKey && !apiKey) {
    res.status(401).json({
      error: 'user_api_key_required',
      message: 'IBM hardware routes require your own Quantum API key in X-API-Key.',
    });
    return;
  }

  if (!requiresUserApiKey && !apiKey) {
    res.status(500).json({
      error: 'proxy_not_configured',
      message: 'QUANTUM_BACKEND_API_KEY is missing on the server.',
    });
    return;
  }

  const targetUrl = `${QUANTUM_UPSTREAM_BASE_URL}${normalizedSuffix}${buildSafeQuantumBackendProxySearch(
    normalizedSuffix,
    requestUrl.searchParams
  )}`;
  await proxyToQuantumOrigin(req, res, targetUrl, { apiKey });
});

app.get('/__djsportfolio_runtime_config__', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.send(
    `window.__DJS_RUNTIME_CONFIG__ = Object.freeze(${JSON.stringify(buildPublicRuntimeConfig())});\n`
  );
});

app.get('/__djsportfolio_css__', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.send(buildCssBootstrapScript());
});

app.get('/__djsportfolio_build.json', (_req, res) => {
  res.type('application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.send(fs.readFileSync(BUILD_METADATA_PATH, 'utf8'));
});

app.get('/sw.js', (_req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(SERVICE_WORKER_PATH);
});

function getDocumentationMarkdownPath(req) {
  const requestUrl = new URL(req.originalUrl, 'http://localhost');
  const pathname = requestUrl.pathname.replace(/\/+$/, '') || '/';
  return DOCUMENTATION_LINKS.get(pathname);
}

function shouldInjectDocumentationLinks(req) {
  if (req.method !== 'GET') {
    return false;
  }

  if (!getDocumentationMarkdownPath(req)) {
    return false;
  }

  const accept = String(req.headers.accept || '');
  return !accept || accept.includes('text/html') || accept.includes('*/*');
}

function injectDocumentationHeadLinks(html, req) {
  const markdownPath = getDocumentationMarkdownPath(req);
  if (!markdownPath || !html.includes('</head>')) {
    return html;
  }

  const origin = getRequestOrigin(req);
  const alternateHref = `${origin}${markdownPath}`;
  const describedByHref = `${origin}${LLMS_TXT_PATH}`;
  const links = [
    html.includes(`href="${alternateHref}"`)
      ? ''
      : `<link rel="alternate" type="text/markdown" href="${alternateHref}">`,
    html.includes(`href="${describedByHref}"`)
      ? ''
      : `<link rel="describedby" href="${describedByHref}">`,
  ].join('');

  return links ? html.replace('</head>', `${links}</head>`) : html;
}

app.use((req, res, next) => {
  const pathname = new URL(req.originalUrl, 'http://localhost').pathname;
  if (
    pathname === '/pokemon' ||
    pathname === '/public-facing/api/quantum/auth' ||
    pathname === '/services/survey' ||
    (pathname.startsWith('/services/') && pathname !== '/services/learn')
  ) {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
  }
  if (pathname === '/llms.txt' || pathname === '/llms-full.txt' || pathname.endsWith('.md')) {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    const canonicalPath = MARKDOWN_CANONICAL_PATHS.get(pathname);
    if (canonicalPath) {
      res.setHeader('Link', `<${getRequestOrigin(req)}${canonicalPath}>; rel="canonical"`);
    }
  }

  if (!shouldInjectDocumentationLinks(req)) {
    next();
    return;
  }

  const chunks = [];
  const originalEnd = res.end.bind(res);

  res.write = (chunk, encoding, callback) => {
    if (typeof encoding === 'function') {
      callback = encoding;
      encoding = undefined;
    }

    if (chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    }

    if (typeof callback === 'function') {
      callback();
    }

    return true;
  };

  res.end = (chunk, encoding, callback) => {
    if (typeof encoding === 'function') {
      callback = encoding;
      encoding = undefined;
    }

    if (chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    }

    const body = Buffer.concat(chunks);
    const contentType = String(res.getHeader('content-type') || '');
    const shouldInject =
      !contentType ||
      contentType.includes('text/html') ||
      body.subarray(0, 256).toString('utf8').includes('<html');

    if (!shouldInject) {
      return originalEnd(body, encoding, callback);
    }

    const updated = injectDocumentationHeadLinks(body.toString('utf8'), req);
    res.removeHeader('content-length');
    return originalEnd(updated, 'utf8', callback);
  };

  next();
});

app.get(/^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/api(?:\/index)?\/?$/, async (req, res) => {
  try {
    const payload = await buildApiIndexLoaderPayload(getRequestOrigin(req));
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(payload);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.get(/^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/api\/([^/]+)\/?$/, async (req, res) => {
  try {
    const id = req.params[0];
    const payload = await buildApiDetailLoaderPayload(getRequestOrigin(req), id);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(payload);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.get(/^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/mcp(?:\/index)?\/?$/, async (req, res) => {
  try {
    const payload = await buildMcpIndexLoaderPayload(getRequestOrigin(req));
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(payload);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.get(/^\/_expo\/loaders(?:\/\(tabs\))?\/public-facing\/mcp\/([^/]+)\/?$/, async (req, res) => {
  try {
    const id = req.params[0];
    const payload = await buildMcpDetailLoaderPayload(getRequestOrigin(req), id);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(payload);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// Serve static files from client build. Let Expo Router handle extensionless
// page URLs so `/public-facing/api/quantum` renders instead of redirecting.
app.use(express.static(CLIENT_BUILD_DIR, { maxAge: '1h', redirect: false }));

// Handle all remaining requests through Expo Router
app.all('/{*all}', createRequestHandler({
  build: SERVER_BUILD_DIR,
}));

// Hosted deploys have their own Passenger restart/rollback workflow. For local
// previews, prevent an export from replacing files while this process serves them.
if (!HOSTED_ENV_FILES.has(loadedEnv.sourceFile)) registerWebPreview(__dirname);

app.listen(port, () => {
  console.log(`DJsPortfolio server listening on http://localhost:${port}`);
});
