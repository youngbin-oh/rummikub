import { hostSession, joinSession, soloSession } from './connection.mjs';

const $ = id => document.getElementById(id);
const palette = ['jade', 'rose', 'gold', 'blue'];
const colorNames = ['초록', '분홍', '노랑', '파랑'];
let session = null;
let connectionMessage = '';
let state = null;
let matchId = null;
let draft = null;
let selected = new Set();
let busy = false;
let refreshing = false;

const message = value => { $('message').textContent = value; };
function button(label, handler, className = 'secondary') {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  el.onclick = handler;
  return el;
}

function api(path, data) {
  const [action, query] = path.split('?');
  return session.request(action, data || { match: new URLSearchParams(query).get('match') });
}

function setSession(value) {
  session?.close();
  session = value;
  connectionMessage = '';
}

function setState(value) {
  if (state?.match?.id !== value.match?.id || state?.match?.game?.revision !== value.match?.game?.revision) {
    draft = null;
    selected.clear();
  }
  state = value;
  render();
}

async function action(task) {
  if (busy) return;
  busy = true;
  message('');
  try { await task(); } catch (error) { message(error.message); }
  finally { busy = false; }
}

async function refresh() {
  if (!session || refreshing || busy) return;
  refreshing = true;
  const activeSession = session;
  const activeMatch = matchId;
  const previous = state;
  try {
    const next = await api('state?match=' + encodeURIComponent(activeMatch || ''));
    if (!busy && session === activeSession && matchId === activeMatch && state === previous) {
      if (connectionMessage) {
        if ($('message').textContent === connectionMessage) message('');
        connectionMessage = '';
      }
      if (JSON.stringify(next) !== JSON.stringify(state)) setState(next);
    }
  } catch (error) {
    if (session === activeSession && !busy && connectionMessage !== error.message) {
      connectionMessage = error.message;
      message(error.message);
    }
  } finally { refreshing = false; }
}

async function enter(create, solo = false) {
  const name = $('name').value;
  const code = $('code').value.trim().toUpperCase();
  if (!solo) message(create ? '온라인 방을 여는 중…' : '온라인 방을 찾는 중…');
  const next = solo ? soloSession(name) : await (create ? hostSession(name) : joinSession(code, name));
  setSession(next);
  if (next.online) history.replaceState(null, '', '#r-' + next.code);
  message('');
  setState(await api('state'));
  if (solo) await makeMatch('tiles', true);
}

async function makeMatch(game, solo) {
  const next = await api('match', { game, solo });
  matchId = next.match.id;
  setState(next);
}

function startOrJoin(path, id) {
  return action(async () => {
    const next = await api('match/' + path, { match: id });
    matchId = next.match.id;
    setState(next);
  });
}

function openMatch(id) {
  return action(async () => {
    const next = await api('state?match=' + encodeURIComponent(id));
    matchId = id;
    setState(next);
  });
}

function renderRoom() {
  $('room-title').textContent = session.online ? '방 ' + state.code : '혼자 플레이';
  $('invite').hidden = !session.online;
  $('host-note').hidden = !session.online;
  $('people').textContent = state.people.map(p => p.name + (p.id === state.me ? ' (나)' : '')).join(' · ');
  const options = [];
  for (const game of state.games) {
    if (game.solo) options.push(button(game.title + ' · 컴퓨터와 대전', () => action(() => makeMatch(game.id, true))));
    if (game.multiplayer && session.online) options.push(button(game.title + ' · 함께 플레이', () => action(() => makeMatch(game.id, false)), ''));
  }
  $('games').replaceChildren(...options);
  const rows = state.matches.map(match => {
    const row = document.createElement('li');
    const names = match.players.map(id => state.people.find(p => p.id === id)?.name || '컴퓨터');
    const status = { waiting: '대기 중', playing: '진행 중', finished: '종료' }[match.status];
    const label = document.createElement('span');
    label.textContent = names.join(' · ') + ' / ' + status;
    row.append(label);
    if (match.players.includes(state.me)) row.append(button('경기 열기', () => openMatch(match.id)));
    else if (match.status === 'waiting' && match.players.length < 4) row.append(button('참가', () => startOrJoin('join', match.id)));
    return row;
  });
  $('matches').replaceChildren(...rows);
}

function place(index, game) {
  if (!selected.size) return;
  const board = (draft || game.board).map(group => group.filter(id => !selected.has(id)));
  if (index === undefined) board.push([...selected]);
  else board[index].push(...selected);
  draft = board.filter(group => group.length);
  selected.clear();
  renderMatch();
}

function tileButton(id, enabled) {
  const color = Math.floor(id / 20);
  const label = String(Math.floor((id % 20) / 2) + 1);
  const el = button(label, () => {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    renderMatch();
  }, 'tile ' + palette[color]);
  el.setAttribute('aria-label', colorNames[color] + ' ' + label);
  el.setAttribute('aria-pressed', selected.has(id));
  el.disabled = !enabled;
  return el;
}

function renderMatch() {
  const { match, me } = state;
  const game = match.game;
  $('play-area').hidden = !game;
  if (!game) {
    const waiting = state.matches.find(m => m.id === match.id);
    $('turn').textContent = waiting.players.length + '명 참가 · 최소 2명';
    if (waiting.owner === me) {
      const start = button('경기 시작', () => startOrJoin('start', match.id), '');
      start.disabled = waiting.players.length < 2;
      $('turn').append(' ', start);
    }
    return;
  }
  const name = id => game.players.find(p => p.id === id).name;
  const active = game.turn === me && !game.winners.length;
  $('turn').textContent = game.winners.length ? game.winners.map(name).join(', ') + ' 승리!' : active ? '내 차례' : name(game.turn) + ' 차례';
  $('scores').textContent = game.players.map(p => p.name + ' ' + p.count + '장').join(' · ') + ' · 남은 더미 ' + game.stock + '장';
  const board = draft || game.board;
  $('board').replaceChildren(...board.map((group, index) => {
    const row = document.createElement('div');
    row.className = 'group';
    row.append(...group.map(id => tileButton(id, active)));
    if (active) {
      const add = button('+', () => place(index, game), 'secondary add');
      add.disabled = !selected.size;
      add.setAttribute('aria-label', (index + 1) + '번째 조합에 놓기');
      row.append(add);
    }
    return row;
  }));
  const placed = new Set(board.flat());
  $('hand').replaceChildren(...game.hand.filter(id => !placed.has(id))
    .sort((a, b) => a - b).map(id => tileButton(id, active)));
  $('new-group').disabled = !active || !selected.size;
  $('new-group').onclick = () => place(undefined, game);
  $('play').disabled = !active || !draft;
  $('draw').disabled = !active;
  $('draw').textContent = game.stock ? '뽑고 넘기기' : '차례 넘기기';
  $('reset').disabled = !active || (!draft && !selected.size);
}

function render() {
  $('welcome').hidden = Boolean(session);
  $('room').hidden = !session || !state?.games || Boolean(state.match);
  $('match').hidden = !state?.match;
  if (!$('room').hidden) renderRoom();
  if (!$('match').hidden) renderMatch();
}

function submitMove(type) {
  return action(async () => {
    const next = await api('move', { match: matchId, revision: state.match.game.revision, type, board: draft });
    setState(next);
  });
}

$('join').onsubmit = event => { event.preventDefault(); action(() => enter(false)); };
$('solo').onclick = () => action(() => enter(true, true));
$('create').onclick = () => action(() => enter(true));
$('play').onclick = () => submitMove('play');
$('draw').onclick = () => submitMove('draw');
$('reset').onclick = () => { draft = null; selected.clear(); message(''); renderMatch(); };
$('back').onclick = () => action(async () => { matchId = null; setState(await api('state')); });
$('exit').onclick = () => {
  matchId = null;
  setSession(null);
  history.replaceState(null, '', location.pathname);
  message('');
  setState({});
};
$('invite').onclick = () => action(async () => {
  const url = new URL(location.href);
  url.hash = 'r-' + session.code;
  try { await navigator.clipboard.writeText(url.href); message('초대 링크를 복사했습니다.'); }
  catch { message(url.href); }
});

const invited = /^#r-([a-z0-9]{4})$/i.exec(location.hash)?.[1].toUpperCase();
if (invited) {
  $('code').value = invited;
}
render();
refresh();
setInterval(refresh, 1100);
