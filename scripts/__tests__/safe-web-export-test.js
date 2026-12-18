/** @jest-environment node */
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { safeWebExport } = require('../safe-web-export.cjs');
const { stopWebPreviews } = require('../stop-web-preview.cjs');
const { registerWebPreview } = require('../web-preview-lease.cjs');

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-export-test-'));
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'preview.txt'), 'previous preview');
});
afterEach(() => {
  if (path.dirname(root) === fs.realpathSync(os.tmpdir())) fs.rmSync(root, { recursive: true, force: true });
});

it.each(['export', 'validation'])('keeps the previous preview after a failed %s', async failure => {
  await expect(safeWebExport(root, async stage => {
    fs.writeFileSync(path.join(stage, 'preview.txt'), 'partial export');
    if (failure === 'export') throw new Error('export failed');
  }, async () => {
    if (failure === 'validation') throw new Error('invalid renderer');
  })).rejects.toThrow();
  expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('previous preview');
  expect(fs.existsSync(path.join(root, '.expo', 'web-export.lock'))).toBe(false);
});

it('publishes only after a complete export validates', async () => {
  await safeWebExport(root, async stage => {
    fs.writeFileSync(path.join(stage, 'preview.txt'), 'new preview');
    expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('previous preview');
  }, async stage => {
    expect(fs.readFileSync(path.join(stage, 'preview.txt'), 'utf8')).toBe('new preview');
  });
  expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('new preview');
});

it('publishes the generated sitemap and every build marker with the staged web output', async () => {
  const jsonDir = path.join(root, 'src', 'constants', 'json');
  fs.mkdirSync(jsonDir, { recursive: true });
  fs.writeFileSync(path.join(jsonDir, 'quantum-integration-docs.json'), '{"docs": []}');
  fs.writeFileSync(path.join(jsonDir, 'pieces.json'), '{}');
  const expectedSha = '1234567890abcdef1234567890abcdef12345678';
  const markerNames = [
    '__djsportfolio_build.txt',
    '__djsportfolio_build.json',
    '__djsportfolio_build.js',
    'sitemap.xml',
  ];

  await safeWebExport(root, async stage => {
    fs.mkdirSync(path.join(stage, 'client'));
  }, async stage => {
    for (const script of ['generate-sitemap.mjs', 'write-build-marker.mjs']) {
      execFileSync(process.execPath, [path.resolve(__dirname, '..', script), stage], {
        cwd: root,
        env: {
          ...process.env,
          DEPLOY_COMMIT_SHA: expectedSha,
          EXPO_PUBLIC_SITE_ORIGIN: 'https://example.test',
        },
      });
    }
    expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('previous preview');
    for (const name of markerNames) {
      expect(fs.existsSync(path.join(stage, 'client', name))).toBe(true);
      expect(fs.existsSync(path.join(root, 'dist', 'client', name))).toBe(false);
    }
  });

  for (const name of markerNames) {
    expect(fs.statSync(path.join(root, 'dist', 'client', name)).size).toBeGreaterThan(0);
  }
  const metadata = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'client', markerNames[1]), 'utf8'));
  expect(metadata.sha).toBe(expectedSha);
  expect(fs.readFileSync(path.join(root, 'dist', 'client', markerNames[0]), 'utf8')).toBe(expectedSha + '\n');
});

it('rejects an overlapping export without damaging the active build', async () => {
  let resume;
  let notifyStarted;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const first = safeWebExport(root, async stage => {
    fs.writeFileSync(path.join(stage, 'preview.txt'), 'new preview');
    notifyStarted();
    await new Promise(resolve => { resume = resolve; });
  }, async () => {});
  await started;
  await expect(safeWebExport(root, async () => {}, async () => {})).rejects.toThrow('Another web export');
  expect(() => registerWebPreview(root)).toThrow('A web export is running');
  expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('previous preview');
  resume();
  await first;
  expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('new preview');
});

it('protects a running preview from replacement until it stops', async () => {
  const releasePreview = registerWebPreview(root);
  try {
    await expect(safeWebExport(root, async () => {}, async () => {})).rejects.toThrow('A local production preview is running');
    expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('previous preview');
  } finally {
    releasePreview();
  }
  await safeWebExport(root, async stage => {
    fs.writeFileSync(path.join(stage, 'preview.txt'), 'new preview');
  }, async () => {});
  expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('new preview');
});

it('stops active registered preview processes cleanly', async () => {
  const leaseModulePath = path.resolve(__dirname, '../web-preview-lease.cjs');
  const child = spawn(
    process.execPath,
    [
      '-e',
      'const { registerWebPreview } = require(process.argv[1]); registerWebPreview(process.argv[2]); console.log("READY"); setInterval(() => {}, 1000);',
      leaseModulePath,
      root,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  );

  try {
    await new Promise((resolve, reject) => {
      let stdout = '';
      child.once('error', reject);
      child.once('exit', code => reject(new Error(`Preview helper exited early (${code})`)));
      child.stdout.on('data', chunk => {
        stdout += chunk.toString();
        if (stdout.includes('READY')) resolve();
      });
    });

    const result = await stopWebPreviews(root);
    expect(result).toEqual({ stopped: [child.pid], remaining: [] });
    await safeWebExport(root, async stage => {
      fs.writeFileSync(path.join(stage, 'preview.txt'), 'after stop');
    }, async () => {});
    expect(fs.readFileSync(path.join(root, 'dist', 'preview.txt'), 'utf8')).toBe('after stop');
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }
});
