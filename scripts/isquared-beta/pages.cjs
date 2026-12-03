// Server-rendered HTML for the access screen, info page, sign-out and admin dashboard. Every
// dynamic value goes through escapeHtml, and the pages load only same-origin scripts/styles so the
// strict Content-Security-Policy in routes.cjs can forbid inline script.

const ASSET_BASE = '/iSquared/_beta';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout({ title, body, script }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="color-scheme" content="dark">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${ASSET_BASE}/beta.css">
</head>
<body>
${body}
<script src="${ASSET_BASE}/${script}" defer></script>
</body>
</html>
`;
}

function renderBrandLockup(tagText = 'INFINITE INTELLIGENCE') {
  return `<div class="brand-lockup">
      <div class="brand-mark" aria-hidden="true">
        <svg class="brand-infinity" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4.5 12C8.25 12 9.75 6 13.5 6C14.2956 6 15.0587 6.31607 15.6213 6.87868C16.1839 7.44129 16.5 8.20435 16.5 9C16.5 9.79565 16.1839 10.5587 15.6213 11.1213C15.0587 11.6839 14.2956 12 13.5 12C9.75 12 8.25 6 4.5 6C3.70435 6 2.94129 6.31607 2.37868 6.87868C1.81607 7.44129 1.5 8.20435 1.5 9C1.5 9.79565 1.81607 10.5587 2.37868 11.1213C2.94129 11.6839 3.70435 12 4.5 12Z" stroke="currentColor" stroke-width="1.875" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <span class="brand-wordmark">i2</span>
      <span class="eyebrow">${escapeHtml(tagText)}</span>
    </div>`;
}

const PAGE_HEADING = 'iSquared Agentic IDE Private Preview';

function renderAccessHeader() {
  return `<header class="page-header">
      ${renderBrandLockup('INFINITE INTELLIGENCE')}
      <h1 id="page-title">${escapeHtml(PAGE_HEADING)}</h1>
      <p class="page-caption">iSquared will be open source. For now, I’m sharing this prototype with a small number of people.</p>
    </header>`;
}

function renderAccessForm({ agreement, csrfToken, next, closed = false }) {
  return `<form id="access-form" novalidate autocomplete="off"
            data-csrf="${escapeHtml(csrfToken)}"
            data-access-closed="${closed ? '1' : '0'}"
            data-agreement-version="${escapeHtml(agreement.version)}"
            data-agreement-digest="${escapeHtml(agreement.digest)}"${next ? `
            data-next="${escapeHtml(next)}"` : ''}>
        <div class="access-row">
          <div class="access-code-col">
            <label for="code" class="visually-hidden">Access code</label>
            <input id="code" name="code" type="text" inputmode="text" autocapitalize="characters"
                   autocomplete="off" autocorrect="off" spellcheck="false" maxlength="40"
                   placeholder="4X73B" aria-describedby="form-error" required>
          </div>
          <div class="terms">
            <label class="check" for="agree">
              <input id="agree" name="agree" type="checkbox" required>
              <span>${escapeHtml(agreement.checkboxLabel)}</span>
            </label>
          </div>
        </div>
        <p id="personal-message" class="personal-message" role="status" hidden></p>
        <p id="fullscreen-message" class="personal-message personal-message-note" role="status" hidden>Please put this browser window in full screen before starting the prototype experience. Enjoy.</p>
        <p id="access-closed-note" class="access-closed-note" role="status" hidden></p>
        <button type="submit" id="submit" class="primary" disabled>Enter iSquared</button>
        <p class="meta access-caption">Simulated preview collects no data and is extra verbose to fully explain the idea to this round of testers.</p>
        <p id="form-error" class="error" role="alert" hidden></p>
      </form>`;
}

/**
 * The access page. Unauthenticated visitors get the code form (`next` is set only on the main
 * page, where a successful login continues to the prototype); signed-in testers get a link on.
 */
function renderLoginPage({ agreement, csrfToken, next, authenticated = false, continueHref = '/iSquared/Prototype', testerAccessEnabled = true }) {
  const closed = !authenticated && testerAccessEnabled === false;
  const access = authenticated
    ? `<a class="primary continue-link" href="${escapeHtml(continueHref)}">Continue to prototype <span aria-hidden="true">→</span></a>`
    : renderAccessForm({ agreement, csrfToken, next, closed });
  const closedNotice = authenticated
    ? ''
    : `<p id="access-closed" class="access-closed" role="status"${closed ? '' : ' hidden'}>Closed for changes.</p>`;
  return layout({
    title: PAGE_HEADING,
    script: 'login.js',
    body: `<main class="shell">
  <section id="access-view" class="card card-access${closed ? ' is-closed' : ''}" aria-labelledby="page-title">
    ${closedNotice}
    ${renderAccessHeader()}
    <section class="access-section" aria-label="Access">
      ${access}
    </section>
    <a class="more-info more-info-link" href="/iSquared/Info">More info <span aria-hidden="true">→</span></a>
  </section>
</main>`,
  });
}

function renderInfoPage() {
  return layout({
    title: 'About the iSquared Private Preview',
    script: 'login.js',
    body: `<main class="shell">
  <section class="card card-wide" aria-labelledby="page-title">
    <header class="page-header">
      ${renderBrandLockup('INFINITE INTELLIGENCE')}
      <h1 id="page-title">About the iSquared Private Preview</h1>
      <p class="meta"><a href="/iSquared/"><span aria-hidden="true">←</span> Back to access page</a></p>
    </header>
    <section class="preview-section" aria-labelledby="feedback-title">
      <h2 id="feedback-title">About this prototype</h2>
      <div class="about-grid">
        <div class="about-copy">
          <p>This prototype is a Vite TypeScript app for demonstration and design purposes. I’m open to feedback of any sort.</p>
          <p>There’s up to an hour of exploration here. Please set aside at least 30 minutes for your initial review.</p>
          <p>I’m considering Code-OSS with a custom runtime, building it entirely in Rust, or exploring Contract in some areas. That's where I want to lean on some more experienced developers who want to join the cause.</p>
          <p>Any third-party plugins shown are for demonstration. No partnerships or agreements have been made. I do want to invite companies to make plugins such as Figma, Expo, GitHub, Brain.fm, Linear, Sentry, Supabase, etc., so that the experience can continue to grow without context switching.</p>
        </div>
        <div class="about-details">
          <div class="details-grid">
            <div class="detail-panel">
              <h3>Real</h3>
              <ul>
                <li>The example project repositories and their code.</li>
                <li>Web previews of the Pet Show and Tell and Experimemo Exact apps.</li>
              </ul>
            </div>
            <div class="detail-panel">
              <h3>Simulated</h3>
              <ul>
                <li>AI chat and agent interactions are scripted for this prototype.</li>
                <li>Session progression uses archive points I created while building locally to demonstrate the IDE’s flow.</li>
                <li>A lot of other claims.</li>
              </ul>
            </div>
          </div>
          <p class="imagination-caption">Use your imagination :)</p>
        </div>
      </div>
    </section>
    <section class="preview-section" aria-labelledby="repos-title">
      <h2 id="repos-title">Explore the code</h2>
      <p>Take a closer look at the projects featured in this preview.</p>
      <ul class="repo-links">
        <li><a href="https://github.com/DavidJGrimsley/mrdj-dev-suite" target="_blank" rel="noopener noreferrer">Mr. DJ’s Dev Suite and iSquared prototype</a></li>
        <li><a href="https://github.com/DavidJGrimsley/pet-show-and-tell" target="_blank" rel="noopener noreferrer">Pet Show and Tell</a></li>
        <li><a href="https://github.com/DavidJGrimsley/experimemo-exact" target="_blank" rel="noopener noreferrer">Experimemo Exact</a></li>
        <li><a href="https://github.com/DavidJGrimsley/not-hot-dog" target="_blank" rel="noopener noreferrer">Not Hot Dog</a></li>
      </ul>
      <div class="action-row">
        <a class="more-info" href="https://davidjgrimsley.com/portfolio/software-development/isquared" target="_blank" rel="noopener noreferrer">More about iSquared <span aria-hidden="true">→</span></a>
        <button type="button" id="open-inspiration" class="more-info secondary-action">Where I stole this idea</button>
      </div>
    </section>
  </section>
</main>
<dialog id="inspiration-dialog" class="video-dialog" aria-labelledby="inspiration-title">
  <div class="dialog-header">
    <h2 id="inspiration-title">Where I stole this idea</h2>
    <button type="button" id="close-inspiration" class="dialog-close" aria-label="Close">×</button>
  </div>
  <div class="video-frame-wrap">
    <iframe id="inspiration-frame"
            title="Where I stole this idea video"
            data-src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&amp;rel=0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowfullscreen
            referrerpolicy="strict-origin-when-cross-origin"></iframe>
  </div>
</dialog>`,
  });
}

function renderSignoutPage({ csrfToken, testerName }) {
  return layout({
    title: 'Sign out of iSquared',
    script: 'login.js',
    body: `<main class="shell">
  <section class="card">
    ${renderBrandLockup('iSquared')}
    <h1>Sign out</h1>
    <p class="lead">${testerName ? `Signed in as ${escapeHtml(testerName)}.` : 'You are not signed in.'}</p>
    <div id="signout" data-csrf="${escapeHtml(csrfToken)}">
      <p id="form-error" class="error" role="alert" hidden></p>
      <button type="button" id="signout-button" class="primary"${testerName ? '' : ' disabled'}>Sign out</button>
      <p class="meta"><a href="/iSquared/Prototype">Back to the prototype</a></p>
    </div>
  </section>
</main>`,
  });
}

function renderAdminLoginPage({ csrfToken }) {
  return layout({
    title: 'iSquared beta administration',
    script: 'admin.js',
    body: `<main class="shell">
  <section class="card" aria-labelledby="page-title">
    ${renderBrandLockup('iSquared beta')}
    <h1 id="page-title">Administrator sign-in</h1>
    <form id="admin-login" novalidate data-csrf="${escapeHtml(csrfToken)}">
      <label for="username">Username</label>
      <input id="username" name="username" type="text" autocomplete="username" maxlength="100" required>
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" maxlength="256" required>
      <p id="form-error" class="error" role="alert" hidden></p>
      <button type="submit" class="primary">Sign in</button>
    </form>
  </section>
</main>`,
  });
}

const STATUS_LABELS = {
  active: 'Active',
  invited: 'Invited (never logged in)',
  disabled: 'Disabled',
  expired: 'Expired',
};

const SORT_COLUMNS = [
  ['name', 'Tester'],
  ['logins', 'Logins'],
  ['visits', 'Visits'],
  ['lastLoginAt', 'Last login'],
  ['status', 'Status'],
];

function expiryCell(iso) {
  return iso ? timeCell(iso) : '<span class="muted">No expiry</span>';
}

function timeCell(iso) {
  return iso
    ? `<time datetime="${escapeHtml(iso)}" data-localize>${escapeHtml(iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC'))}</time>`
    : '<span class="muted">Never</span>';
}

function compareBy(sort, dir) {
  const factor = dir === 'asc' ? 1 : -1;
  return (a, b) => {
    const left = a[sort] ?? '';
    const right = b[sort] ?? '';
    const result =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right), 'en', { numeric: true });
    return (result || a.name.localeCompare(b.name)) * factor;
  };
}

function renderDashboard({ stats, query, csrfToken }) {
  const sort = SORT_COLUMNS.some(([key]) => key === query.sort) ? query.sort : 'name';
  const dir = query.dir === 'desc' ? 'desc' : 'asc';
  const statusFilter = Object.hasOwn(STATUS_LABELS, query.status) ? query.status : '';
  const needle = String(query.q || '').trim().toLowerCase().slice(0, 100);

  const rows = stats.testers
    .filter((tester) => (!statusFilter || tester.status === statusFilter) && (!needle || tester.name.toLowerCase().includes(needle)))
    .sort(compareBy(sort, dir));

  const link = (overrides) => {
    const params = new URLSearchParams({ days: String(stats.periodDays), sort, dir, ...overrides });
    if (statusFilter && !('status' in overrides)) params.set('status', statusFilter);
    if (needle && !('q' in overrides)) params.set('q', needle);
    return `/iSquared/admin/?${params.toString()}`;
  };

  const headers = SORT_COLUMNS.map(([key, label]) => {
    const next = sort === key && dir === 'asc' ? 'desc' : 'asc';
    const marker = sort === key ? (dir === 'asc' ? ' ▲' : ' ▼') : '';
    const numeric = key === 'logins' || key === 'visits' ? ' class="num"' : '';
    return `<th scope="col"${numeric}><a href="${escapeHtml(link({ sort: key, dir: next }))}">${escapeHtml(label)}${marker}</a></th>`;
  }).join('') + '<th scope="col">Expires</th><th scope="col">Message</th><th scope="col">Actions</th>';

  const body = rows.length
    ? rows
        .map(
          (tester) => `<tr data-tester-row data-tester-id="${tester.id}">
  <th scope="row">${escapeHtml(tester.name)}</th>
  <td class="num">${tester.logins}</td>
  <td class="num">${tester.visits}</td>
  <td>${timeCell(tester.lastLoginAt)}</td>
  <td data-cell="status"><span class="badge badge-${escapeHtml(tester.status)}">${escapeHtml(STATUS_LABELS[tester.status])}</span></td>
  <td data-cell="expires">${expiryCell(tester.expiresAt)}</td>
  <td data-cell="message">${tester.hasMessage ? 'Set' : '<span class="muted">None</span>'}</td>
  <td class="row-actions"><button type="button" data-manage-tester data-tester-id="${tester.id}" data-tester-name="${escapeHtml(tester.name)}" data-tester-active="${tester.active === false ? '0' : '1'}" data-tester-status="${escapeHtml(tester.status)}" data-tester-expires="${escapeHtml(tester.expiresAt || '')}" data-tester-has-message="${tester.hasMessage ? '1' : '0'}" aria-label="Manage ${escapeHtml(tester.name)}">Manage</button>
    <button type="button" class="danger" data-delete-tester data-tester-id="${tester.id}" data-tester-name="${escapeHtml(tester.name)}">Delete</button></td>
</tr>`
        )
        .join('\n')
    : '<tr data-empty-row><td colspan="9" class="muted">No testers match.</td></tr>';

  const s = stats.summary;
  const access = stats.testerAccess || { enabled: false, pausedAt: null };
  const accessOn = access.enabled === true;
  const tile = (label, value) => `<div class="tile"><span class="tile-value">${value}</span><span class="tile-label">${escapeHtml(label)}</span></div>`;
  const statusOptions = ['', ...Object.keys(STATUS_LABELS)]
    .map(
      (key) =>
        `<option value="${escapeHtml(key)}"${key === statusFilter ? ' selected' : ''}>${escapeHtml(key ? STATUS_LABELS[key] : 'All statuses')}</option>`
    )
    .join('');

  return layout({
    title: 'iSquared beta dashboard',
    script: 'admin.js',
    body: `<main class="wide">
  <header class="bar">
    <h1>iSquared private beta</h1>
    <button type="button" id="admin-logout" data-csrf="${escapeHtml(csrfToken)}">Sign out</button>
  </header>
  <section id="access-banner" class="access-panel${accessOn ? '' : ' access-off'}" data-enabled="${accessOn ? '1' : '0'}" data-csrf="${escapeHtml(csrfToken)}">
    <p id="access-state">${accessOn
      ? 'Tester access is on.'
      : `Tester access is off${access.pausedAt ? ` since <time datetime="${escapeHtml(access.pausedAt)}" data-localize>${escapeHtml(access.pausedAt)}</time>` : ''}. Signed-in testers and protected APIs are blocked. Sessions that are still inside their original expiry are kept. Turning access on restores the idle time they had left. This switch does not stop a simulator that already started. A remote device can keep using a preview URL it already holds until the provider ends that session.`}</p>
    <button type="button" id="access-switch">${accessOn ? 'Turn tester access off' : 'Turn tester access on'}</button>
    <p id="access-feedback" class="meta" role="status"></p>
  </section>
  <section id="code-reveal" class="admin-panel code-reveal" aria-labelledby="code-reveal-title" tabindex="-1" hidden>
    <h2 id="code-reveal-title">Share this access code</h2>
    <p id="code-reveal-context"></p>
    <output id="code-reveal-value" class="code-value" aria-live="off"></output>
    <p class="meta">This is the only time this code is shown. Only a keyed hash is stored, so it cannot be recovered later. Hide it once you have shared or saved it. If it is lost, rotate the code.</p>
    <div class="panel-actions">
      <button type="button" id="code-reveal-copy">Copy code</button>
      <button type="button" id="code-reveal-done">I have saved it. Hide the code</button>
    </div>
    <p id="code-reveal-feedback" class="meta" role="status"></p>
  </section>
  <section id="create-panel" class="admin-panel" aria-labelledby="create-title">
    <h2 id="create-title">Add a tester</h2>
    <form id="create-form" novalidate autocomplete="off" data-csrf="${escapeHtml(csrfToken)}">
      <div class="form-grid">
        <div>
          <label for="create-name">Name</label>
          <input id="create-name" name="name" type="text" maxlength="100" autocomplete="off" required aria-describedby="create-name-hint">
          <p id="create-name-hint" class="meta">1-100 characters. Names must be unique (case does not matter).</p>
        </div>
        <fieldset>
          <legend>Access code</legend>
          <label class="choice"><input type="radio" name="create-code-mode" value="generate" checked> Generate a 12-character code (recommended)</label>
          <label class="choice"><input type="radio" name="create-code-mode" value="manual"> Choose the code</label>
          <label for="create-code" class="visually-hidden">Chosen access code</label>
          <input id="create-code" name="code" type="text" maxlength="64" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" disabled aria-describedby="create-code-hint">
          <p id="create-code-hint" class="meta">Chosen codes are 5-32 letters or digits; spaces and hyphens are ignored. Short codes are easier to guess than generated ones.</p>
        </fieldset>
        <div>
          <label for="create-expiry">Expires (optional)</label>
          <input id="create-expiry" name="expiresAt" type="date" aria-describedby="create-expiry-hint">
          <p id="create-expiry-hint" class="meta">Access ends at 23:59:59 UTC on that date. Leave empty for no expiry. The date cannot already be past.</p>
        </div>
      </div>
      <button type="submit" id="create-submit">Create tester</button>
      <p id="create-error" class="error" role="alert" hidden></p>
    </form>
  </section>
  <section class="tiles" aria-label="Summary">
    ${tile('Invited testers', s.totalTesters)}
    ${tile('Enabled testers', s.activeTesters)}
    ${tile(`Active in last ${stats.periodDays} days`, s.activeTestersInPeriod)}
    ${tile('Never logged in', s.neverLoggedIn)}
    ${tile('Total logins', s.totalLogins)}
    ${tile('Total visits', s.totalVisits)}
    ${tile(`Logins, last ${stats.periodDays} days`, s.loginsInPeriod)}
    ${tile(`Visits, last ${stats.periodDays} days`, s.visitsInPeriod)}
  </section>
  <form class="filters" method="get" action="/iSquared/admin/">
    <label>Period
      <select name="days">${[7, 14, 30, 90, 365]
        .map((n) => `<option value="${n}"${n === stats.periodDays ? ' selected' : ''}>${n} days</option>`)
        .join('')}</select>
    </label>
    <label>Status <select name="status">${statusOptions}</select></label>
    <label>Name <input type="search" name="q" value="${escapeHtml(needle)}" maxlength="100"></label>
    <input type="hidden" name="sort" value="${escapeHtml(sort)}">
    <input type="hidden" name="dir" value="${escapeHtml(dir)}">
    <button type="submit">Apply</button>
  </form>
  <section id="manage-panel" class="admin-panel" aria-labelledby="manage-title" hidden>
    <div class="panel-head">
      <h2 id="manage-title" tabindex="-1">Manage tester</h2>
      <button type="button" id="manage-close">Close</button>
    </div>
    <p id="manage-summary" class="meta"></p>
    <p id="manage-error" class="error" role="alert" hidden></p>
    <p id="manage-feedback" class="meta" role="status"></p>
    <div class="manage-sections">
      <section class="manage-section" aria-labelledby="manage-access-title">
        <h3 id="manage-access-title">Access for this tester</h3>
        <p id="manage-active-state"></p>
        <p class="meta">Disabling blocks this tester's code and revokes their current sessions right away. Enabling lets the code work again, but revoked sessions are not restored; they sign in again with their code. A simulator preview a device already holds can keep running until the provider ends it. The global access switch above is separate.</p>
        <button type="button" id="manage-active-toggle">Disable tester</button>
      </section>
      <section class="manage-section" aria-labelledby="manage-code-title">
        <h3 id="manage-code-title">Rotate access code</h3>
        <p class="meta">Rotating replaces the code. The old code stops working immediately and every session this tester has is revoked. The new code is shown once.</p>
        <fieldset>
          <legend class="visually-hidden">New code</legend>
          <label class="choice"><input type="radio" name="manage-code-mode" value="generate" checked> Generate a new 12-character code</label>
          <label class="choice"><input type="radio" name="manage-code-mode" value="manual"> Choose the new code</label>
          <label for="manage-code" class="visually-hidden">Chosen new access code</label>
          <input id="manage-code" type="text" maxlength="64" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" disabled>
        </fieldset>
        <button type="button" id="manage-rotate">Rotate code</button>
        <div id="manage-rotate-confirm" class="confirm-box" hidden>
          <p id="manage-rotate-question">Replace this tester's code? Their old code stops working and they are signed out everywhere.</p>
          <button type="button" id="manage-rotate-yes" class="danger">Replace code and sign them out</button>
          <button type="button" id="manage-rotate-no">Cancel</button>
        </div>
      </section>
      <section class="manage-section" aria-labelledby="manage-expiry-title">
        <h3 id="manage-expiry-title">Expiry</h3>
        <p id="manage-expiry-current"></p>
        <label for="manage-expiry">New expiry date</label>
        <input id="manage-expiry" type="date" aria-describedby="manage-expiry-hint">
        <p id="manage-expiry-hint" class="meta">Access ends at 23:59:59 UTC on that date. A past date expires the tester now. Sessions are not revoked: a session blocked only by an earlier expiry can resume if the expiry is extended or removed while that session's own time limit and idle window still allow it.</p>
        <button type="button" id="manage-expiry-save">Save expiry</button>
        <button type="button" id="manage-expiry-clear">Remove expiry</button>
      </section>
      <section class="manage-section" aria-labelledby="manage-message-title">
        <h3 id="manage-message-title">Personal message</h3>
        <p class="meta">Anyone who enters this tester's code sees this message on the access page before signing in or accepting the terms. It is not private. Plain text, up to 500 characters.</p>
        <label for="manage-message">Message</label>
        <textarea id="manage-message" rows="4" maxlength="500" disabled aria-describedby="manage-message-count manage-message-status"></textarea>
        <p class="meta"><span id="manage-message-count">0 / 500</span> <span id="manage-message-status" role="status"></span></p>
        <button type="button" id="manage-message-save" disabled>Save message</button>
        <button type="button" id="manage-message-clear" disabled>Clear message</button>
        <button type="button" id="manage-message-retry" hidden>Try loading again</button>
      </section>
    </div>
  </section>
  <section id="delete-panel" hidden>
    <h2>Delete tester</h2>
    <p id="delete-copy">This permanently deletes this tester, their access code, personal message, sessions, agreement acceptances, and history. Shared settings and other testers stay. Type the tester name to confirm.</p>
    <label>Tester name <input id="delete-confirm" autocomplete="off" maxlength="100"></label>
    <button type="button" id="delete-submit" class="danger" disabled>Delete permanently</button>
    <button type="button" id="delete-cancel">Cancel</button>
    <p id="delete-error" class="error" role="alert" hidden></p>
  </section>
  <div class="table-wrap">
    <table>
      <thead><tr>${headers}</tr></thead>
      <tbody>
${body}
      </tbody>
    </table>
  </div>
  <p class="meta">Generated <time datetime="${escapeHtml(stats.generatedAt)}" data-localize>${escapeHtml(stats.generatedAt)}</time>. Times are stored in UTC and shown in your local time zone. A visit is an authenticated opening of the prototype page; reloads within the visit gap and asset requests are not counted. Everyday administration is on this page: adding testers, rotating codes, enabling or disabling one tester, expiry, personal messages, deleting a tester, and the access switch. Server tasks such as admin password hashes, rate-limit unlocks, cleanup, and detailed history stay on the command line: <code>npm run isquared:beta -- help</code>.</p>
</main>`,
  });
}

module.exports = {
  escapeHtml,
  renderAdminLoginPage,
  renderDashboard,
  renderInfoPage,
  renderLoginPage,
  renderSignoutPage,
};
