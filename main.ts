import './styles.css';

type CredentialRecord = {
  userId: string;
  password: string;
};

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('The application mount point is missing.');

if (window.location.pathname.startsWith('/admin')) {
  document.title = 'Admin — KeyVault Lookup';
  void import('./admin').then(({ renderAdmin }) => renderAdmin(app));
} else {
  renderLookup(app);
}

function renderLookup(root: HTMLDivElement) {
  document.title = 'KeyVault Lookup';
  root.innerHTML = `
    <div class="shell">
      <aside class="rail" aria-label="KeyVault information">
        <a class="brand" href="/" aria-label="KeyVault Lookup home">
          <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 5.2a3.5 3.5 0 0 0-3.5 3.5c0 1.05.46 1.98 1.19 2.62L8.6 17h6.8l-1.09-5.68A3.48 3.48 0 0 0 15.5 8.7 3.5 3.5 0 0 0 12 5.2Z" fill="currentColor"/></svg></span>
          <span class="brand-name">keyvault</span>
        </a>
        <div class="rail-meta"><p class="rail-label">Credential lookup</p><p class="rail-title">One IC. One clear record.</p></div>
        <p class="rail-stamp">KEYVAULT / 01<br />ADMIN-MANAGED RECORDS</p>
      </aside>
      <main class="main">
        <div class="topline"><p class="eyebrow">Authorized record lookup</p><a class="status-chip nav-chip" href="/admin">Admin sign in <span aria-hidden="true">↗</span></a></div>
        <header class="hero">
          <p class="eyebrow">A small utility for a precise answer</p>
          <h1>Find your ID number and Password here</h1>
          <p class="hero-copy">Enter the IC number linked to your record to retrieve its ID number and password. Passwords stay masked until you choose to reveal them.</p>
        </header>
        <section class="lookup-section" aria-labelledby="lookup-title">
          <div class="section-index">01 / Lookup</div>
          <div class="lookup-card">
            <h2 id="lookup-title">Enter your IC number here</h2>
            <p class="form-copy">Enter the 12-digit IC number associated with the record.</p>
            <form class="lookup-form" id="lookup-form" novalidate>
              <div class="input-wrap">
                <label class="sr-only" for="ic-input">12-digit IC number</label>
                <input class="code-input" id="ic-input" name="ic" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="000000000000" aria-describedby="lookup-feedback" />
              </div>
              <button class="lookup-button" id="lookup-button" type="submit">Find my details</button>
            </form>
            <p class="demo-note"><span aria-hidden="true">!</span><span><strong>Privacy note.</strong> This lookup uses an IC number as its only check. Restrict who can access this site before storing real credentials.</span></p>
          </div>
        </section>
        <div id="lookup-feedback" class="feedback" role="status" aria-live="polite" hidden></div>
        <section class="result-card" id="result-card" aria-labelledby="result-title" hidden>
          <div class="result-heading"><h2 id="result-title">Matched record</h2><span class="verified">Record located</span></div>
          <div class="credential-row">
            <span class="credential-label">ID number</span>
            <span class="credential-value" id="user-id-value"></span>
            <button class="result-action" type="button" data-copy="userId">Copy</button>
          </div>
          <div class="credential-row">
            <span class="credential-label">Password</span>
            <span class="credential-value" id="password-value"></span>
            <button class="result-action" id="reveal-button" type="button">Reveal</button>
          </div>
          <div class="credential-row">
            <span class="credential-label">Copy password</span>
            <span class="credential-value" aria-hidden="true">Available when needed</span>
            <button class="result-action" type="button" data-copy="password">Copy</button>
          </div>
          <p class="copy-note" id="copy-note" aria-live="polite"></p>
        </section>
        <footer class="footer">KEYVAULT / IC LOOKUP <span>—</span> ADMIN-MANAGED CREDENTIALS</footer>
      </main>
    </div>
  `;

  const form = document.querySelector<HTMLFormElement>('#lookup-form');
  const icInput = document.querySelector<HTMLInputElement>('#ic-input');
  const button = document.querySelector<HTMLButtonElement>('#lookup-button');
  const feedback = document.querySelector<HTMLDivElement>('#lookup-feedback');
  const resultCard = document.querySelector<HTMLElement>('#result-card');
  const userIdValue = document.querySelector<HTMLSpanElement>('#user-id-value');
  const passwordValue = document.querySelector<HTMLSpanElement>('#password-value');
  const revealButton = document.querySelector<HTMLButtonElement>('#reveal-button');
  const copyNote = document.querySelector<HTMLParagraphElement>('#copy-note');
  if (!form || !icInput || !button || !feedback || !resultCard || !userIdValue || !passwordValue || !revealButton || !copyNote) {
    throw new Error('A required lookup interface element is missing.');
  }

  let activeRecord: CredentialRecord | null = null;
  let passwordRevealed = false;
  const setFeedback = (message: string, tone: 'neutral' | 'error' | 'success' = 'neutral') => {
    feedback.textContent = message;
    feedback.className = `feedback ${tone === 'neutral' ? '' : tone}`;
    feedback.hidden = false;
  };
  const clearResult = () => {
    activeRecord = null;
    passwordRevealed = false;
    resultCard.hidden = true;
    copyNote.textContent = '';
  };
  const renderPassword = () => {
    if (!activeRecord) return;
    passwordValue.textContent = passwordRevealed ? activeRecord.password : '••••••••••••••';
    revealButton.textContent = passwordRevealed ? 'Mask' : 'Reveal';
    revealButton.setAttribute('aria-label', passwordRevealed ? 'Mask password' : 'Reveal password');
  };
  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      copyNote.textContent = `${label} copied to clipboard.`;
    } catch {
      copyNote.textContent = `Could not copy the ${label.toLowerCase()}. Select it manually instead.`;
    }
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const icNumber = icInput.value.trim();
    clearResult();
    if (!/^\d{12}$/.test(icNumber)) {
      setFeedback('Enter a valid 12-digit IC number before looking up a record.', 'error');
      icInput.focus();
      return;
    }
    button.disabled = true;
    button.textContent = 'Searching…';
    icInput.disabled = true;
    setFeedback('Looking for a matching record…');
    try {
      const response = await fetch(`/api/lookup?ic=${encodeURIComponent(icNumber)}`, { headers: { Accept: 'application/json' } });
      const body = await response.json() as { record?: CredentialRecord; error?: string };
      if (response.status === 404) {
        setFeedback('No record matches that IC number. Check it and try again.', 'error');
        return;
      }
      if (!response.ok || !body.record) {
        setFeedback('The lookup could not be completed right now. Please retry in a moment.', 'error');
        return;
      }
      activeRecord = body.record;
      passwordRevealed = false;
      userIdValue.textContent = body.record.userId;
      renderPassword();
      resultCard.hidden = false;
      setFeedback('Record found. The password is masked by default.', 'success');
    } catch {
      setFeedback('The lookup service is temporarily unavailable. Please try again later.', 'error');
    } finally {
      button.disabled = false;
      button.textContent = 'Find my details';
      icInput.disabled = false;
    }
  });
  icInput.addEventListener('input', () => { icInput.value = icInput.value.replace(/\D/g, '').slice(0, 12); });
  revealButton.addEventListener('click', () => {
    passwordRevealed = !passwordRevealed;
    renderPassword();
    copyNote.textContent = passwordRevealed ? 'Password revealed. Mask it again when you are done.' : 'Password masked.';
  });
  resultCard.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const field = target.dataset.copy;
    if (!field || !activeRecord) return;
    void copyText(activeRecord[field as keyof CredentialRecord], field === 'userId' ? 'ID number' : 'Password');
  });
}
