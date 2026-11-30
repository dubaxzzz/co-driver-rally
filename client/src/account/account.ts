/**
 * Accounts (Supabase): log in or sign up with an email and password, or play as a guest.
 * A logged-in player's progress is saved to their account and is not wiped by the weekly /
 * update reset. A guest plays exactly as before (saved on the device, reset every week).
 */
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { settings } from '../settings';
import { accountsEnabled, SUPABASE_ANON_KEY, SUPABASE_URL } from './config';
import { CloudSync, SYNC_KEYS, type Remote, type RemoteSave, type Snapshot } from './cloudSave';

/** Read by progressReset.ts before anything loads: a logged-in player's progress is not wiped. */
export const KEEP_KEY = 'cdr.keepProgress';
const GUEST_KEY = 'cdr.guest';

export interface AccountState {
  enabled: boolean;
  /** 'user' = logged in · 'guest' = playing without an account · 'none' = has not chosen yet */
  mode: 'user' | 'guest' | 'none';
  username: string | null;
  email: string | null;
  /** Time of the last save to the account (for Settings). */
  savedAt: number | null;
}

type Listener = (s: AccountState) => void;
export type AuthResult = { ok: true; needsConfirm?: boolean } | { ok: false; reason: string };

const USERNAME = /^[A-Za-z0-9_]{3,16}$/;
export const validUsername = (n: string) => USERNAME.test(n);

class Account {
  private sb: SupabaseClient | null = accountsEnabled ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } }) : null;
  private user: User | null = null;
  private username: string | null = null;
  private sync: CloudSync | null = null;
  private savedAt: number | null = null;
  private listeners = new Set<Listener>();
  /** Asks the player which progress to keep when both the device and the account have some (set by the UI). */
  askWhichSave: ((local: Snapshot, remote: RemoteSave) => Promise<'device' | 'account'>) | null = null;

  get state(): AccountState {
    const mode = this.user ? 'user' : localStorage.getItem(GUEST_KEY) === '1' ? 'guest' : 'none';
    return { enabled: accountsEnabled, mode, username: this.username, email: this.user?.email ?? null, savedAt: this.savedAt };
  }

  on(fn: Listener) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit() {
    for (const l of this.listeners) l(this.state);
  }

  /** At start-up: restore the login (if any) and bring the saves together. */
  async init() {
    if (!this.sb) return;
    // every change to your progress is saved to the account a moment later
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      orig.call(this, k, v);
      if (this === localStorage && (SYNC_KEYS as readonly string[]).includes(k)) account.sync?.markDirty();
    };
    window.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void this.flush());
    window.addEventListener('pagehide', () => void this.flush());
    try {
      const { data } = await this.sb.auth.getSession();
      if (data.session?.user) await this.signedIn(data.session.user);
      else localStorage.removeItem(KEEP_KEY);
    } catch {
      /* offline: the game still works, the account comes back later */
    }
    this.emit();
  }

  private remote(uid: string): Remote {
    const sb = this.sb!;
    return {
      get: async () => {
        const { data, error } = await sb.from('saves').select('data, updated_at').eq('user_id', uid).maybeSingle();
        if (error) throw error;
        return data ? { data: data.data as Snapshot, updatedAt: data.updated_at as string } : null;
      },
      put: async (data) => {
        const updated_at = new Date().toISOString();
        const { error } = await sb.from('saves').upsert({ user_id: uid, data, updated_at });
        if (error) throw error;
        this.savedAt = Date.now();
        this.emit();
        return updated_at;
      },
    };
  }

  private async signedIn(user: User) {
    this.user = user;
    localStorage.setItem(KEEP_KEY, '1'); // logged in: the weekly and update resets leave your progress alone
    localStorage.removeItem(GUEST_KEY);
    const { data } = await this.sb!.from('profiles').select('username').eq('id', user.id).maybeSingle();
    this.username = (data?.username as string | undefined) ?? (user.user_metadata?.username as string | undefined) ?? null;
    if (this.username) settings.update({ playerName: this.username });
    this.sync = new CloudSync(this.remote(user.id));
    try {
      const did = await this.sync.reconcile(this.askWhichSave ?? undefined);
      if (did === 'pull') location.reload(); // the game starts again with the account's progress
    } catch {
      /* offline: tried again at the next change */
    }
  }

  async flush() {
    await this.sync?.flush();
  }

  async signUp(email: string, password: string, username: string): Promise<AuthResult> {
    if (!this.sb) return { ok: false, reason: 'Accounts are not set up.' };
    if (!validUsername(username)) return { ok: false, reason: 'A username is 3–16 letters, numbers or _.' };
    if (password.length < 6) return { ok: false, reason: 'The password needs at least 6 characters.' };
    const taken = await this.sb.from('profiles').select('id').ilike('username', username).limit(1);
    if (taken.data?.length) return { ok: false, reason: 'That username is taken.' };
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { data: { username } } });
    if (error) return { ok: false, reason: error.message };
    if (!data.session) return { ok: true, needsConfirm: true }; // the project asks people to confirm their email first
    await this.signedIn(data.session.user);
    this.emit();
    return { ok: true };
  }

  async signIn(email: string, password: string): Promise<AuthResult> {
    if (!this.sb) return { ok: false, reason: 'Accounts are not set up.' };
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) return { ok: false, reason: error.message };
    await this.signedIn(data.user);
    this.emit();
    return { ok: true };
  }

  async signOut() {
    await this.flush();
    await this.sb?.auth.signOut();
    this.user = null;
    this.username = null;
    this.sync = null;
    localStorage.removeItem(KEEP_KEY); // back to guest rules: reset like everyone else
    localStorage.setItem(GUEST_KEY, '1');
    this.emit();
  }

  continueAsGuest() {
    localStorage.setItem(GUEST_KEY, '1');
    this.emit();
  }
}

export const account = new Account();
