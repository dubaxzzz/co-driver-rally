import { account, validUsername, type AccountState } from '../account/account';
import { describe, type RemoteSave, type Snapshot } from '../account/cloudSave';
import { money } from '../career';
import { h, toast } from './dom';

let open: HTMLElement | null = null;
const close = () => {
  open?.remove();
  open = null;
};

const dialog = (...content: Array<Node | null>) => {
  close();
  const el = h('div', { class: 'overlay', 'data-testid': 'account-dialog' }, h('div', { class: 'card', style: 'max-width:440px' }, ...content));
  document.body.append(el);
  open = el;
  return el;
};

const field = (label: string, type: string, attrs: Record<string, string> = {}) => {
  const input = h('input', { class: 'input', type, style: 'width:100%;margin:4px 0 12px', ...attrs }) as HTMLInputElement;
  return { input, el: h('label', { class: 'desc', style: 'display:block' }, label, input) };
};

/** Log in / sign up / play as guest. `view` is which one to show first. */
export function openAccountDialog(view: 'welcome' | 'login' | 'signup' = 'welcome') {
  if (!account.state.enabled) return;
  if (view === 'welcome') {
    dialog(
      h('h2', {}, 'Welcome, driver'),
      h('p', { class: 'desc' }, 'Log in and your progress is saved to your account – it follows you to any device and is not reset every week. Or play as a guest: it stays on this device and resets every week, like before.'),
      h('div', { class: 'actions', style: 'flex-direction:column;align-items:stretch;gap:8px' },
        h('button', { class: 'btn primary', 'data-testid': 'account-login', onclick: () => openAccountDialog('login') }, 'Log in'),
        h('button', { class: 'btn', 'data-testid': 'account-signup', onclick: () => openAccountDialog('signup') }, 'Create an account'),
        h('button', { class: 'btn', 'data-testid': 'account-guest', onclick: () => { account.continueAsGuest(); close(); } }, 'Play as guest'),
      ),
    );
    return;
  }

  const signup = view === 'signup';
  const username = field('Username (3–16 letters, numbers or _)', 'text', { maxlength: '16', autocomplete: 'username' });
  const email = field('Email', 'email', { autocomplete: 'email' });
  const password = field('Password (6+ characters)', 'password', { autocomplete: signup ? 'new-password' : 'current-password' });
  const msg = h('div', { class: 'desc', style: 'min-height:20px;color:#ff8a80' });
  const go = h('button', { class: 'btn primary', 'data-testid': 'account-submit' }, signup ? 'Create account' : 'Log in') as HTMLButtonElement;
  const submit = async () => {
    msg.textContent = '';
    if (signup && !validUsername(username.input.value.trim())) return void (msg.textContent = 'A username is 3–16 letters, numbers or _.');
    go.disabled = true;
    const r = signup ? await account.signUp(email.input.value.trim(), password.input.value, username.input.value.trim()) : await account.signIn(email.input.value.trim(), password.input.value);
    go.disabled = false;
    if (!r.ok) return void (msg.textContent = r.reason);
    if (r.needsConfirm) {
      msg.style.color = 'var(--ok, #7dff9b)';
      return void (msg.textContent = 'Check your email and click the link to confirm, then log in.');
    }
    close();
    toast('Logged in – your progress is saved to your account.', 'ok', 5000);
  };
  go.onclick = () => void submit();
  dialog(
    h('h2', {}, signup ? 'Create an account' : 'Log in'),
    signup ? username.el : null,
    email.el,
    password.el,
    msg,
    h('div', { class: 'actions' },
      go,
      h('button', { class: 'btn', onclick: () => openAccountDialog(signup ? 'login' : 'signup') }, signup ? 'I have an account' : 'Create an account'),
      h('button', { class: 'btn', onclick: () => openAccountDialog('welcome') }, 'Back'),
    ),
  );
  (signup ? username.input : email.input).focus();
  for (const f of [username, email, password]) f.input.addEventListener('keydown', (e) => e.key === 'Enter' && void submit());
}

/** Both this device and the account have progress: the player picks which to keep. */
account.askWhichSave = (local: Snapshot, remote: RemoteSave) =>
  new Promise((resolve) => {
    const info = (s: Snapshot) => {
      const d = describe(s);
      return d ? `${money(d.money)} · ${d.cars} car${d.cars === 1 ? '' : 's'}` : 'no progress';
    };
    const pick = (c: 'device' | 'account') => () => {
      close();
      resolve(c);
    };
    dialog(
      h('h2', {}, 'Which progress do you keep?'),
      h('p', { class: 'desc' }, 'This device and your account both have progress. The one you do not pick is replaced.'),
      h('div', { class: 'actions', style: 'flex-direction:column;align-items:stretch;gap:8px' },
        h('button', { class: 'btn primary', 'data-testid': 'keep-account', onclick: pick('account') }, `Keep my account's: ${info(remote.data)}`),
        h('button', { class: 'btn', 'data-testid': 'keep-device', onclick: pick('device') }, `Keep this device's: ${info(local)}`),
      ),
    );
  });

/** The little button at the top of the menu. */
export function accountChip(): HTMLElement | null {
  if (!account.state.enabled) return null;
  const b = h('button', { class: 'btn', 'data-testid': 'account-chip', style: 'padding:6px 12px' }) as HTMLButtonElement;
  const paint = (s: AccountState) => {
    b.textContent = s.mode === 'user' ? `👤 ${s.username ?? 'Account'}` : 'Log in';
  };
  paint(account.state);
  const off = account.on((s) => (b.isConnected ? paint(s) : off()));
  b.onclick = () => (account.state.mode === 'user' ? openAccountMenu() : openAccountDialog('welcome'));
  return b;
}

function openAccountMenu() {
  const s = account.state;
  dialog(
    h('h2', {}, s.username ?? 'Account'),
    h('p', { class: 'desc' }, `${s.email ?? ''}${s.email ? ' · ' : ''}Your progress is saved to your account and is not reset every week.`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn danger', 'data-testid': 'account-signout', onclick: async () => { await account.signOut(); close(); toast('Logged out – playing as a guest.', 'info'); } }, 'Log out'),
      h('button', { class: 'btn', onclick: close }, 'Close'),
    ),
  );
}

/** For Settings → Account. */
export function accountControls(): HTMLElement {
  const wrap = h('div', { class: 'chip-row' });
  const paint = (s: AccountState) => {
    if (!s.enabled) return wrap.replaceChildren(h('span', { class: 'desc' }, 'Accounts are not set up on this server.'));
    if (s.mode === 'user') {
      const when = s.savedAt ? `saved ${new Date(s.savedAt).toLocaleTimeString()}` : 'saved to your account';
      return wrap.replaceChildren(h('span', { class: 'desc' }, `${s.username ?? s.email} · ${when}`), h('button', { class: 'btn danger', onclick: () => void account.signOut().then(() => toast('Logged out – playing as a guest.', 'info')) }, 'Log out'));
    }
    wrap.replaceChildren(h('button', { class: 'btn primary', onclick: () => openAccountDialog('login') }, 'Log in'), h('button', { class: 'btn', onclick: () => openAccountDialog('signup') }, 'Create an account'));
  };
  paint(account.state);
  const off = account.on((s) => (wrap.isConnected ? paint(s) : off()));
  return wrap;
}
