import { GET } from '../[id]+api';

jest.mock('@/server/runtime-env', () => ({
  loadServerRuntimeEnv: jest.fn(),
}));

describe('portfolio API route', () => {
  const fetchMock = jest.fn();
  const originalSiteOrigin = process.env.EXPO_PUBLIC_SITE_ORIGIN;

  beforeEach(() => {
    fetchMock.mockReset();
    delete process.env.EXPO_PUBLIC_SITE_ORIGIN;
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === 'https://davidjgrimsley.com/secret/registry.json') {
        return new Response(
          JSON.stringify({
            version: '1',
            updatedAt: '2026-05-04T00:00:00.000Z',
            servers: [
              {
                id: 'quantum-echo-api',
                type: 'api',
                portfolioUrl: 'https://example.com/legacy/portfolio.json',
              },
            ],
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        );
      }

      if (
        url === 'http://localhost:3000/api/public/quantum/v1/portfolio.json' ||
        url ===
          'https://quizzical-hofstadter.108-175-12-95.plesk.page/api/public/quantum/v1/portfolio.json'
      ) {
        return new Response(
          JSON.stringify({
            api: {
              id: 'quantum-echo-api',
              name: 'Quantum API',
              version: '0.1.0',
              baseUrl: 'https://example.com/legacy/v1',
              docsUrl: '',
              status: 'active',
            },
            endpoints: [
              {
                method: 'GET',
                path: '/v1/list_backends',
                operationPath: '/v1/list_backends',
                summary: 'List available backends',
              },
              {
                method: 'GET',
                path: '/v1/jobs/{job_id}',
                operationPath: '/v1/jobs/{job_id}',
                summary: 'Get a circuit job',
              },
            ],
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        );
      }

      return new Response(null, { status: 404 });
    });
  });

  afterEach(() => {
    if (originalSiteOrigin === undefined) {
      delete process.env.EXPO_PUBLIC_SITE_ORIGIN;
    } else {
      process.env.EXPO_PUBLIC_SITE_ORIGIN = originalSiteOrigin;
    }
  });

  it('decorates quantum registry data with dynamic live-test metadata', async () => {
    const response = await GET(
      new Request('http://localhost:3000/api/portfolio/quantum'),
      { id: 'quantum' }
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.portfolio.api).toMatchObject({
      id: 'quantum',
      baseUrl: 'http://localhost:3000/api/public/quantum/v1',
      healthUrl: 'https://davidjgrimsley.com/api/public/quantum/v1/health',
      liveTestExecutor: 'quantum-sdk',
      auth: {
        showApiKeyDashboard: true,
      },
    });
    expect(body.data.portfolio.sections[1].links[0]).toMatchObject({
      label: 'https://davidjgrimsley.com/api/public/quantum/v1/health',
      href: 'https://davidjgrimsley.com/api/public/quantum/v1/health',
    });
    expect(body.data.portfolio.sections[2].code.value).toContain(
      "'https://davidjgrimsley.com/api/public/quantum/v1/gates/run'"
    );
    expect(body.data.portfolio.endpoints[0].liveTestPath).toBeUndefined();
    expect(body.data.portfolio.endpoints[1]).toMatchObject({
      liveTestDisabledReason:
        'This endpoint needs a concrete resource identifier before it can be tested from the portfolio page.',
    });
  });

  it('decorates staging portfolio metadata with the public https origin', async () => {
    process.env.EXPO_PUBLIC_SITE_ORIGIN =
      'https://quizzical-hofstadter.108-175-12-95.plesk.page';

    const response = await GET(
      new Request('http://quizzical-hofstadter.108-175-12-95.plesk.page/api/portfolio/quantum'),
      { id: 'quantum' }
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.portfolio.api.baseUrl).toBe(
      'https://quizzical-hofstadter.108-175-12-95.plesk.page/api/public/quantum/v1'
    );
    expect(body.data.registryEntry.portfolioUrl).toBe(
      'https://quizzical-hofstadter.108-175-12-95.plesk.page/api/public/quantum/v1/portfolio.json'
    );
  });

  it('serves fallback API documentation with an offline status when upstream is unavailable', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }));

    const response = await GET(new Request('http://localhost:3000/api/portfolio/quantum'), {
      id: 'quantum',
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      source: 'fallback',
      data: {
        portfolio: {
          api: {
            status: 'offline',
            baseUrl: 'http://localhost:3000/api/public/quantum/v1',
            auth: { showApiKeyDashboard: true },
          },
        },
      },
    });
  });

  it.each(['server', 'mcp'])('normalizes the live MCP %s metadata shape', async (headerKey) => {
    const id = 'mrdj-pokemon-mcp';
    const baseUrl = `https://davidjgrimsley.com/public-facing/mcp/${id}`;
    const repoUrl = `https://github.com/DavidJGrimsley/${id}`;
    fetchMock.mockResolvedValueOnce(
      Response.json({ servers: [{ id, type: 'mcp', portfolioUrl: `${baseUrl}/portfolio.json` }] })
    );
    fetchMock.mockResolvedValueOnce(
      Response.json({
        [headerKey]: { id, name: id, version: '0.1.0', githubRepoUrl: repoUrl, mcpEndpointUrl: `${baseUrl}/mcp` },
        resources: [{ id: 'index', title: 'Index', fileName: 'index.md' }],
        prompts: [{ name: 'sample', args: ['question'] }],
        endpoints: [
          { id: 'mcp-endpoint', url: `${baseUrl}/mcp`, transport: 'streamable-http' },
          { id: 'health', url: `${baseUrl}/health` },
        ],
      })
    );
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'ok' }));

    const response = await GET(new Request(`http://localhost:3000/api/portfolio/${id}`), { id });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      source: 'live',
      data: {
        portfolio: {
          mcp: {
            id,
            repoUrl,
            mcpEndpointUrl: `${baseUrl}/mcp`,
            transport: 'streamable-http',
            status: 'active',
          },
          resources: [{ name: 'index', fileName: 'index.md' }],
          prompts: [{ name: 'sample', arguments: [{ name: 'question' }] }],
        },
      },
    });
  });

  it('keeps live MCP metadata but marks the service offline when its advertised health check fails', async () => {
    const id = 'mrdj-app-mcp';
    const baseUrl = `https://davidjgrimsley.com/public-facing/mcp/${id}`;
    fetchMock.mockResolvedValueOnce(
      Response.json({ servers: [{ id, type: 'mcp', portfolioUrl: `${baseUrl}/portfolio.json` }] })
    );
    fetchMock.mockResolvedValueOnce(
      Response.json({
        server: { id, name: id, version: '0.1.0', status: 'active' },
        endpoints: [{ id: 'health', url: `${baseUrl}/health` }],
      })
    );
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));

    const response = await GET(new Request(`http://localhost:3000/api/portfolio/${id}`), { id });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      source: 'live',
      data: { portfolio: { mcp: { id, status: 'offline' } } },
    });
  });

  it('keeps the registered FNE MCP entry available when its portfolio is unreachable', async () => {
    const id = 'mrdj-fne-mcp';
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }));

    const response = await GET(new Request(`http://localhost:3000/api/portfolio/${id}`), { id });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      source: 'fallback',
      data: { portfolio: { mcp: { id, status: 'offline' } } },
    });
  });
});
