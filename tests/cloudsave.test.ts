/** Cloud save decisions: when a logged-in player's progress is uploaded, downloaded, or asked about. */
import { CloudSync, decide, applySnapshot, snapshot, type Remote, type RemoteSave, type Snapshot } from '../client/src/account/cloudSave';

let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};

const memory = (init: Record<string, string> = {}): Storage => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 } as Storage;
};
const career = (money: number) => JSON.stringify({ money, owned: { a: {}, b: {} } });
const fakeRemote = (start: RemoteSave | null) => {
  let saved = start;
  let n = 0;
  const r: Remote & { saved: () => RemoteSave | null } = {
    get: async () => saved,
    put: async (data: Snapshot) => {
      saved = { data, updatedAt: `t${++n}` };
      return saved.updatedAt;
    },
    saved: () => saved,
  };
  return r;
};

// ---- the decision table
const L = { 'cdr.career': career(100) };
const R = (money: number, at = 't1'): RemoteSave => ({ data: { 'cdr.career': career(money) }, updatedAt: at });
check(decide({}, null, { syncedAt: null, dirty: false }) === 'none', 'nothing anywhere: nothing to do');
check(decide(L, null, { syncedAt: null, dirty: false }) === 'push', 'first login with progress and no account save: upload it');
check(decide({}, R(5), { syncedAt: null, dirty: false }) === 'pull', 'new device, empty: download the account save');
check(decide(L, R(100), { syncedAt: null, dirty: false }) === 'none', 'identical saves: nothing to do');
check(decide(L, R(5), { syncedAt: null, dirty: false }) === 'ask', 'a device with progress and a different account save: ask which to keep');
check(decide(L, R(5, 't1'), { syncedAt: 't1', dirty: true }) === 'push', 'only this device changed since the last sync: upload');
check(decide(L, R(5, 't1'), { syncedAt: 't1', dirty: false }) === 'none', 'nobody changed anything: nothing to do');
check(decide(L, R(5, 't2'), { syncedAt: 't1', dirty: false }) === 'pull', 'another device saved and this one is unchanged: download');
check(decide(L, R(5, 't2'), { syncedAt: 't1', dirty: true }) === 'ask', 'both changed since the last sync: ask');

async function main() {
  // ---- reconcile: a new device gets the account save
  const s1 = memory();
  const c1 = new CloudSync(fakeRemote(R(777)), s1, 10);
  check((await c1.reconcile()) === 'pull' && s1.getItem('cdr.career') === career(777), 'a new device downloads the account progress');

  // ---- first login with a guest save: uploaded
  const s2 = memory(L);
  const r2 = fakeRemote(null);
  check((await new CloudSync(r2, s2, 10).reconcile()) === 'push' && r2.saved()?.data['cdr.career'] === career(100), 'a guest save is uploaded on first login');

  // ---- both differ: the player chooses
  const s3 = memory(L);
  const r3 = fakeRemote(R(5));
  const d3 = await new CloudSync(r3, s3, 10).reconcile(async () => 'account');
  check(d3 === 'pull' && s3.getItem('cdr.career') === career(5), 'choosing the account save replaces this device');
  const s4 = memory(L);
  const r4 = fakeRemote(R(5));
  const d4 = await new CloudSync(r4, s4, 10).reconcile(async () => 'device');
  check(d4 === 'push' && r4.saved()?.data['cdr.career'] === career(100), 'choosing this device overwrites the account save');

  // ---- autosave: a change is uploaded a moment later, in one go
  const s5 = memory(L);
  const r5 = fakeRemote(null);
  const c5 = new CloudSync(r5, s5, 20);
  await c5.reconcile();
  s5.setItem('cdr.career', career(250));
  c5.markDirty();
  c5.markDirty();
  await new Promise((r) => setTimeout(r, 80));
  check(r5.saved()?.data['cdr.career'] === career(250) && !c5.dirty, 'a change is saved to the account shortly after');

  // ---- a failed upload is kept for next time
  const s6 = memory(L);
  const bad: Remote = { get: async () => null, put: async () => { throw new Error('offline'); } };
  const c6 = new CloudSync(bad, s6, 10);
  c6.markDirty();
  check(!(await c6.flush()) && c6.dirty, 'when offline the change stays waiting to be saved');

  // ---- helpers
  const s7 = memory({ 'cdr.career': '1', 'cdr.perks': '2' });
  applySnapshot(s7, { 'cdr.career': '9' });
  check(s7.getItem('cdr.career') === '9' && s7.getItem('cdr.perks') === null, 'applying a save also clears what the save does not have');
  check(Object.keys(snapshot(memory({ 'cdr.career': '1', 'cdr.build': 'x', 'cdr.settings': 'y' }))).join() === 'cdr.career', 'only progress is saved – not settings or markers');

  console.log(failures ? `\n${failures} check(s) failed` : '\nCloud save OK');
  process.exit(failures ? 1 : 0);
}
void main();
