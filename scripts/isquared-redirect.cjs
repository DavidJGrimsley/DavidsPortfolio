'use strict';

// Public prototype that replaces the private /iSquared beta paths when the
// redirect flag is on. The beta gate itself stays mounted behind this.
const ISQUARED_PROTOTYPE_URL = 'https://isquared.dev/prototype/';

// 302 is the default. 301 is the permanent option, selected with
// ISQUARED_REDIRECT_STATUS and no code change. Anything else falls back to 302.
const REDIRECT_STATUSES = new Set([301, 302]);

function isquaredRedirectEnabled(env = process.env) {
  const flag = String(env.ISQUARED_REDIRECT ?? '').trim();
  return flag === 'true' || flag === '1';
}

function isquaredRedirectStatusCode(env = process.env) {
  const raw = String(env.ISQUARED_REDIRECT_STATUS ?? '').trim();
  if (!/^[0-9]+$/.test(raw)) return 302;
  const status = Number(raw);
  return REDIRECT_STATUSES.has(status) ? status : 302;
}

// First path segment only. /iSquared, /iSquared/, and /ISQUARED/api/x match.
// /isquaredfoo and /portfolio/software-development/isquared do not.
function isIsquaredMountPath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) return false;
  const segment = pathname.slice(1).split('/', 1)[0];
  return segment.toLowerCase() === 'isquared';
}

function createIsquaredRedirect(env = process.env) {
  if (!isquaredRedirectEnabled(env)) return null;
  const status = isquaredRedirectStatusCode(env);
  return function isquaredPrototypeRedirect(req, res, next) {
    const pathname = typeof req.path === 'string' ? req.path : '/';
    if (!isIsquaredMountPath(pathname)) {
      next();
      return;
    }
    // Temporary redirects should remain reversible in the browser.
    if (status === 302) res.setHeader('Cache-Control', 'no-store');
    res.redirect(status, ISQUARED_PROTOTYPE_URL);
  };
}

module.exports = {
  ISQUARED_PROTOTYPE_URL,
  isquaredRedirectEnabled,
  isquaredRedirectStatusCode,
  isIsquaredMountPath,
  createIsquaredRedirect,
};
