(function () {
  'use strict';

  var API = '/iSquared/admin/api';
  var ADMIN_HOME = '/iSquared/admin/';
  var MESSAGE_LIMIT = 500;
  var STATUS_LABELS = {
    active: 'Active',
    invited: 'Invited (never logged in)',
    disabled: 'Disabled',
    expired: 'Expired',
  };

  function byId(id) {
    return document.getElementById(id);
  }

  // Server timestamps are UTC; show them in the viewer's local time zone.
  function localizeTime(node) {
    var date = new Date(node.getAttribute('datetime'));
    if (!isNaN(date.getTime())) {
      node.textContent = date.toLocaleString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      });
      node.title = date.toISOString();
    }
  }
  document.querySelectorAll('time[data-localize]').forEach(localizeTime);

  var login = byId('admin-login');
  if (login) {
    var error = byId('form-error');
    login.addEventListener('submit', function (event) {
      event.preventDefault();
      error.hidden = true;
      fetch(API + '/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': login.dataset.csrf },
        body: JSON.stringify({
          username: byId('username').value,
          password: byId('password').value,
        }),
      })
        .then(function (response) {
          if (response.status === 200) {
            window.location.replace(ADMIN_HOME);
            return;
          }
          error.textContent = response.status === 429
            ? 'Too many attempts. Please wait and try again.'
            : 'Sign-in failed.';
          error.hidden = false;
        })
        .catch(function () {
          error.textContent = 'Could not reach the server.';
          error.hidden = false;
        });
    });
  }

  var logout = byId('admin-logout');
  if (logout) {
    logout.addEventListener('click', function () {
      fetch(API + '/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': logout.dataset.csrf },
        body: '{}',
      }).then(function () { window.location.replace(ADMIN_HOME); });
    });
  }

  var banner = byId('access-banner');
  var switchButton = byId('access-switch');
  var accessFeedback = byId('access-feedback');
  var createForm = byId('create-form');

  function csrfToken() {
    var source = banner || createForm || logout;
    return source && source.dataset ? source.dataset.csrf || '' : '';
  }

  function announce(text) {
    if (accessFeedback) accessFeedback.textContent = text;
  }

  // ── one-time code display ──────────────────────────────────────────────────
  // A returned code stays on screen until the administrator hides it. It is never written to the
  // URL, storage, an input value, or the console, and it is removed from the page when hidden.
  var reveal = {
    panel: byId('code-reveal'),
    value: byId('code-reveal-value'),
    context: byId('code-reveal-context'),
    copy: byId('code-reveal-copy'),
    done: byId('code-reveal-done'),
    feedback: byId('code-reveal-feedback'),
  };
  var shownCode = null;
  // Creation and rotation share one reveal, so only one may issue a code at a time.
  var codePending = false;
  var revealReturnFocus = null;

  function codeShowing() {
    return shownCode !== null;
  }

  function clearSelection() {
    if (typeof window.getSelection === 'function') {
      var selection = window.getSelection();
      if (selection && typeof selection.removeAllRanges === 'function') selection.removeAllRanges();
    }
  }

  function showCode(code, contextText, returnFocus) {
    if (!reveal.panel || !reveal.value) return;
    shownCode = code;
    revealReturnFocus = returnFocus || null;
    reveal.value.textContent = code;
    if (reveal.context) reveal.context.textContent = contextText;
    if (reveal.feedback) reveal.feedback.textContent = '';
    reveal.panel.hidden = false;
    if (typeof reveal.panel.scrollIntoView === 'function') reveal.panel.scrollIntoView({ block: 'nearest' });
    if (typeof reveal.panel.focus === 'function') reveal.panel.focus();
  }

  function hideCode() {
    shownCode = null;
    if (reveal.value) reveal.value.textContent = '';
    if (reveal.context) reveal.context.textContent = '';
    if (reveal.feedback) reveal.feedback.textContent = '';
    if (reveal.panel) reveal.panel.hidden = true;
    clearSelection();
  }

  function selectShownCode() {
    if (!reveal.value || typeof document.createRange !== 'function' || typeof window.getSelection !== 'function') return false;
    var range = document.createRange();
    range.selectNodeContents(reveal.value);
    var selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }

  if (reveal.copy) {
    reveal.copy.addEventListener('click', function () {
      if (!codeShowing()) return;
      var clipboard = typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function'
        ? navigator.clipboard
        : null;
      var manual = function () {
        var selected = selectShownCode();
        if (reveal.feedback) {
          reveal.feedback.textContent = selected
            ? 'Copying is not available here. The code is selected; press Ctrl+C (or Command+C) to copy it.'
            : 'Copying is not available here. Copy the code by hand.';
        }
      };
      if (!clipboard) {
        manual();
        return;
      }
      clipboard.writeText(shownCode).then(function () {
        if (reveal.feedback) reveal.feedback.textContent = 'Copied to the clipboard.';
      }, manual);
    });
  }
  if (reveal.done) {
    reveal.done.addEventListener('click', function () {
      var focusTarget = revealReturnFocus;
      revealReturnFocus = null;
      hideCode();
      if (focusTarget && typeof focusTarget.focus === 'function' && focusTarget.isConnected !== false) focusTarget.focus();
    });
  }
  if (typeof window.addEventListener === 'function') {
    // Leaving the page while a code is shown would lose it, so ask first; once the page is
    // actually hidden, remove the code so a back/forward cache copy does not keep it.
    window.addEventListener('beforeunload', function (event) {
      if (!codeShowing()) return undefined;
      event.preventDefault();
      event.returnValue = '';
      return '';
    });
    window.addEventListener('pagehide', hideCode);
  }

  /** An expired admin session: go to sign-in unless that would discard a code still on screen. */
  function sessionExpired(showError) {
    if (codeShowing()) {
      showError('Your admin session has expired, so nothing changed. Save the code shown above, hide it, then sign in again.');
      return;
    }
    window.location.replace(ADMIN_HOME);
  }

  function request(method, path, body) {
    var init = { method: method, credentials: 'same-origin', headers: { 'X-CSRF-Token': csrfToken() } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch(API + path, init).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        return { status: response.status, data: data && typeof data === 'object' ? data : {} };
      });
    });
  }

  function failureText(result, fallback) {
    var data = result.data || {};
    if (typeof data.message === 'string' && data.message) return data.message;
    if (result.status === 503) return 'The database is busy. Nothing changed. Try again in a moment.';
    if (result.status === 403) return 'The request was refused. Refresh the page and try again.';
    if (result.status === 404) return 'That tester no longer exists. Refresh the page.';
    return fallback;
  }

  function showIn(node, text) {
    if (!node) return;
    node.textContent = text;
    node.hidden = !text;
  }

  // ── table rows ────────────────────────────────────────────────────────────
  function rowFor(id) {
    return document.querySelector('tr[data-tester-row][data-tester-id="' + id + '"]');
  }

  function mutedText(text) {
    var span = document.createElement('span');
    span.className = 'muted';
    span.textContent = text;
    return span;
  }

  function timeNode(iso) {
    var node = document.createElement('time');
    node.setAttribute('datetime', iso);
    node.setAttribute('data-localize', '');
    node.textContent = iso;
    localizeTime(node);
    return node;
  }

  function fillStatus(cell, status) {
    cell.textContent = '';
    var badge = document.createElement('span');
    badge.className = 'badge badge-' + (Object.prototype.hasOwnProperty.call(STATUS_LABELS, status) ? status : 'disabled');
    badge.textContent = STATUS_LABELS[status] || status;
    cell.appendChild(badge);
  }

  function fillExpiry(cell, iso) {
    cell.textContent = '';
    cell.appendChild(iso ? timeNode(iso) : mutedText('No expiry'));
  }

  function fillMessage(cell, hasMessage) {
    cell.textContent = '';
    if (hasMessage) cell.textContent = 'Set';
    else cell.appendChild(mutedText('None'));
  }

  function writeTesterData(button, tester) {
    button.setAttribute('data-tester-active', tester.active ? '1' : '0');
    button.setAttribute('data-tester-status', tester.status);
    button.setAttribute('data-tester-expires', tester.expiresAt || '');
    button.setAttribute('data-tester-has-message', tester.hasMessage ? '1' : '0');
  }

  function applyTester(tester) {
    var row = rowFor(tester.id);
    if (!row) return;
    var status = row.querySelector('[data-cell="status"]');
    var expires = row.querySelector('[data-cell="expires"]');
    var message = row.querySelector('[data-cell="message"]');
    if (status) fillStatus(status, tester.status);
    if (expires) fillExpiry(expires, tester.expiresAt);
    if (message) fillMessage(message, tester.hasMessage);
    var button = row.querySelector('[data-manage-tester]');
    if (button) writeTesterData(button, tester);
  }

  function addRow(tester) {
    var tbody = document.querySelector('.table-wrap tbody');
    if (!tbody) return;
    var empty = tbody.querySelector('[data-empty-row]');
    if (empty) empty.remove();
    var row = document.createElement('tr');
    row.setAttribute('data-tester-row', '');
    row.setAttribute('data-tester-id', String(tester.id));
    var name = document.createElement('th');
    name.setAttribute('scope', 'row');
    name.textContent = tester.name;
    row.appendChild(name);
    ['0', '0'].forEach(function (count) {
      var cell = document.createElement('td');
      cell.className = 'num';
      cell.textContent = count;
      row.appendChild(cell);
    });
    var lastLogin = document.createElement('td');
    lastLogin.appendChild(mutedText('Never'));
    row.appendChild(lastLogin);
    [['status', fillStatus, tester.status], ['expires', fillExpiry, tester.expiresAt], ['message', fillMessage, tester.hasMessage]]
      .forEach(function (spec) {
        var cell = document.createElement('td');
        cell.setAttribute('data-cell', spec[0]);
        spec[1](cell, spec[2]);
        row.appendChild(cell);
      });
    var actions = document.createElement('td');
    actions.className = 'row-actions';
    var manageButton = document.createElement('button');
    manageButton.type = 'button';
    manageButton.textContent = 'Manage';
    manageButton.setAttribute('data-manage-tester', '');
    manageButton.setAttribute('data-tester-id', String(tester.id));
    manageButton.setAttribute('data-tester-name', tester.name);
    manageButton.setAttribute('aria-label', 'Manage ' + tester.name);
    writeTesterData(manageButton, tester);
    var deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'danger';
    deleteButton.textContent = 'Delete';
    deleteButton.setAttribute('data-delete-tester', '');
    deleteButton.setAttribute('data-tester-id', String(tester.id));
    deleteButton.setAttribute('data-tester-name', tester.name);
    actions.appendChild(manageButton);
    actions.appendChild(document.createTextNode(' '));
    actions.appendChild(deleteButton);
    row.appendChild(actions);
    tbody.insertBefore(row, tbody.firstChild);
    bindManageButton(manageButton);
    bindDeleteButton(deleteButton);
  }

  // ── global access switch ──────────────────────────────────────────────────
  if (banner && switchButton) {
    switchButton.addEventListener('click', function () {
      var turningOn = banner.getAttribute('data-enabled') !== '1';
      switchButton.disabled = true;
      accessFeedback.textContent = '';
      fetch(API + '/access', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': banner.dataset.csrf },
        body: JSON.stringify({ testerAccessEnabled: turningOn }),
      })
        .then(function (response) {
          return response.json().catch(function () { return {}; }).then(function (data) {
            return { status: response.status, data: data };
          });
        })
        .then(function (result) {
          if (result.status === 401) {
            switchButton.disabled = false;
            sessionExpired(announce);
            return;
          }
          if (result.status !== 200) {
            accessFeedback.textContent = result.status === 503
              ? 'The database is busy. The switch did not change. Refresh and try again.'
              : 'Could not change tester access. Refresh and try again.';
            switchButton.disabled = false;
            return;
          }
          var enabled = result.data.testerAccessEnabled === true;
          banner.setAttribute('data-enabled', enabled ? '1' : '0');
          banner.classList.toggle('access-off', !enabled);
          byId('access-state').textContent = enabled
            ? 'Tester access is on. Sessions that were still valid are restored.'
            : 'Tester access is off. Signed-in testers and protected APIs are blocked. Sessions were kept. A simulator that already started is not stopped.';
          switchButton.textContent = enabled ? 'Turn tester access off' : 'Turn tester access on';
          if (result.data.changed === false) {
            accessFeedback.textContent = enabled ? 'Tester access is already on.' : 'Tester access is already off.';
          } else if (enabled) {
            accessFeedback.textContent = 'Restored sessions: ' + Number(result.data.restoredSessions || 0) + '.';
          } else {
            accessFeedback.textContent = 'Tester access is off. Signed-in testers are blocked now.';
          }
          switchButton.disabled = false;
        })
        .catch(function () {
          accessFeedback.textContent = 'Could not reach the server. Refresh to check the current state.';
          switchButton.disabled = false;
        });
    });
  }

  // ── create a tester ───────────────────────────────────────────────────────
  function checkedValue(name) {
    var checked = document.querySelector('input[name="' + name + '"]:checked');
    return checked ? checked.value : 'generate';
  }

  if (createForm) {
    var createName = byId('create-name');
    var createCode = byId('create-code');
    var createExpiry = byId('create-expiry');
    var createSubmit = byId('create-submit');
    var createError = byId('create-error');
    var createBusy = false;
    var showCreateError = function (text) { showIn(createError, text); };
    var syncCreateMode = function () {
      var manual = checkedValue('create-code-mode') === 'manual';
      createCode.disabled = !manual;
      if (!manual) createCode.value = '';
    };
    document.querySelectorAll('input[name="create-code-mode"]').forEach(function (radio) {
      radio.addEventListener('change', syncCreateMode);
    });
    syncCreateMode();

    createForm.addEventListener('submit', function (event) {
      event.preventDefault();
      if (createBusy) return;
      showCreateError('');
      if (codeShowing()) {
        showCreateError('Hide the code shown above before creating another tester.');
        return;
      }
      if (codePending) {
        showCreateError('Wait for the current code request to finish before creating another tester.');
        return;
      }
      if (!createName.value.trim()) {
        showCreateError('Enter a tester name.');
        createName.focus();
        return;
      }
      var mode = checkedValue('create-code-mode');
      var body = { name: createName.value, codeMode: mode, expiresAt: createExpiry.value ? createExpiry.value : null };
      if (mode === 'manual') {
        if (!createCode.value.trim()) {
          showCreateError('Enter the access code you want to use, or choose a generated code.');
          createCode.focus();
          return;
        }
        body.code = createCode.value;
      }
      createBusy = true;
      codePending = true;
      createSubmit.disabled = true;
      request('POST', '/testers/create', body)
        .then(function (result) {
          createBusy = false;
          codePending = false;
          createSubmit.disabled = false;
          if (result.status === 401) {
            sessionExpired(showCreateError);
            return;
          }
          var data = result.data;
          if (result.status !== 200 || !data.tester || typeof data.code !== 'string') {
            showCreateError(failureText(result, 'Could not create the tester. Nothing was created.'));
            return;
          }
          createName.value = '';
          createCode.value = '';
          createExpiry.value = '';
          var generate = document.querySelector('input[name="create-code-mode"][value="generate"]');
          if (generate) generate.checked = true;
          syncCreateMode();
          addRow(data.tester);
          announce(data.tester.name + ' was added.');
          showCode(
            data.code,
            'Access code for ' + data.tester.name + (data.tester.expiresAt ? ', valid until ' + data.tester.expiresAt + '.' : '.') +
              ' Share it privately.',
            createName
          );
        })
        .catch(function () {
          createBusy = false;
          codePending = false;
          createSubmit.disabled = false;
          showCreateError(
            'Could not reach the server. Refresh to check whether the tester was created. If it was, rotate their code to get one you can share.'
          );
        });
    });
  }

  // ── manage one tester ─────────────────────────────────────────────────────
  var manage = {
    panel: byId('manage-panel'),
    title: byId('manage-title'),
    close: byId('manage-close'),
    summary: byId('manage-summary'),
    error: byId('manage-error'),
    feedback: byId('manage-feedback'),
    activeState: byId('manage-active-state'),
    activeToggle: byId('manage-active-toggle'),
    codeInput: byId('manage-code'),
    rotate: byId('manage-rotate'),
    rotateConfirm: byId('manage-rotate-confirm'),
    rotateQuestion: byId('manage-rotate-question'),
    rotateYes: byId('manage-rotate-yes'),
    rotateNo: byId('manage-rotate-no'),
    expiryCurrent: byId('manage-expiry-current'),
    expiryInput: byId('manage-expiry'),
    expirySave: byId('manage-expiry-save'),
    expiryClear: byId('manage-expiry-clear'),
    message: byId('manage-message'),
    messageCount: byId('manage-message-count'),
    messageStatus: byId('manage-message-status'),
    messageSave: byId('manage-message-save'),
    messageClear: byId('manage-message-clear'),
    messageRetry: byId('manage-message-retry'),
  };
  var manageReady = Boolean(manage.panel && manage.title && manage.message && manage.activeToggle && manage.rotate);
  var target = null;
  var manageTrigger = null;
  var manageBusy = false;
  var messageReady = false;
  var messageLoad = 0;

  function readTarget(button) {
    return {
      id: Number(button.getAttribute('data-tester-id')),
      name: button.getAttribute('data-tester-name') || '',
      active: button.getAttribute('data-tester-active') !== '0',
      status: button.getAttribute('data-tester-status') || '',
      expiresAt: button.getAttribute('data-tester-expires') || null,
      hasMessage: button.getAttribute('data-tester-has-message') === '1',
    };
  }

  function showManageError(text) {
    showIn(manage.error, text);
  }

  function syncManageButtons() {
    if (!manageReady) return;
    [manage.activeToggle, manage.rotate, manage.rotateYes, manage.expirySave, manage.expiryClear].forEach(function (button) {
      if (button) button.disabled = manageBusy;
    });
    manage.message.disabled = manageBusy || !messageReady;
    if (manage.messageSave) manage.messageSave.disabled = manageBusy || !messageReady;
    if (manage.messageClear) manage.messageClear.disabled = manageBusy || !messageReady;
  }

  function updateMessageCount() {
    if (!manage.messageCount) return;
    var length = manage.message.value.length;
    manage.messageCount.textContent = length + ' / ' + MESSAGE_LIMIT;
    manage.messageCount.className = length > MESSAGE_LIMIT ? 'over-limit' : '';
  }

  function syncManageCodeMode() {
    if (!manage.codeInput) return;
    var manual = checkedValue('manage-code-mode') === 'manual';
    manage.codeInput.disabled = !manual;
    if (!manual) manage.codeInput.value = '';
  }

  function renderTarget() {
    if (!target) return;
    manage.title.textContent = 'Manage ' + target.name;
    if (manage.summary) manage.summary.textContent = 'Status: ' + (STATUS_LABELS[target.status] || target.status) + '.';
    if (manage.activeState) {
      manage.activeState.textContent = target.active
        ? 'This tester is enabled.'
        : 'This tester is disabled. Their code does not work.';
    }
    manage.activeToggle.textContent = target.active ? 'Disable tester' : 'Enable tester';
    if (manage.expiryCurrent) {
      manage.expiryCurrent.textContent = target.expiresAt
        ? 'Current expiry: ' + target.expiresAt.replace('T', ' ').replace(/\.\d+Z$/, ' UTC') + '.'
        : 'No expiry is set.';
    }
  }

  function hideRotateConfirm() {
    if (manage.rotateConfirm) manage.rotateConfirm.hidden = true;
  }

  function resetManageInputs() {
    var generate = document.querySelector('input[name="manage-code-mode"][value="generate"]');
    if (generate) generate.checked = true;
    syncManageCodeMode();
    hideRotateConfirm();
    if (manage.expiryInput) manage.expiryInput.value = '';
    manage.message.value = '';
    updateMessageCount();
    if (manage.messageStatus) manage.messageStatus.textContent = '';
    if (manage.messageRetry) manage.messageRetry.hidden = true;
    showManageError('');
    if (manage.feedback) manage.feedback.textContent = '';
  }

  function failMessageLoad(text) {
    messageReady = false;
    manage.message.value = '';
    updateMessageCount();
    if (manage.messageStatus) {
      manage.messageStatus.textContent = text + ' Editing is turned off so the saved message is not overwritten.';
    }
    if (manage.messageRetry) manage.messageRetry.hidden = false;
    syncManageButtons();
  }

  /** Loads one tester's message. A late answer for a tester that is no longer open is ignored. */
  function loadMessage() {
    if (!target) return;
    var id = target.id;
    messageLoad += 1;
    var load = messageLoad;
    messageReady = false;
    manage.message.value = '';
    updateMessageCount();
    if (manage.messageRetry) manage.messageRetry.hidden = true;
    if (manage.messageStatus) manage.messageStatus.textContent = 'Loading the current message…';
    syncManageButtons();
    request('GET', '/testers/message?testerId=' + encodeURIComponent(String(id)))
      .then(function (result) {
        if (load !== messageLoad || !target || target.id !== id) return;
        if (result.status === 401) {
          failMessageLoad('Your admin session has expired.');
          sessionExpired(showManageError);
          return;
        }
        var message = result.data.message;
        if (result.status !== 200 || (message !== null && typeof message !== 'string')) {
          failMessageLoad(failureText(result, 'Could not load the current message.'));
          return;
        }
        manage.message.value = message || '';
        updateMessageCount();
        messageReady = true;
        if (manage.messageStatus) manage.messageStatus.textContent = message ? '' : 'No message is set.';
        syncManageButtons();
      })
      .catch(function () {
        if (load !== messageLoad || !target || target.id !== id) return;
        failMessageLoad('Could not reach the server.');
      });
  }

  function openManage(button) {
    if (!manageReady) return;
    if (manageBusy) {
      showManageError('Wait for the current change to finish.');
      return;
    }
    target = readTarget(button);
    manageTrigger = button;
    resetManageInputs();
    renderTarget();
    manage.panel.hidden = false;
    if (typeof manage.panel.scrollIntoView === 'function') manage.panel.scrollIntoView({ block: 'nearest' });
    manage.title.focus();
    loadMessage();
  }

  function closeManage() {
    if (!manageReady) return;
    messageLoad += 1;
    target = null;
    messageReady = false;
    resetManageInputs();
    manage.panel.hidden = true;
    syncManageButtons();
    var focusTarget = manageTrigger;
    manageTrigger = null;
    if (focusTarget && focusTarget.isConnected !== false && typeof focusTarget.focus === 'function') focusTarget.focus();
  }

  /** Runs one change for the open tester. Row updates always apply; panel updates only if still open. */
  function manageAction(path, body, fallback, onSuccess) {
    if (!target || manageBusy) return;
    var issuesCode = path === '/testers/rotate-code';
    if (issuesCode && codePending) {
      showManageError('Wait for the current code request to finish before rotating a code.');
      return;
    }
    if (issuesCode) codePending = true;
    var id = target.id;
    var name = target.name;
    manageBusy = true;
    showManageError('');
    if (manage.feedback) manage.feedback.textContent = '';
    syncManageButtons();
    var report = function (text) {
      if (target && target.id === id) showManageError(text);
      else announce(name + ': ' + text);
    };
    request('POST', path, body)
      .then(function (result) {
        manageBusy = false;
        if (issuesCode) codePending = false;
        syncManageButtons();
        if (result.status === 401) {
          sessionExpired(report);
          return;
        }
        if (result.status !== 200 || !result.data.tester) {
          report(failureText(result, fallback));
          return;
        }
        var tester = result.data.tester;
        applyTester(tester);
        var stillOpen = Boolean(target && target.id === id);
        if (stillOpen) {
          target.active = tester.active;
          target.status = tester.status;
          target.expiresAt = tester.expiresAt;
          target.hasMessage = tester.hasMessage;
          renderTarget();
        }
        var note = onSuccess(result.data, stillOpen);
        if (note) {
          if (stillOpen && manage.feedback) manage.feedback.textContent = note;
          else announce(note);
        }
      })
      .catch(function () {
        manageBusy = false;
        if (issuesCode) codePending = false;
        syncManageButtons();
        report('Could not reach the server. Refresh to check whether the change was applied.');
      });
  }

  function bindManageButton(button) {
    button.addEventListener('click', function () { openManage(button); });
  }
  document.querySelectorAll('[data-manage-tester]').forEach(bindManageButton);

  if (manageReady) {
    if (manage.close) manage.close.addEventListener('click', closeManage);
    manage.panel.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (manage.rotateConfirm && !manage.rotateConfirm.hidden) {
        hideRotateConfirm();
        manage.rotate.focus();
      } else {
        closeManage();
      }
    });
    document.querySelectorAll('input[name="manage-code-mode"]').forEach(function (radio) {
      radio.addEventListener('change', syncManageCodeMode);
    });
    manage.message.addEventListener('input', updateMessageCount);

    manage.activeToggle.addEventListener('click', function () {
      if (!target) return;
      var enabling = !target.active;
      manageAction('/testers/active', { testerId: target.id, active: enabling }, 'Could not change access for this tester. Nothing changed.', function (data) {
        return enabling
          ? data.tester.name + ' is enabled. Earlier sessions stay revoked; they sign in again with their code.'
          : data.tester.name + ' is disabled. Revoked sessions: ' + Number(data.revokedSessions || 0) + '.';
      });
    });

    var rotateBody = function () {
      var mode = checkedValue('manage-code-mode');
      if (mode !== 'manual') return { codeMode: 'generate' };
      var code = manage.codeInput ? manage.codeInput.value : '';
      if (!code.trim()) return null;
      return { codeMode: 'manual', code: code };
    };
    manage.rotate.addEventListener('click', function () {
      if (!target) return;
      showManageError('');
      if (codeShowing()) {
        showManageError('Hide the code shown above before rotating a code.');
        return;
      }
      if (codePending) {
        showManageError('Wait for the current code request to finish before rotating a code.');
        return;
      }
      if (!rotateBody()) {
        showManageError('Enter the new access code, or choose a generated code.');
        if (manage.codeInput) manage.codeInput.focus();
        return;
      }
      if (manage.rotateQuestion) {
        manage.rotateQuestion.textContent = 'Replace the code for ' + target.name +
          '? Their old code stops working immediately and every session they have is revoked.';
      }
      manage.rotateConfirm.hidden = false;
      manage.rotateYes.focus();
    });
    manage.rotateNo.addEventListener('click', function () {
      hideRotateConfirm();
      manage.rotate.focus();
    });
    manage.rotateYes.addEventListener('click', function () {
      if (!target || codeShowing()) return;
      var body = rotateBody();
      if (!body) {
        hideRotateConfirm();
        showManageError('Enter the new access code, or choose a generated code.');
        return;
      }
      body.testerId = target.id;
      var returnFocus = manage.rotate;
      manageAction('/testers/rotate-code', body, 'Could not rotate the code. The old code still works.', function (data, stillOpen) {
        if (typeof data.code === 'string') {
          showCode(
            data.code,
            'New access code for ' + data.tester.name + '. The old code no longer works. Revoked sessions: ' +
              Number(data.revokedSessions || 0) + '. Share it privately.',
            stillOpen ? returnFocus : null
          );
        }
        if (stillOpen) {
          hideRotateConfirm();
          var generate = document.querySelector('input[name="manage-code-mode"][value="generate"]');
          if (generate) generate.checked = true;
          syncManageCodeMode();
        }
        return 'Code rotated for ' + data.tester.name + '.';
      });
    });

    if (manage.expirySave) {
      manage.expirySave.addEventListener('click', function () {
        if (!target) return;
        if (!manage.expiryInput || !manage.expiryInput.value) {
          showManageError('Choose a date, or use Remove expiry.');
          if (manage.expiryInput) manage.expiryInput.focus();
          return;
        }
        manageAction('/testers/expiry', { testerId: target.id, expiresAt: manage.expiryInput.value }, 'Could not change the expiry. Nothing changed.', function (data, stillOpen) {
          if (stillOpen && manage.expiryInput) manage.expiryInput.value = '';
          return data.tester.status === 'expired'
            ? data.tester.name + ' is now expired. Their code stops working until the expiry is extended or removed.'
            : 'Expiry saved for ' + data.tester.name + '.';
        });
      });
    }
    if (manage.expiryClear) {
      manage.expiryClear.addEventListener('click', function () {
        if (!target) return;
        manageAction('/testers/expiry', { testerId: target.id, expiresAt: null }, 'Could not remove the expiry. Nothing changed.', function (data) {
          return 'Expiry removed for ' + data.tester.name + '.';
        });
      });
    }

    var saveMessage = function (text) {
      if (!target || !messageReady) return;
      if (text.length > MESSAGE_LIMIT) {
        showManageError('Messages can be at most ' + MESSAGE_LIMIT + ' characters.');
        return;
      }
      manageAction('/testers/message', { testerId: target.id, message: text }, 'Could not save the message. Nothing changed.', function (data, stillOpen) {
        if (stillOpen) {
          manage.message.value = data.tester.hasMessage ? text.trim() : '';
          updateMessageCount();
          if (manage.messageStatus) manage.messageStatus.textContent = data.tester.hasMessage ? 'Message saved.' : 'No message is set.';
        }
        return data.tester.hasMessage ? 'Message saved for ' + data.tester.name + '.' : 'Message cleared for ' + data.tester.name + '.';
      });
    };
    if (manage.messageSave) {
      manage.messageSave.addEventListener('click', function () { saveMessage(manage.message.value); });
    }
    if (manage.messageClear) {
      manage.messageClear.addEventListener('click', function () { saveMessage(''); });
    }
    if (manage.messageRetry) {
      manage.messageRetry.addEventListener('click', loadMessage);
    }
  }

  // ── delete a tester ───────────────────────────────────────────────────────
  var deletePanel = byId('delete-panel');
  var deleteConfirm = byId('delete-confirm');
  var deleteSubmit = byId('delete-submit');
  var deleteCancel = byId('delete-cancel');
  var deleteError = byId('delete-error');
  var pendingDelete = null;
  function closeDelete() {
    pendingDelete = null;
    if (deletePanel) deletePanel.hidden = true;
    if (deleteConfirm) deleteConfirm.value = '';
    if (deleteSubmit) deleteSubmit.disabled = true;
    if (deleteError) {
      deleteError.hidden = true;
      deleteError.textContent = '';
    }
  }
  function bindDeleteButton(button) {
    if (!deletePanel || !deleteConfirm || !deleteSubmit) return;
    button.addEventListener('click', function () {
      pendingDelete = { id: Number(button.getAttribute('data-tester-id')), name: button.getAttribute('data-tester-name') || '' };
      deleteConfirm.value = '';
      deleteSubmit.disabled = true;
      deleteError.hidden = true;
      deletePanel.hidden = false;
      deleteConfirm.focus();
    });
  }
  if (deletePanel && deleteConfirm && deleteSubmit) {
    document.querySelectorAll('[data-delete-tester]').forEach(bindDeleteButton);
    deleteConfirm.addEventListener('input', function () {
      deleteSubmit.disabled = !pendingDelete || deleteConfirm.value !== pendingDelete.name;
    });
    if (deleteCancel) deleteCancel.addEventListener('click', closeDelete);
    deleteSubmit.addEventListener('click', function () {
      if (!pendingDelete || deleteConfirm.value !== pendingDelete.name) return;
      var doomed = pendingDelete;
      deleteSubmit.disabled = true;
      fetch(API + '/testers/delete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': banner ? banner.dataset.csrf : '' },
        body: JSON.stringify({ testerId: doomed.id, confirmName: deleteConfirm.value }),
      })
        .then(function (response) {
          return response.json().catch(function () { return {}; }).then(function (data) {
            return { status: response.status, data: data };
          });
        })
        .then(function (result) {
          if (result.status === 401) {
            deleteSubmit.disabled = deleteConfirm.value !== doomed.name;
            sessionExpired(function (text) {
              deleteError.hidden = false;
              deleteError.textContent = text;
            });
            return;
          }
          if (result.status !== 200) {
            deleteError.hidden = false;
            deleteError.textContent = result.data && result.data.message
              ? result.data.message
              : 'Could not delete that tester. Nothing was deleted.';
            deleteSubmit.disabled = deleteConfirm.value !== doomed.name;
            return;
          }
          var rowButton = document.querySelector('[data-delete-tester][data-tester-id="' + doomed.id + '"]');
          if (rowButton && rowButton.closest('tr')) rowButton.closest('tr').remove();
          if (manageIsOpenFor(doomed.id)) closeManage();
          var note = 'Tester deleted.';
          if (result.data.remoteStop === 'unconfirmed') {
            note += ' A remote simulator session could not be confirmed stopped. It may keep running until the provider ends it.';
          } else if (result.data.remoteStop === 'skipped_provider_disabled') {
            note += ' No live simulator provider is configured, so no remote stop was attempted.';
          }
          closeDelete();
          accessFeedback.textContent = note;
        })
        .catch(function () {
          deleteError.hidden = false;
          deleteError.textContent = 'Could not reach the server. Refresh to check whether the tester is still listed.';
          deleteSubmit.disabled = false;
        });
    });
  }

  function manageIsOpenFor(id) {
    return Boolean(target && target.id === id);
  }
})();
