import redirectConfig from './isquared-redirect.cjs';

const { ISQUARED_PROTOTYPE_URL } = redirectConfig;
const origin = process.argv[2];
if (!origin) {
  throw new Error('Usage: node scripts/verify-isquared-redirect.mjs SITE_URL');
}

for (const pathname of ['/iSquared', '/iSquared/', '/ISQUARED/Prototype', '/iSquared/admin/', '/iSquared/api/x']) {
  const response = await fetch(new URL(pathname, origin), {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
  const { status } = response;
  const location = response.headers.get('location');
  await response.body?.cancel();
  if (![301, 302].includes(status) || location !== ISQUARED_PROTOTYPE_URL) {
    console.error(`[verify-isquared] FAIL ${pathname}: expected 301/302 to ${ISQUARED_PROTOTYPE_URL}; received ${status} Location=${location ?? '(missing)'}`);
    process.exitCode = 1;
  } else {
    console.log(`[verify-isquared] PASS ${pathname}: HTTP ${status} to ${location}`);
  }
}
