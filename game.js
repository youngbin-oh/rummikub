function randomInt(limit) {
  const sample = new Uint32Array(1);
  const bound = 2 ** 32 - (2 ** 32 % limit);
  do { crypto.getRandomValues(sample); } while (sample[0] >= bound);
  return sample[0] % limit;
}

export const colors = ['black', 'red', 'orange', 'blue'];
export const isJoker = id => id === 104 || id === 105;
export const numberOf = id => isJoker(id) ? 30 : Math.floor((id % 26) / 2) + 1;
export const colorOf = id => Math.floor(id / 26);

// Resolve the represented numbers once for both display order and opening score.
export function meld(ids) {
  if (!Array.isArray(ids) || ids.length < 3 || ids.length > 13 ||
      new Set(ids).size !== ids.length || !ids.every(id => Number.isInteger(id) && id >= 0 && id < 106)) return null;
  const natural = ids.filter(id => !isJoker(id));
  const wild = ids.filter(isJoker);
  const numbers = natural.map(numberOf);
  if (ids.length <= 4 && numbers.every(n => n === numbers[0]) &&
      new Set(natural.map(colorOf)).size === natural.length) {
    return { ids, values: ids.map(() => numbers[0]), kind: 'group', points: ids.length * numbers[0] };
  }
  if (!natural.every(id => colorOf(id) === colorOf(natural[0])) ||
      new Set(numbers).size !== numbers.length) return null;
  const low = Math.max(1, Math.max(...numbers) - ids.length + 1);
  const high = Math.min(Math.min(...numbers), 14 - ids.length);
  if (low > high) return null;
  // Respect an explicitly ordered run. Otherwise sort and fill gaps automatically.
  const proposed = numberOf(natural[0]) - ids.indexOf(natural[0]);
  const ordered = proposed >= low && proposed <= high &&
    ids.every((id, i) => isJoker(id) || numberOf(id) === proposed + i);
  const start = ordered ? proposed : high;
  const values = ids.map((_, i) => start + i);
  const arranged = ordered ? ids : values.map(n => natural.find(id => numberOf(id) === n) ?? wild.shift());
  return { ids: arranged, values, kind: 'run', points: values.reduce((a,b) => a+b, 0) };
}

const sameRow = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

function validateJokers(before, after) {
  const changedTiles = after.filter(row => !before.some(old => sameRow(old, row))).flat();
  const replacements = [];
  for (const old of before.filter(row => row.some(isJoker))) {
    const original = meld(old);
    for (const joker of old.filter(isJoker)) {
      const current = after.find(row => row.includes(joker));
      if (sameRow(old, current)) continue;
      const resolved = meld(current);
      const value = original.values[original.ids.indexOf(joker)];
      const colorsUsed = old.filter(id => !isJoker(id)).map(colorOf);
      const fits = id => !isJoker(id) && numberOf(id) === value &&
        (original.kind === 'run' ? colorOf(id) === colorsUsed[0] : !colorsUsed.includes(colorOf(id)));
      const stays = resolved.kind === original.kind && resolved.values[resolved.ids.indexOf(joker)] === value &&
        current.some(id => !isJoker(id) && old.includes(id));
      if (!stays) replacements.push({ old, choices: changedTiles.filter(id => !old.includes(id) && fits(id)) });
    }
  }
  // Each retrieved joker needs its own replacement. A group cannot use a color twice.
  const [first, second] = replacements;
  if (first && !first.choices.some(a => !second || second.choices.some(b =>
    a !== b && (first.old !== second.old || meld(first.old).kind !== 'group' || colorOf(a) !== colorOf(b))))) {
    throw new Error('옮기는 조커마다 그 자리를 대신할 숫자와 색의 타일을 보드에 사용하세요.');
  }
}

export function createGame(players) {
  const deck = Array.from({ length: 106 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return {
    players, deck, hands: Object.fromEntries(players.map(p => [p, deck.splice(0, 14)])),
    opened: {}, board: [], turn: randomInt(players.length), revision: 0, passes: 0, winners: []
  };
}

export function move(game, player, action) {
  if (game.winners.length || game.players[game.turn] !== player || game.revision !== action.revision) {
    throw new Error('현재 차례를 새로 확인해 주세요.');
  }
  const hand = game.hands[player];
  if (action.type === 'draw') {
    if (game.deck.length) {
      hand.push(game.deck.pop());
      game.passes = 0;
    } else {
      game.passes++;
      if (game.passes === game.players.length) {
        const penalty = p => game.hands[p].reduce((sum, id) => sum + numberOf(id), 0);
        const min = Math.min(...game.players.map(penalty));
        game.winners = game.players.filter(p => penalty(p) === min);
      }
    }
  } else {
    const board = action.board;
    if (!Array.isArray(board) || board.length > 35) throw new Error('조합을 확인해 주세요.');
    const prior = new Set(game.board.flat());
    const allowed = new Set([...prior, ...hand]);
    if (!board.every(group => Array.isArray(group) && group.every(id => allowed.has(id)) && meld(group))) {
      throw new Error('세 장 이상의 유효한 조합을 만들어 주세요.');
    }
    const used = board.flat();
    const unique = new Set(used);
    if (unique.size !== used.length || [...prior].some(id => !unique.has(id))) {
      throw new Error('기존 타일을 모두 보드에 남겨 주세요.');
    }
    const remaining = hand.filter(id => !unique.has(id));
    if (remaining.length === hand.length) throw new Error('내 타일을 한 장 이상 내야 합니다.');
    if (!game.opened[player]) {
      if (!game.board.every(old => board.some(row => sameRow(old, row)))) {
        throw new Error('첫 등록에는 받침대 타일만 사용할 수 있습니다.');
      }
      const points = board.filter(row => row.every(id => !prior.has(id)))
        .reduce((sum, row) => sum + meld(row).points, 0);
      if (points < 30) throw new Error('첫 등록은 내 조합의 합계가 30점 이상이어야 합니다.');
    } else validateJokers(game.board, board);
    game.opened[player] = true;
    game.hands[player] = remaining;
    game.board = board.map(row => meld(row).ids);
    game.passes = 0;
    if (!remaining.length) game.winners = [player];
  }
  game.revision++;
  game.turn = (game.turn + 1) % game.players.length;
}

function candidates(hand) {
  const byFace = new Map(hand.filter(id => !isJoker(id)).map(id => [Math.floor(id / 2), id]));
  const wild = hand.filter(isJoker);
  const possible = [];
  function consider(faces) {
    const jokers = [...wild];
    const ids = faces.map(face => byFace.get(face) ?? jokers.pop());
    if (ids.includes(undefined)) return;
    const result = meld(ids);
    if (result) possible.push(result);
  }
  for (let n = 0; n < 13; n++) {
    const four = colors.map((_, i) => i * 13 + n);
    consider(four);
    for (let omit = 0; omit < 4; omit++) consider(four.filter((_, i) => i !== omit));
  }
  for (let c = 0; c < 4; c++) {
    for (let start = 0; start <= 10; start++) {
      const faces = [];
      for (let end = start; end < 13; end++) {
        faces.push(13 * c + end);
        if (faces.length >= 3) consider(faces);
      }
    }
  }
  return possible.sort((a,b) => b.points - a.points);
}

export function computerMove(game) {
  const player = game.players[game.turn];
  const hand = game.hands[player];
  const play = board => ({ type: 'play', revision: game.revision, board });
  let available = hand;
  const groups = [];
  let points = 0;
  while (available.length >= 3) {
    const best = candidates(available)[0];
    if (!best) break;
    groups.push(best.ids);
    points += best.points;
    available = available.filter(id => !best.ids.includes(id));
  }
  if (groups.length && (game.opened[player] || points >= 30)) return play([...game.board, ...groups]);
  if (game.opened[player]) {
    for (const [i, old] of game.board.entries()) {
      // Extend natural sets without changing the role of an existing joker.
      if (old.some(isJoker)) continue;
      for (const id of hand) {
        const next = meld([...old, id]);
        if (next) return play(game.board.map((row, j) => i === j ? next.ids : row));
      }
    }
  }
  return { type: 'draw', revision: game.revision };
}
