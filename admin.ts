type AdminRecord = { icNumber: string; userId: string; updatedAt: string };

type ApiError = { error?: string; message?: string };

let csrfToken = '';
let noticeTimer = 0;

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body) headers.set('Content-Type', 'application/json');
  if (csrfToken && init.method && init.method !== 'GET') headers.set('X-CSRF-Token', csrfToken);
  const response = await fetch(url, { ...init, headers, credentials: 'same-origin' });
  const payload = await response.json().catch(() => ({})) as T & ApiError;
  if (!response.ok) {
    if (response.status === 401) csrfToken = '';
    const error = payload.error || payload.message || 'request_failed';
    throw new Error(error);
  }
  return payload;
}

function frame(root: HTMLDivElement, body: string) {
  root.innerHTML = `
    <div class="shell">
      <aside class="rail" aria-label="KeyVault administration">
        <a class="brand" href="/" aria-label="KeyVault Lookup home">
          <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 5.2a3.5 3.5 0 0 0-3.5 3.5c0 1.05.46 1.98 1.19 2.62L8.6 17h6.8l-1.09-5.68A3.48 3.48 0 0 0 15.5 8.7 3.5 3.5 0 0 0 12 5.2Z" fill="currentColor"/></svg></span>
          <span class="brand-name">keyvault</span>
        </a>
        <div class="rail-meta"><p class="rail-label">Record control</p><p class="rail-title">Manage records with care.</p></div>
        <p class="rail-stamp">KEYVAULT / ADMIN<br />PRIVATE RECORD CONTROL</p>
      </aside>
      <main class="main">
        <div class="topline"><p class="eyebrow">Administrator workspace</p><a class="status-chip nav-chip" href="/">Back to lookup <span aria-hidden="true">↗</span></a></div>
        <header class="hero admin-hero"><p class="eyebrow">Records stay on the server</p><h1>Manage credential records.</h1><p class="hero-copy">Add or update the IC number, ID number, and password tied to a lookup record.</p></header>
        ${body}
        <footer class="footer">KEYVAULT / ADMIN WORKSPACE <span>—</span> ADMIN-MANAGED CREDENTIALS</footer>
      </main>
    </div>
  `;
}

function showNotice(message: string, tone: 'success' | 'error' = 'success') {
  const notice = document.querySelector<HTMLDivElement>('#admin-notice');
  if (!notice) return;
  notice.textContent = message;
  notice.className = `feedback admin-notice ${tone}`;
  notice.hidden = false;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { notice.hidden = true; }, 5000);
}

function presentError(error: unknown) {
  const code = error instanceof Error ? error.message : 'request_failed';
  const message = code === 'unauthorized' ? 'That admin ID or password did not match.'
    : code === 'rate_limited' ? 'Too many sign-in attempts. Wait a while, then try again.'
      : code === 'invalid_record' ? 'Enter a 12-digit IC number, an ID number, and a password.'
        : code === 'invalid_ic' ? 'Enter a valid 12-digit IC number.'
          : 'The request could not be completed. Try again in a moment.';
  showNotice(message, 'error');
}

function renderSignIn(root: HTMLDivElement) {
  frame(root, `
    <section class="lookup-section admin-section" aria-labelledby="admin-title">
      <div class="section-index">01 / Sign in</div>
      <div class="lookup-card admin-card">
        <h2 id="admin-title">Admin sign in</h2>
        <p class="form-copy">Use your administrator account to manage lookup records.</p>
        <p class="demo-note"><span aria-hidden="true">!</span><span><strong>Security note.</strong> The supplied admin password is weak; change it before storing real credentials. Restrict who can access this site.</span></p>
        <div id="admin-notice" class="feedback admin-notice" role="status" aria-live="polite" hidden></div>
        <form class="admin-form" id="admin-login-form">
          <label class="admin-field"><span>Admin ID</span><input class="code-input" name="username" autocomplete="username" required maxlength="128" /></label>
          <label class="admin-field"><span>Password</span><input class="code-input" name="password" type="password" autocomplete="current-password" required maxlength="256" /></label>
          <button class="lookup-button admin-submit" type="submit">Sign in</button>
        </form>
      </div>
    </section>
  `);
  const form = document.querySelector<HTMLFormElement>('#admin-login-form');
  const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!form || !button) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const username = String(data.get('username') || '').trim();
    const password = String(data.get('password') || '');
    button.disabled = true;
    button.textContent = 'Signing in…';
    try {
      const result = await api<{ csrfToken: string }>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      csrfToken = result.csrfToken;
      renderDashboard(root);
    } catch (error) {
      presentError(error);
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = 'Sign in';
      }
    }
  });
}

function createCell(text: string, className = '') {
  const cell = document.createElement('span');
  cell.className = className;
  cell.textContent = text;
  return cell;
}

async function loadRecords() {
  const list = document.querySelector<HTMLDivElement>('#record-list');
  const count = document.querySelector<HTMLSpanElement>('#record-count');
  if (!list || !count) return;
  list.replaceChildren(createCell('Loading records…', 'record-empty'));
  try {
    const response = await api<{ records: AdminRecord[] }>('/api/admin/records');
    count.textContent = `${response.records.length} ${response.records.length === 1 ? 'record' : 'records'}`;
    list.replaceChildren();
    if (!response.records.length) {
      list.append(createCell('No records yet. Add your first record above.', 'record-empty'));
      return;
    }
    for (const record of response.records) {
      const row = document.createElement('div');
      row.className = 'record-list-row';
      const details = document.createElement('div');
      details.className = 'record-details';
      details.append(
        createCell(record.icNumber, 'record-ic mono'),
        createCell(`ID number · ${record.userId}`, 'record-user'),
        createCell('Password · masked', 'record-password'),
        createCell(`Updated ${new Date(record.updatedAt).toLocaleString()}`, 'record-date'),
      );
      const actions = document.createElement('div');
      actions.className = 'record-actions';
      const reveal = document.createElement('button');
      reveal.type = 'button';
      reveal.className = 'result-action reveal-record-action';
      reveal.textContent = 'Reveal';
      reveal.setAttribute('aria-expanded', 'false');
      const passwordValue = details.querySelector<HTMLSpanElement>('.record-password');
      let isRevealed = false;
      let isLoading = false;
      reveal.addEventListener('click', async () => {
        if (isLoading) return;
        if (isRevealed) {
          if (passwordValue) {
            passwordValue.textContent = 'Password · masked';
            passwordValue.classList.remove('record-password-visible');
          }
          reveal.textContent = 'Reveal';
          reveal.setAttribute('aria-expanded', 'false');
          isRevealed = false;
          return;
        }
        isLoading = true;
        reveal.disabled = true;
        reveal.textContent = 'Loading…';
        try {
          const result = await api<{ password: string }>(`/api/admin/records/${encodeURIComponent(record.icNumber)}/password`);
          if (passwordValue) {
            passwordValue.textContent = `Password · ${result.password}`;
            passwordValue.classList.add('record-password-visible');
          }
          reveal.textContent = 'Mask';
          reveal.setAttribute('aria-expanded', 'true');
          isRevealed = true;
        } catch (error) {
          presentError(error);
          reveal.textContent = 'Reveal';
        } finally {
          isLoading = false;
          reveal.disabled = false;
        }
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'result-action danger-action';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove record for IC number ${record.icNumber}`);
      remove.addEventListener('click', async () => {
        if (!window.confirm('Remove this saved record? This cannot be undone.')) return;
        try {
          await api(`/api/admin/records/${encodeURIComponent(record.icNumber)}`, { method: 'DELETE' });
          showNotice('Record removed.');
          await loadRecords();
        } catch (error) {
          presentError(error);
        }
      });
      actions.append(reveal, remove);
      row.append(details, actions);
      list.append(row);
    }
  } catch (error) {
    list.replaceChildren(createCell('Could not load records. Refresh the page and sign in again.', 'record-empty'));
    presentError(error);
  }
}

function renderDashboard(root: HTMLDivElement) {
  frame(root, `
    <div id="admin-notice" class="feedback admin-notice" role="status" aria-live="polite" hidden></div>
    <section class="lookup-section admin-section" aria-labelledby="record-form-title">
      <div class="section-index">01 / Record</div>
      <div class="lookup-card admin-card">
        <div class="admin-card-head"><div><h2 id="record-form-title">Add or update a record</h2><p class="form-copy">An existing IC number will be updated with the new ID number and password.</p></div><button class="result-action" id="logout-button" type="button">Sign out</button></div>
        <p class="demo-note"><span aria-hidden="true">!</span><span><strong>Privacy note.</strong> Public lookups require only an IC number. Restrict site access before adding real credentials.</span></p>
        <form class="admin-form record-form" id="record-form">
          <label class="admin-field"><span>IC number · 12 digits</span><input class="code-input" name="icNumber" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="000000000000" required /></label>
          <label class="admin-field"><span>ID number</span><input class="code-input" name="userId" autocomplete="off" maxlength="191" required /></label>
          <div class="admin-field">
            <label for="record-password-input">Password</label>
            <div class="password-input-wrap">
              <input class="code-input" id="record-password-input" name="password" type="password" autocomplete="new-password" maxlength="512" required />
              <button class="password-toggle" id="record-password-toggle" type="button" aria-controls="record-password-input" aria-pressed="false">Reveal</button>
            </div>
          </div>
          <button class="lookup-button admin-submit" type="submit">Save record</button>
        </form>
      </div>
    </section>
    <section class="lookup-section admin-section saved-section" aria-labelledby="saved-title">
      <div class="section-index">02 / Saved</div>
      <div class="lookup-card admin-card saved-card">
        <div class="admin-card-head"><div><h2 id="saved-title">Saved records</h2><p class="form-copy">Passwords stay masked until you reveal one.</p></div><span class="status-chip" id="record-count">…</span></div>
        <div class="record-list" id="record-list" aria-live="polite"></div>
      </div>
    </section>
  `);
  const form = document.querySelector<HTMLFormElement>('#record-form');
  const icInput = form?.elements.namedItem('icNumber') as HTMLInputElement | null;
  const recordPasswordInput = form?.elements.namedItem('password') as HTMLInputElement | null;
  const passwordToggle = document.querySelector<HTMLButtonElement>('#record-password-toggle');
  const saveButton = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
  const logoutButton = document.querySelector<HTMLButtonElement>('#logout-button');
  if (icInput) icInput.addEventListener('input', () => { icInput.value = icInput.value.replace(/\D/g, '').slice(0, 12); });
  passwordToggle?.addEventListener('click', () => {
    if (!recordPasswordInput) return;
    const revealPassword = recordPasswordInput.type === 'password';
    recordPasswordInput.type = revealPassword ? 'text' : 'password';
    passwordToggle.textContent = revealPassword ? 'Mask' : 'Reveal';
    passwordToggle.setAttribute('aria-pressed', String(revealPassword));
    passwordToggle.setAttribute('aria-label', revealPassword ? 'Mask password before saving' : 'Reveal password before saving');
  });
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form || !saveButton) return;
    const data = new FormData(form);
    const icNumber = String(data.get('icNumber') || '').trim();
    const userId = String(data.get('userId') || '').trim();
    const password = String(data.get('password') || '');
    if (!/^\d{12}$/.test(icNumber) || !userId || !password) {
      showNotice('Enter a 12-digit IC number, an ID number, and a password.', 'error');
      return;
    }
    saveButton.disabled = true;
    saveButton.textContent = 'Saving…';
    try {
      await api('/api/admin/records', { method: 'POST', body: JSON.stringify({ icNumber, userId, password }) });
      form.reset();
      if (recordPasswordInput) recordPasswordInput.type = 'password';
      if (passwordToggle) {
        passwordToggle.textContent = 'Reveal';
        passwordToggle.setAttribute('aria-pressed', 'false');
        passwordToggle.setAttribute('aria-label', 'Reveal password before saving');
      }
      showNotice('Record saved.');
      await loadRecords();
    } catch (error) {
      presentError(error);
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Save record';
    }
  });
  logoutButton?.addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch { /* Expired sessions still return to sign-in. */ }
    csrfToken = '';
    renderSignIn(root);
  });
  void loadRecords();
}

export async function renderAdmin(root: HTMLDivElement) {
  frame(root, '<div class="feedback admin-notice" id="admin-notice" role="status" aria-live="polite" hidden></div>');
  try {
    const session = await api<{ authenticated: boolean; csrfToken?: string }>('/api/admin/session');
    if (session.authenticated && session.csrfToken) {
      csrfToken = session.csrfToken;
      renderDashboard(root);
    } else {
      renderSignIn(root);
    }
  } catch {
    renderSignIn(root);
    showNotice('The admin service is not available. Try again in a moment.', 'error');
  }
}
