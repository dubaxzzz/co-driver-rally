/**
 * Cloud save: a logged-in player's progress follows them to any device.
 * This file is only the logic (what to save, when to upload, when to download, when to ask) –
 * talking to Supabase is in account.ts, so it can be tested without a network.
 */

/** Everything that makes up your progress (the build/week markers and settings stay on the device). */
export const SYNC_KEYS = [
  'cdr.career',
  'cdr.championship',
  'cdr.garage',
  'cdr.limitedDone',
  'cdr.perks',
  'cdr.codesUsed',
  'cdr.codesEpoch',
  'cdr.myTimes',
] as const;

export type Snapshot = Record<string, string>;
export interface RemoteSave {
  data: Snapshot;
  updatedAt: string;
}
export interface Remote {
  get(): Promise<RemoteSave | null>;
  /** Saves and returns the time the server stored it. */
  put(data: Snapshot): Promise<string>;
}
export type Decision = 'push' | 'pull' | 'ask' | 'none';

const SYNCED_AT = 'cdr.cloudSyncedAt';
const DIRTY = 'cdr.cloudDirty';

export const snapshot = (s: Storage): Snapshot => {
  const out: Snapshot = {};
  for (const k of SYNC_KEYS) {
    const v = s.getItem(k);
    if (v !== null) out[k] = v;
  }
  return out;
};

/** Makes the device's progress equal to `data`. */
export const applySnapshot = (s: Storage, data: Snapshot) => {
  for (const k of SYNC_KEYS) {
    if (k in data) s.setItem(k, data[k]);
    else s.removeItem(k);
  }
};

export const hasProgress = (snap: Snapshot) => 'cdr.career' in snap;
const same = (a: Snapshot, b: Snapshot) => SYNC_KEYS.every((k) => a[k] === b[k]);

/** What to do at login, given this device's progress, the account's saved progress and what was last synced. */
export function decide(local: Snapshot, remote: RemoteSave | null, meta: { syncedAt: string | null; dirty: boolean }): Decision {
  if (!remote) return hasProgress(local) ? 'push' : 'none';
  if (!hasProgress(local)) return 'pull';
  if (same(local, remote.data)) return 'none';
  if (meta.syncedAt && remote.updatedAt === meta.syncedAt) return meta.dirty ? 'push' : 'none'; // nobody else saved since
  if (meta.syncedAt && !meta.dirty) return 'pull'; // another device saved; this one has no new changes
  return 'ask'; // both changed (or this device has never synced): the player chooses
}

/** A short description of a save for the "which one do you keep?" question. */
export function describe(snap: Snapshot): { money: number; cars: number } | null {
  try {
    const c = JSON.parse(snap['cdr.career'] ?? 'null');
    if (!c) return null;
    return { money: Number(c.money) || 0, cars: Object.keys(c.owned ?? {}).length };
  } catch {
    return null;
  }
}

export class CloudSync {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;

  constructor(private remote: Remote, private storage: Storage = localStorage, private delayMs = 5000) {}

  get syncedAt() {
    return this.storage.getItem(SYNCED_AT);
  }
  get dirty() {
    return this.storage.getItem(DIRTY) === '1';
  }

  /** Called whenever something that is saved changes. */
  markDirty() {
    this.storage.setItem(DIRTY, '1');
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.delayMs);
  }

  /** Uploads now (if there is something new). */
  async flush(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.busy || !this.dirty) return false;
    this.busy = true;
    try {
      const at = await this.remote.put(snapshot(this.storage));
      this.storage.setItem(SYNCED_AT, at);
      this.storage.removeItem(DIRTY);
      return true;
    } catch {
      return false; // stays dirty, tried again at the next change
    } finally {
      this.busy = false;
    }
  }

  /** At login: look at both saves. Returns the decision, and what it did ('pull' means: reload the game to use the new progress). */
  async reconcile(ask?: (local: Snapshot, remote: RemoteSave) => Promise<'device' | 'account'>): Promise<Decision> {
    const remote = await this.remote.get();
    const local = snapshot(this.storage);
    let d = decide(local, remote, { syncedAt: this.syncedAt, dirty: this.dirty });
    if (d === 'ask') {
      const choice = ask ? await ask(local, remote!) : 'account';
      d = choice === 'device' ? 'push' : 'pull';
      if (d === 'push') this.storage.setItem(DIRTY, '1');
    }
    if (d === 'pull' && remote) {
      applySnapshot(this.storage, remote.data);
      this.storage.setItem(SYNCED_AT, remote.updatedAt);
      this.storage.removeItem(DIRTY);
    } else if (d === 'push') {
      this.storage.setItem(DIRTY, '1');
      await this.flush();
    }
    return d;
  }
}
