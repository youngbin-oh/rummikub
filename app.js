import { hostSession, joinSession, soloSession } from './connection.js';
import { setupSound, sound } from './audio.js';

const $ = id => document.getElementById(id);
import { colors, colorOf, isJoker, numberOf, meld } from './game.js';
const colorNames = ['검정', '빨강', '주황', '파랑'];
let session = null;
let connectionMessage = '';
let state = null;
let matchId = null;
let draft = null;
let selected = new Set();
let busy = false;
let refreshing = false;
let numberSort = false;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const message = value => { $('message').textContent = value; };
function button(label, handler, className = 'secondary') {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  el.onclick = handler;
  return el;
}

let hostClockOffset = 0;

async function api(path, data) {
  const [action, query] = path.split('?');
  const sent = Date.now();
  const next = await session.request(action, data || { match: new URLSearchParams(query).get('match') });
  const game = next.match?.game;
  if (game?.clock != null) {
    hostClockOffset = game.clock - (sent + Date.now()) / 2;
    delete game.clock;
  }
  return next;
}

function setSession(value) {
  session?.close();
  session = value;
  connectionMessage = '';
}

function celebrate() {
  const field = $('celebration');
  field.replaceChildren(...Array.from({ length: 32 }, (_, i) => {
    const petal = document.createElement('span');
    petal.className = 'petal';
    petal.style.setProperty('--x', Math.random() * 100 + '%');
    petal.style.setProperty('--petal', ['#ed8fa9', '#f7c767', '#88c198', '#9ab4e4'][i % 4]);
    petal.style.setProperty('--delay', Math.random() * .7 + 's');
    petal.style.setProperty('--drift', (Math.random() * 160 - 80) + 'px');
    return petal;
  }));
  setTimeout(() => field.replaceChildren(), 3400);
}

function setState(value) {
  const last = state?.match?.game;
  const game = value.match?.game;
  const progressed = game && last && state.match.id === value.match.id && last.revision !== game.revision;
  if (state?.match?.id !== value.match?.id || state?.match?.game?.revision !== value.match?.game?.revision) {
    draft = null;
    selected.clear();
  }
  state = value;
  render();
  if (progressed && game.winners.length) {
    if (game.winners.includes(value.me)) { sound('win'); celebrate(); }
    else sound('confirm');
  } else if (progressed && game.turn === value.me) sound('turn');
}

async function action(task) {
  if (busy) return;
  busy = true;
  message('');
  try { await task(); } catch (error) { sound('error'); message(error.message); }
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
  $('seats-room').value = $('seats-home').value;
  $('time-room').value = $('time-home').value;
  if (solo) await makeMatch('tiles', true);
}

async function makeMatch(game, solo) {
  const next = await api('match', { game, solo, seats: Number($('seats-room').value), seconds: Number($('time-room').value) });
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
    const names = match.players.map(id => state.people.find(p => p.id === id)?.name || '컴퓨터 ' + id.slice(3));
    const status = { waiting: '대기 중', playing: '진행 중', finished: '종료' }[match.status];
    const label = document.createElement('span');
    label.textContent = names.join(' · ') + ' · ' + match.players.length + '/' + match.seats + '명 · ' + (match.seconds ? match.seconds + '초' : '시간 제한 없음') + ' · ' + status;
    row.append(label);
    if (match.players.includes(state.me)) row.append(button('경기 열기', () => openMatch(match.id)));
    else if (match.status === 'waiting' && match.players.length < match.seats) row.append(button('참가', () => startOrJoin('join', match.id)));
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
  sound('place');
  renderMatch();
}

function tileButton(id, enabled, value) {
  const color = colorOf(id);
  const joker = isJoker(id);
  const label = joker ? '🙂' : String(numberOf(id));
  const caption = joker ? (value == null ? '조커' : value + ' 대신') : colorNames[color];
  const el = button(label, event => {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    sound('pick');
    renderMatch();
    if (event.detail === 0) document.querySelector(`[data-tile="${id}"]`)?.focus({ preventScroll: true });
  }, 'tile ' + (colors[color] ?? 'joker'));
  const face = document.createElement('span');
  face.className = 'tile-face';
  const detail = document.createElement('small');
  detail.className = 'tile-caption';
  detail.textContent = caption;
  face.append(label, detail);
  el.replaceChildren(face);
  el.dataset.tile = id;
  el.draggable = enabled;
  el.ondragstart = event => {
    if (!enabled) return;
    event.dataTransfer.setData('application/x-tile', String(id));
    event.dataTransfer.effectAllowed = 'move';
    sound('pick');
  };
  el.setAttribute('aria-label', joker ? (value == null ? '조커' : '조커, ' + caption) : caption + ' ' + label);
  el.setAttribute('aria-pressed', selected.has(id));
  el.disabled = !enabled;
  return el;
}

function dropZone(element, index, game, active) {
  element.ondragover = active ? event => {
    if (event.dataTransfer.types.includes('application/x-tile')) event.preventDefault();
  } : null;
  element.ondrop = active ? event => {
    const data = event.dataTransfer.getData('application/x-tile');
    if (!/^\d+$/.test(data)) return;
    event.preventDefault();
    event.stopPropagation();
    const id = Number(data);
    if (!game.hand.includes(id) && !(draft || game.board).some(row => row.includes(id))) return;
    if (!selected.has(id)) selected = new Set([id]);
    place(index, game);
  } : null;
}

function updateCountdown() {
  const deadline = state?.match?.game?.deadline;
  const timer = $('countdown');
  timer.hidden = !deadline;
  if (!deadline) return;
  const seconds = Math.max(0, Math.ceil((deadline - Date.now() - hostClockOffset) / 1000));
  const text = '남은 시간 ' + seconds + '초';
  if (timer.textContent !== text) timer.textContent = text;
  timer.classList.toggle('urgent', seconds <= 10);
}

function animateTiles(previous, stock, dealing) {
  if (reducedMotion.matches) return;
  const arrivals = [...$('play-area').querySelectorAll('[data-tile]')].map((tile, index) => {
    const face = tile.firstElementChild;
    const before = previous.get(tile.dataset.tile);
    return { face, before, current: face.getBoundingClientRect(), delay: dealing ? Math.min(index * 24, 320) : 0 };
  });
  for (const { face, before, current, delay } of arrivals) {
    const origin = before ?? stock;
    const x = origin.left + (origin.width - current.width) / 2 - current.left;
    const y = origin.top + (origin.height - current.height) / 2 - current.top;
    if (before && Math.abs(x) + Math.abs(y) < 0.5) continue;
    const travels = Math.abs(x) + Math.abs(y) > 35;
    face.animate([
      { translate: x + 'px ' + y + 'px', scale: before ? 1 : 0.65, opacity: before ? 1 : 0 },
      { translate: '0 0', scale: travels ? 1.09 : 1, opacity: 1, offset: 0.8 },
      { translate: '0 0', scale: 1, opacity: 1 }
    ], { duration: travels ? 390 : 175, delay, easing: 'cubic-bezier(.22,.75,.28,1)', fill: 'backwards' });
  }
}

function renderMatch() {
  updateCountdown();
  const { match, me } = state;
  const game = match.game;
  $('play-area').hidden = !game;
  if (!game) {
    $('table-title').textContent = '경기 대기실';
    $('turn').dataset.phase = 'waiting';
    const waiting = state.matches.find(m => m.id === match.id);
    $('turn').textContent = waiting.players.length + ' / ' + waiting.seats + '명 참가 · ' + (waiting.seconds ? '턴당 ' + waiting.seconds + '초' : '시간 제한 없음');
    if (waiting.owner === me) {
      const start = button('경기 시작', () => startOrJoin('start', match.id), '');
      start.disabled = waiting.players.length !== waiting.seats;
      $('turn').append(' ', start);
    }
    return;
  }
  const area = $('play-area');
  const dealing = area.dataset.match !== match.id;
  const previous = new Map();
  if (!dealing && !reducedMotion.matches) {
    for (const tile of area.querySelectorAll('[data-tile]')) {
      previous.set(tile.dataset.tile, tile.firstElementChild.getBoundingClientRect());
    }
  }
  area.dataset.match = match.id;
  const previousTurn = $('scores').dataset.turn;
  $('scores').dataset.turn = game.winners.length ? '' : game.turn;
  const name = id => game.players.find(p => p.id === id).name;
  const note = $('timeout-note');
  note.hidden = !game.timeout;
  const noteText = game.timeout ? name(game.timeout.player) + ' 시간 종료 · ' +
    (game.timeout.drew ? '한 장을 뽑았습니다.' : '차례를 넘겼습니다.') : '';
  if (note.textContent !== noteText) note.textContent = noteText;
  const active = game.turn === me && !game.winners.length;
  const phase = game.winners.length ? 'finished' : active ? 'mine' : 'other';
  const turnText = game.winners.length ? game.winners.map(name).join(', ') + ' 승리!' : active ? '내 차례' : name(game.turn) + ' 차례';
  if ($('turn').textContent !== turnText) $('turn').textContent = turnText;
  $('turn').dataset.phase = phase;
  $('table-title').textContent = game.players.length + '인 테이블';
  $('scores').replaceChildren(...game.players.map(p => {
    const chip = document.createElement('li');
    if (!game.winners.length && p.id === game.turn) {
      chip.classList.add('current');
      if (dealing || previousTurn !== game.turn) chip.classList.add('turn-arrival');
    }
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = '•ᴗ•';
    const playerName = document.createElement('strong');
    playerName.textContent = p.name;
    const count = document.createElement('small');
    count.textContent = (p.id === me ? '나 · ' : '') + p.count + '장' +
      (p.penalty == null ? '' : ' · 잔여 ' + p.penalty + '점');
    chip.append(avatar, playerName, count);
    return chip;
  }));
  $('stock').textContent = '남은 더미 ' + game.stock + '장';
  $('opening').textContent = game.opened ? '첫 등록 완료 · 보드를 재배치할 수 있어요.' : '첫 등록 · 내 타일로 30점 이상을 만드세요.';
  const board = draft || game.board;
  $('board').replaceChildren(...board.map((group, index) => {
    const row = document.createElement('div');
    row.className = 'group';
    const editable = active && (game.opened || group.every(id => game.hand.includes(id)));
    dropZone(row, index, game, editable);
    const resolved = meld(group);
    const display = resolved?.ids ?? group;
    row.append(...display.map((id, n) => tileButton(id, editable, resolved?.values[n])));
    if (editable) {
      const add = button('+', () => place(index, game), 'secondary add');
      add.disabled = !selected.size;
      add.setAttribute('aria-label', (index + 1) + '번째 조합에 놓기');
      row.append(add);
    }
    return row;
  }));
  dropZone($('board').closest('.table'), undefined, game, active);
  if (!board.length) {
    const empty = document.createElement('p');
    empty.className = 'board-empty';
    empty.textContent = '받침대에서 타일을 고른 뒤 ‘새 조합에 놓기’를 누르세요.';
    $('board').append(empty);
  }
  const placed = new Set(board.flat());
  const onRack = game.hand.filter(id => !placed.has(id));
  $('hand-count').textContent = onRack.length + '장';
  $('hand').replaceChildren(...onRack
    .sort((a, b) => numberSort ? numberOf(a) - numberOf(b) || a - b : a - b)
    .map(id => tileButton(id, active)));
  $('sort').textContent = numberSort ? '색상순 정렬' : '숫자순 정렬';
  $('new-group').disabled = !active || !selected.size;
  $('new-group').onclick = () => place(undefined, game);
  $('play').disabled = !active || !draft;
  $('draw').disabled = !active;
  $('draw').textContent = game.stock ? '뽑고 넘기기' : '차례 넘기기';
  $('reset').disabled = !active || (!draft && !selected.size);
  animateTiles(previous, $('stock').getBoundingClientRect(), dealing);
}

function render() {
  $('welcome').hidden = Boolean(session);
  $('room').hidden = !session || !state?.games || Boolean(state.match);
  $('match').hidden = !state?.match;
  if (!$('room').hidden) renderRoom();
  if (!$('match').hidden) renderMatch();
  else delete $('play-area').dataset.match;
}

function submitMove(type) {
  return action(async () => {
    const next = await api('move', { match: matchId, revision: state.match.game.revision, type, board: draft });
    setState(next);
    if (!next.match.game.winners.length) sound(type === 'draw' ? 'draw' : 'confirm');
  });
}

$('join').onsubmit = event => { event.preventDefault(); action(() => enter(false)); };
$('solo').onclick = () => action(() => enter(true, true));
$('create').onclick = () => action(() => enter(true));
$('play').onclick = () => submitMove('play');
$('draw').onclick = () => submitMove('draw');
$('sort').onclick = () => { numberSort = !numberSort; sound('pick'); renderMatch(); };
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
setupSound();
render();
refresh();
setInterval(refresh, 1100);
setInterval(updateCountdown, 250);
