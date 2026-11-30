function randomInt(limit) {
  const sample = new Uint32Array(1);
  const bound = 2 ** 32 - (2 ** 32 % limit);
  do { crypto.getRandomValues(sample); } while (sample[0] >= bound);
  return sample[0] % limit;
}

export const colors = ['jade', 'rose', 'gold', 'blue'];
export const tile = id => ({ id, color: colors[Math.floor(id / 20)], number: Math.floor((id % 20) / 2) + 1 });

export function validGroup(ids) {
  if (!Array.isArray(ids) || ids.length < 3 || ids.length > 10) return false;
  const tiles = ids.map(tile);
  if (tiles.every(t => t.number === tiles[0].number)) {
    return new Set(tiles.map(t => t.color)).size === tiles.length;
  }
  const numbers = tiles.map(t => t.number).sort((a, b) => a - b);
  return tiles.every(t => t.color === tiles[0].color) &&
    numbers.every((number, i) => number === numbers[0] + i);
}

export function createGame(players) {
  const deck = Array.from({ length: 80 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return {
    players, deck, hands: Object.fromEntries(players.map(p => [p, deck.splice(0, 10)])),
    board: [], turn: 0, revision: 0, passes: 0, winners: []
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
        const min = Math.min(...game.players.map(p => game.hands[p].length));
        game.winners = game.players.filter(p => game.hands[p].length === min);
      }
    }
  } else {
    const board = action.board;
    if (!Array.isArray(board) || board.length > 26) throw new Error('조합을 확인해 주세요.');
    const prior = new Set(game.board.flat());
    const allowed = new Set([...prior, ...hand]);
    if (!board.every(group => Array.isArray(group) && group.every(id => allowed.has(id)) && validGroup(group))) {
      throw new Error('세 장 이상의 유효한 조합을 만들어 주세요.');
    }
    const used = board.flat();
    const unique = new Set(used);
    if (unique.size !== used.length || [...prior].some(id => !unique.has(id))) {
      throw new Error('기존 타일을 모두 보드에 남겨 주세요.');
    }
    const remaining = hand.filter(id => !unique.has(id));
    if (remaining.length === hand.length) throw new Error('내 타일을 한 장 이상 내야 합니다.');
    game.hands[player] = remaining;
    game.board = board;
    game.passes = 0;
    if (!remaining.length) game.winners = [player];
  }
  game.revision++;
  game.turn = (game.turn + 1) % game.players.length;
}

export function computerMove(game) {
  const hand = game.hands.cpu;
  for (let i = 0; i < game.board.length; i++) {
    for (const id of hand) {
      const group = [...game.board[i], id];
      if (validGroup(group)) {
        return { type: 'play', revision: game.revision, board: game.board.map((row, n) => i === n ? group : row) };
      }
    }
  }
  for (let i = 0; i < hand.length; i++) {
    for (let j = i + 1; j < hand.length; j++) {
      for (let k = j + 1; k < hand.length; k++) {
        const group = [hand[i], hand[j], hand[k]];
        if (validGroup(group)) return { type: 'play', revision: game.revision, board: [...game.board, group] };
      }
    }
  }
  return { type: 'draw', revision: game.revision };
}
