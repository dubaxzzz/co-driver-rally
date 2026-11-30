import './ui/styles.css';
import { progressWasReset } from './progressReset';
import { net } from './multiplayer/NetClient';
import { h, loadingOverlay, toast } from './ui/dom';
import { joinScreen, lobbyScreen, menuScreen, playScreen, settingsScreen, type Screen } from './ui/screens';
import './audio/AudioEngine';
import { championshipScreen, dailyScreen, limitedScreen } from './ui/events';
import { eventCtx } from './events/context';
import { account } from './account/account';
import { openAccountDialog } from './ui/account';

/**
 * Hash router: #/ menu · #/create lobby · #/join/CODE · #/garage ·
 * #/settings · #/drive (driver game) · #/navigator (co-driver tablet).
 */
const app = document.getElementById('app')!;
let current: Screen | null = null;
let routeToken = 0;
/** Which lobby to go back to after a stage ('create' or 'solo'). */
let lastLobby: 'lobby' | 'solo' | 'timeattack' = 'lobby';

function go(route: string) {
  const target = `#/${route === 'menu' ? '' : route}`;
  if (location.hash === target) void render();
  else location.hash = target;
}

async function render() {
  const token = ++routeToken;
  current?.dispose?.();
  current = null;
  app.innerHTML = '';
  const [route, param] = location.hash.replace(/^#\/?/, '').split('/');
  const nav = { go };

  switch (route) {
    case 'play':
      current = playScreen(nav);
      break;
    case 'championship':
    case 'service':
      current = championshipScreen(nav);
      break;
    case 'daily':
      current = dailyScreen(nav);
      break;
    case 'limited':
      current = limitedScreen(nav);
      break;
    case 'elimination':
      if (net.room && !net.room.race.elim) await net.leave(); // an elimination gets a lobby of its own
      if (token !== routeToken) return;
      eventCtx.clear();
      lastLobby = 'lobby';
      current = lobbyScreen(nav, 'elimination');
      break;
    case 'create':
    case 'lobby':
      if (route === 'lobby' && !net.room) return go('play');
      if (route === 'create' && net.room?.race.soloEvent) await net.leave(); // leave a solo/championship room first
      if (token !== routeToken) return;
      eventCtx.clear();
      lastLobby = 'lobby';
      current = lobbyScreen(nav, 'crew');
      break;
    case 'timeattack':
      if (net.room && !net.room.race.soloEvent) void net.leave();
      eventCtx.set({ kind: 'timeattack' });
      lastLobby = 'timeattack';
      current = lobbyScreen(nav, 'timeattack');
      break;
    case 'solo':
      if (net.room && !net.room.race.soloEvent) void net.leave();
      eventCtx.clear();
      lastLobby = 'solo';
      current = lobbyScreen(nav, 'solo');
      break;
    case 'join':
      current = joinScreen(nav, param ?? '');
      break;
    case 'garage': {
      const { garageScreen } = await import('./ui/garage');
      if (token !== routeToken) return;
      const g = garageScreen(() => go('menu'));
      current = { el: g.el, dispose: g.dispose };
      break;
    }
    case 'settings':
      current = settingsScreen(nav);
      break;
    case 'drive': {
      if (net.me()?.role !== 'driver') return go(net.room ? 'lobby' : 'menu');
      const root = h('div', { class: 'game-root' });
      app.append(root);
      // Load Three.js/Rapier only for the driver (keeps the navigator page light)
      const { Game } = await import('./game/Game');
      if (token !== routeToken) return;
      const game = new Game(root, (to) => go(to === 'lobby' ? lastLobby : to === 'service' ? 'championship' : to));
      current = { el: root, dispose: () => game.dispose() };
      void game.init();
      return;
    }
    case 'navigator': {
      if (net.me()?.role !== 'navigator' && net.me()?.role !== 'spectator') return go(net.room ? 'lobby' : 'join');
      if (net.room?.race.phase === 'lobby') return go('lobby');
      const { NavigatorApp } = await import('./navigator/NavigatorApp');
      if (token !== routeToken) return;
      const navApp = new NavigatorApp(() => go('menu'), () => void render());
      current = { el: navApp.root, dispose: () => navApp.dispose() };
      break;
    }
    default:
      current = menuScreen(nav);
  }
  app.append(current.el);
}

window.addEventListener('hashchange', () => void render());

/** On page load, try to reclaim an existing seat (e.g. after a refresh). */
async function boot() {
  if (!net.session) return render();
  app.append(loadingOverlay('Reconnecting to your rally'));
  const result = await new Promise<'ok' | 'fail'>((resolve) => {
    const offA = net.on('resumed', () => { offA(); offB(); resolve('ok'); });
    const offB = net.on('resumeFailed', () => { offA(); offB(); resolve('fail'); });
    setTimeout(() => { offA(); offB(); resolve(net.session ? 'ok' : 'fail'); }, 8000);
  });
  if (result === 'fail' || !net.session) {
    toast('Your previous rally session has ended.', 'info');
    return go('menu');
  }
  const role = net.me()?.role;
  const phase = net.room?.race.phase;
  if (role === 'navigator' || role === 'spectator') {
    go(phase === 'lobby' ? 'lobby' : 'navigator');
  } else {
    const racing = phase === 'countdown' || phase === 'racing' || phase === 'finished';
    const kind = eventCtx.get().kind;
    if (racing) go('drive');
    else if (kind === 'championship') { await net.leave().catch(() => undefined); go('championship'); }
    else if (kind === 'daily') { await net.leave().catch(() => undefined); go('daily'); }
    else if (kind === 'limited') { await net.leave().catch(() => undefined); go('limited'); }
    else go(lastLobby);
  }
}

void boot();

// accounts: restore the login, and the first time ask: log in, sign up or play as a guest
void account.init().then(() => {
  if (account.state.enabled && account.state.mode === 'none') openAccountDialog('welcome');
});

if (progressWasReset) {
  const msg = progressWasReset === 'week'
    ? 'A new week has started – everyone starts fresh! Money, cars, liveries and the championship have been reset.'
    : 'The game has been updated – everyone starts fresh! Your money, cars, liveries and championship have been reset.';
  setTimeout(() => toast(msg, 'ok', 8000), 800);
}
