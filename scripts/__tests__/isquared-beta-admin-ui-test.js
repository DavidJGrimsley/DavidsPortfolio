/** @jest-environment node */
// Runs the real dashboard script against the real server-rendered dashboard in jsdom (the jsdom
// that jest-expo's environment ships), with a controllable fetch. Synthetic testers only.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const pages = require('../isquared-beta/pages.cjs');

const ADMIN_SOURCE = fs.readFileSync(path.join(__dirname, '../isquared-beta/public/admin.js'), 'utf8');
const CSRF = 'c'.repeat(43);

function tester(overrides) {
  return {
    id: 1,
    name: 'Ada Tester',
    status: 'active',
    active: true,
    hasMessage: false,
    logins: 2,
    visits: 3,
    lastLoginAt: '2026-11-10T10:00:00.000Z',
    lastVisitAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    expiresAt: null,
    activeInPeriod: true,
    ...overrides,
  };
}

let dom;
let window;
let document;
let navigator;
let Event;
let KeyboardEvent;

function render(testers) {
  const html = pages.renderDashboard({
    csrfToken: CSRF,
    query: {},
    stats: {
      generatedAt: '2026-11-10T12:00:00.000Z',
      periodDays: 30,
      since: '2026-10-11T12:00:00.000Z',
      testerAccess: { enabled: true, pausedAt: null, updatedAt: null },
      summary: {
        totalTesters: testers.length,
        activeTesters: testers.length,
        activeTestersInPeriod: 0,
        neverLoggedIn: 0,
        totalLogins: 0,
        totalVisits: 0,
        loginsInPeriod: 0,
        visitsInPeriod: 0,
      },
      testers,
    },
  });
  dom = new JSDOM(html, { url: 'https://portfolio.test/iSquared/admin/', pretendToBeVisual: true, runScripts: 'outside-only' });
  ({ window } = dom);
  ({ document, navigator, Event, KeyboardEvent } = window);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const $ = (id) => document.getElementById(id);

describe('iSquared admin dashboard: tester management controls', () => {
  let calls;
  let replace;
  let fakeWindow;

  function start(testers = [tester(), tester({ id: 2, name: 'Bea Tester', hasMessage: true })]) {
    render(testers);
    calls = [];
    replace = jest.fn();
    window.fetch = jest.fn(
      (url, init) =>
        new Promise((resolve, reject) => {
          calls.push({
            url,
            init,
            body: init.body ? JSON.parse(init.body) : undefined,
            respond: (status, data) => resolve({ status, json: async () => data }),
            fail: () => reject(new TypeError('network')),
          });
        })
    );
    // The page script only touches window for location, listeners and selection.
    fakeWindow = {
      location: { replace },
      addEventListener: window.addEventListener.bind(window),
      getSelection: window.getSelection.bind(window),
    };
    // eslint-disable-next-line no-new-func
    new window.Function('window', ADMIN_SOURCE)(fakeWindow);
  }

  afterEach(() => {
    window.dispatchEvent(new Event('pagehide'));
    window.close();
  });


  function submitCreate() {
    $('create-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  }

  function view(overrides) {
    return { id: 1, name: 'Ada Tester', active: true, status: 'active', expiresAt: null, hasMessage: false, ...overrides };
  }

  it('creates a tester, shows the code once until hidden, and adds a working row without reloading', async () => {
    start();
    $('create-name').value = 'Cy New';
    submitCreate();
    submitCreate();
    expect(window.fetch).toHaveBeenCalledTimes(1);
    expect(calls[0].url).toBe('/iSquared/admin/api/testers/create');
    expect(calls[0].init.headers['X-CSRF-Token']).toBe(CSRF);
    expect(calls[0].body).toEqual({ name: 'Cy New', codeMode: 'generate', expiresAt: null });
    expect($('create-submit').disabled).toBe(true);

    calls[0].respond(200, { tester: view({ id: 9, name: 'Cy New', status: 'invited' }), code: 'ABCD-EFGH-JKMN', generated: true });
    await flush();
    expect($('code-reveal').hidden).toBe(false);
    expect($('code-reveal-value').textContent).toBe('ABCD-EFGH-JKMN');
    expect($('code-reveal-context').textContent).toContain('Cy New');
    expect(document.activeElement).toBe($('code-reveal'));
    expect(replace).not.toHaveBeenCalled();
    expect($('create-name').value).toBe('');
    for (const input of document.querySelectorAll('input, textarea')) expect(input.value).not.toContain('ABCD');

    const row = document.querySelector('tr[data-tester-row][data-tester-id="9"]');
    expect(row).not.toBeNull();
    expect(document.querySelector('.table-wrap tbody').firstElementChild).toBe(row);
    expect(row.querySelector('th').textContent).toBe('Cy New');
    expect(row.querySelector('[data-cell="status"]').textContent).toBe('Invited (never logged in)');
    expect(row.querySelector('[data-manage-tester]').getAttribute('data-tester-name')).toBe('Cy New');

    // Leaving the page while a code is shown asks first.
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);

    // Another create is blocked until the code is hidden.
    $('create-name').value = 'Dee Later';
    submitCreate();
    expect(window.fetch).toHaveBeenCalledTimes(1);
    expect($('create-error').textContent).toContain('Hide the code');

    $('code-reveal-done').click();
    expect($('code-reveal').hidden).toBe(true);
    expect($('code-reveal-value').textContent).toBe('');
    const leaveLater = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaveLater);
    expect(leaveLater.defaultPrevented).toBe(false);

    // The new row's delete button uses the existing confirmed delete flow.
    row.querySelector('[data-delete-tester]').click();
    expect($('delete-panel').hidden).toBe(false);
    $('delete-confirm').value = 'Cy New';
    $('delete-confirm').dispatchEvent(new Event('input'));
    $('delete-submit').click();
    expect(calls[1].body).toEqual({ testerId: 9, confirmName: 'Cy New' });
    calls[1].respond(200, { deleted: true, remoteStop: 'none' });
    await flush();
    expect(document.querySelector('tr[data-tester-id="9"]')).toBeNull();
  });

  it('validates a chosen code on the client, sends it explicitly, and copies the returned code', async () => {
    start();
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    expect($('create-code').disabled).toBe(true);
    document.querySelector('input[name="create-code-mode"][value="manual"]').click();
    expect($('create-code').disabled).toBe(false);
    $('create-name').value = 'Manual Mo';
    submitCreate();
    expect(window.fetch).not.toHaveBeenCalled();
    expect($('create-error').hidden).toBe(false);

    $('create-code').value = 'mo-77 x';
    $('create-expiry').value = '2027-01-15';
    submitCreate();
    expect(calls[0].body).toEqual({ name: 'Manual Mo', codeMode: 'manual', code: 'mo-77 x', expiresAt: '2027-01-15' });
    calls[0].respond(409, { error: 'duplicate_code', message: 'That access code is already assigned to another tester.' });
    await flush();
    expect($('create-error').textContent).toBe('That access code is already assigned to another tester.');
    expect($('code-reveal').hidden).toBe(true);
    expect($('create-code').value).toBe('mo-77 x');

    submitCreate();
    calls[1].respond(200, { tester: view({ id: 5, name: 'Manual Mo' }), code: 'MO77X', generated: false });
    await flush();
    expect($('create-code').value).toBe('');
    expect($('create-code').disabled).toBe(true);
    $('code-reveal-copy').click();
    await flush();
    expect(writeText).toHaveBeenCalledWith('MO77X');
    expect($('code-reveal-feedback').textContent).toBe('Copied to the clipboard.');

    // Hiding the page clears the code.
    window.dispatchEvent(new Event('pagehide'));
    expect($('code-reveal-value').textContent).toBe('');
  });

  it('keeps a shown code on screen when the admin session has expired', async () => {
    start();
    $('create-name').value = 'Keeps Code';
    submitCreate();
    calls[0].respond(200, { tester: view({ id: 7, name: 'Keeps Code' }), code: 'KEEP-KEEP-KEEP', generated: true });
    await flush();
    $('access-switch').click();
    calls[1].respond(401, { error: 'unauthorized' });
    await flush();
    expect(replace).not.toHaveBeenCalled();
    expect($('code-reveal-value').textContent).toBe('KEEP-KEEP-KEEP');
    expect($('access-feedback').textContent).toContain('session has expired');

    $('code-reveal-done').click();
    $('create-name').value = 'After Expiry';
    submitCreate();
    calls[2].respond(401, { error: 'unauthorized' });
    await flush();
    expect(replace).toHaveBeenCalledWith('/iSquared/admin/');
  });

  it('ignores a late message load for a previous tester and disables editing until a load succeeds', async () => {
    start();
    const [manageA, manageB] = document.querySelectorAll('[data-manage-tester]');
    manageA.click();
    expect($('manage-panel').hidden).toBe(false);
    expect($('manage-title').textContent).toBe('Manage Ada Tester');
    expect(document.activeElement).toBe($('manage-title'));
    expect(calls[0].url).toBe('/iSquared/admin/api/testers/message?testerId=1');
    expect(calls[0].init.method).toBe('GET');
    expect(calls[0].init.headers['X-CSRF-Token']).toBe(CSRF);
    expect($('manage-message').disabled).toBe(true);
    expect($('manage-message-save').disabled).toBe(true);

    manageB.click();
    expect($('manage-title').textContent).toBe('Manage Bea Tester');
    calls[1].respond(200, { message: 'Note for Bea' });
    await flush();
    calls[0].respond(200, { message: 'Late note for Ada' });
    await flush();
    expect($('manage-message').value).toBe('Note for Bea');
    expect($('manage-message').disabled).toBe(false);
    expect($('manage-message-count').textContent).toBe('12 / 500');

    // A failed load leaves editing off so the saved message cannot be overwritten blindly.
    manageA.click();
    expect($('manage-message').value).toBe('');
    calls[2].respond(503, { error: 'busy', message: 'The database is busy. Try again.' });
    await flush();
    expect($('manage-message').disabled).toBe(true);
    expect($('manage-message-save').disabled).toBe(true);
    expect($('manage-message-clear').disabled).toBe(true);
    expect($('manage-message-retry').hidden).toBe(false);
    expect($('manage-message-status').textContent).toContain('Editing is turned off');
    $('manage-message-save').click();
    expect(window.fetch).toHaveBeenCalledTimes(3);

    $('manage-message-retry').click();
    calls[3].respond(200, { message: null });
    await flush();
    expect($('manage-message').disabled).toBe(false);
    expect($('manage-message-retry').hidden).toBe(true);

    // Escape closes the panel and returns focus to the row button.
    $('manage-panel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('manage-panel').hidden).toBe(true);
    expect(document.activeElement).toBe(manageA);
    expect($('manage-message').value).toBe('');
  });

  it('saves and clears a message, updating the row without showing the text in the table', async () => {
    start();
    document.querySelector('[data-manage-tester][data-tester-id="1"]').click();
    calls[0].respond(200, { message: null });
    await flush();
    const text = '一'.repeat(499) + 'x';
    $('manage-message').value = text;
    $('manage-message').dispatchEvent(new Event('input'));
    expect($('manage-message-count').textContent).toBe('500 / 500');
    $('manage-message-save').click();
    $('manage-message-save').click();
    expect(window.fetch).toHaveBeenCalledTimes(2);
    expect(calls[1].body).toEqual({ testerId: 1, message: text });
    calls[1].respond(200, { tester: view({ hasMessage: true }) });
    await flush();
    const row = document.querySelector('tr[data-tester-row][data-tester-id="1"]');
    expect(row.querySelector('[data-cell="message"]').textContent).toBe('Set');
    expect(row.textContent).not.toContain('一');
    expect($('manage-message-status').textContent).toBe('Message saved.');

    $('manage-message-clear').click();
    expect(calls[2].body).toEqual({ testerId: 1, message: '' });
    calls[2].respond(200, { tester: view({ hasMessage: false }) });
    await flush();
    expect($('manage-message').value).toBe('');
    expect(row.querySelector('[data-cell="message"]').textContent).toBe('None');
  });

  it('confirms before rotating, shows the new code, and disables or enables one tester', async () => {
    start();
    document.querySelector('[data-manage-tester][data-tester-id="1"]').click();
    calls[0].respond(200, { message: null });
    await flush();

    $('manage-rotate').click();
    expect($('manage-rotate-confirm').hidden).toBe(false);
    expect($('manage-rotate-question').textContent).toContain('Ada Tester');
    expect(window.fetch).toHaveBeenCalledTimes(1);
    $('manage-panel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('manage-rotate-confirm').hidden).toBe(true);
    expect($('manage-panel').hidden).toBe(false);

    document.querySelector('input[name="manage-code-mode"][value="manual"]').click();
    $('manage-rotate').click();
    expect($('manage-error').textContent).toContain('Enter the new access code');
    $('manage-code').value = 'NEWCODE9';
    $('manage-rotate').click();
    $('manage-rotate-yes').click();
    $('manage-rotate-yes').click();
    expect(window.fetch).toHaveBeenCalledTimes(2);
    expect(calls[1].body).toEqual({ testerId: 1, codeMode: 'manual', code: 'NEWCODE9' });
    calls[1].respond(200, { tester: view(), code: 'NEWCODE9', generated: false, revokedSessions: 2 });
    await flush();
    expect($('code-reveal-value').textContent).toBe('NEWCODE9');
    expect($('code-reveal-context').textContent).toContain('Revoked sessions: 2');
    expect($('manage-code').value).toBe('');
    expect($('manage-rotate-confirm').hidden).toBe(true);

    // No second rotation while a code is on screen.
    $('manage-rotate').click();
    expect($('manage-error').textContent).toContain('Hide the code');
    $('code-reveal-done').click();

    $('manage-active-toggle').click();
    expect(calls[2].body).toEqual({ testerId: 1, active: false });
    calls[2].respond(200, { tester: view({ active: false, status: 'disabled' }), revokedSessions: 1 });
    await flush();
    const row = document.querySelector('tr[data-tester-row][data-tester-id="1"]');
    expect(row.querySelector('[data-cell="status"]').textContent).toBe('Disabled');
    expect($('manage-active-toggle').textContent).toBe('Enable tester');
    expect($('manage-feedback').textContent).toBe('Ada Tester is disabled. Revoked sessions: 1.');

    $('manage-active-toggle').click();
    expect(calls[3].body).toEqual({ testerId: 1, active: true });
    calls[3].respond(200, { tester: view(), revokedSessions: 0 });
    await flush();
    expect($('manage-feedback').textContent).toContain('Earlier sessions stay revoked');
  });

  it('blocks creation while rotation is pending and preserves the rotated code until dismissed', async () => {
    start();
    document.querySelector('[data-manage-tester][data-tester-id="1"]').click();
    calls[0].respond(200, { message: null });
    await flush();
    $('manage-rotate').click();
    $('manage-rotate-yes').click();

    $('create-name').value = 'Later Visitor';
    submitCreate();
    expect(window.fetch).toHaveBeenCalledTimes(2);
    expect($('create-error').textContent).toContain('Wait');
    calls[1].respond(200, { tester: view(), code: 'ROTATED-CODE', revokedSessions: 1 });
    await flush();
    submitCreate();
    expect(window.fetch).toHaveBeenCalledTimes(2);
    expect($('code-reveal-value').textContent).toBe('ROTATED-CODE');

    $('code-reveal-done').click();
    submitCreate();
    expect(calls[2].url).toBe('/iSquared/admin/api/testers/create');
    calls[2].respond(200, { tester: view({ id: 3, name: 'Later Visitor' }), code: 'CREATED-CODE' });
    await flush();
    expect($('code-reveal-value').textContent).toBe('CREATED-CODE');
  });

  it('blocks an already-confirmed rotation while creation is pending', async () => {
    start();
    document.querySelector('[data-manage-tester][data-tester-id="1"]').click();
    calls[0].respond(200, { message: null });
    await flush();
    $('manage-rotate').click();
    $('create-name').value = 'New Visitor';
    submitCreate();
    $('manage-rotate-yes').click();
    expect(window.fetch).toHaveBeenCalledTimes(2);
    expect($('manage-error').textContent).toContain('Wait');

    calls[1].respond(200, { tester: view({ id: 3, name: 'New Visitor' }), code: 'CREATED-CODE' });
    await flush();
    $('manage-rotate-yes').click();
    expect(window.fetch).toHaveBeenCalledTimes(2);
    expect($('code-reveal-value').textContent).toBe('CREATED-CODE');
    $('code-reveal-done').click();
    $('manage-rotate-yes').click();
    expect(calls[2].url).toBe('/iSquared/admin/api/testers/rotate-code');
    calls[2].respond(200, { tester: view(), code: 'ROTATED-CODE', revokedSessions: 0 });
    await flush();
    expect($('code-reveal-value').textContent).toBe('ROTATED-CODE');
  });

  it.each(['server', 'network'])('releases the shared code-action guard after a %s failure', async (failure) => {
    start();
    document.querySelector('[data-manage-tester][data-tester-id="1"]').click();
    calls[0].respond(200, { message: null });
    await flush();
    $('create-name').value = 'Retry Visitor';
    submitCreate();
    if (failure === 'server') calls[1].respond(503, { error: 'busy' });
    else calls[1].fail();
    await flush();

    $('manage-rotate').click();
    $('manage-rotate-yes').click();
    expect(calls[2].url).toBe('/iSquared/admin/api/testers/rotate-code');
    if (failure === 'server') calls[2].respond(503, { error: 'busy' });
    else calls[2].fail();
    await flush();
    submitCreate();
    expect(calls[3].url).toBe('/iSquared/admin/api/testers/create');
    calls[3].respond(200, { tester: view({ id: 3, name: 'Retry Visitor' }), code: 'RETRY-CODE' });
    await flush();
    expect($('code-reveal-value').textContent).toBe('RETRY-CODE');
  });

  it('sets and removes expiry and reports server errors for the open tester', async () => {
    start();
    document.querySelector('[data-manage-tester][data-tester-id="1"]').click();
    calls[0].respond(200, { message: null });
    await flush();

    $('manage-expiry-save').click();
    expect(window.fetch).toHaveBeenCalledTimes(1);
    expect($('manage-error').textContent).toContain('Choose a date');

    $('manage-expiry').value = '2026-11-01';
    $('manage-expiry-save').click();
    expect(calls[1].body).toEqual({ testerId: 1, expiresAt: '2026-11-01' });
    calls[1].respond(200, { tester: view({ status: 'expired', expiresAt: '2026-11-01T23:59:59.999Z' }) });
    await flush();
    const row = document.querySelector('tr[data-tester-row][data-tester-id="1"]');
    expect(row.querySelector('[data-cell="status"]').textContent).toBe('Expired');
    expect(row.querySelector('[data-cell="expires"] time').getAttribute('datetime')).toBe('2026-11-01T23:59:59.999Z');
    expect($('manage-expiry-current').textContent).toContain('2026-11-01 23:59:59 UTC');
    expect($('manage-feedback').textContent).toContain('now expired');

    $('manage-expiry-clear').click();
    expect(calls[2].body).toEqual({ testerId: 1, expiresAt: null });
    calls[2].respond(503, { error: 'busy', message: 'The database is busy. The expiry did not change.' });
    await flush();
    expect($('manage-error').textContent).toBe('The database is busy. The expiry did not change.');
    expect($('manage-expiry-clear').disabled).toBe(false);

    $('manage-expiry-clear').click();
    calls[3].respond(200, { tester: view() });
    await flush();
    expect(row.querySelector('[data-cell="expires"]').textContent).toBe('No expiry');
    expect($('manage-expiry-current').textContent).toBe('No expiry is set.');

    $('manage-expiry-clear').click();
    calls[4].fail();
    await flush();
    expect($('manage-error').textContent).toContain('Could not reach the server');
  });
});
