import { createGame, move, computerMove, numberOf } from './game.js';

export const createRoom = code => ({ code, people: new Map(), matches: new Map() });

const games = [{ id: 'tiles', title: '타일 정원', solo: true, multiplayer: true }];

function view(room, person, match) {
  return {
    code: room.code, me: person.id, games, people: [...room.people.values()].map(({id, name}) => ({id, name})),
    matches: [...room.matches.values()].filter(m => !m.solo || m.owner === person.id)
      .map(m => ({id: m.id, owner: m.owner, seats: m.seats, status: m.game ? (m.game.winners.length ? 'finished' : 'playing') : 'waiting', players: m.players})),
    match: match && {
      id: match.id,
      game: match.game && {
        opened: !!match.game.opened[person.id], board: match.game.board, hand: match.game.hands[person.id], stock: match.game.deck.length,
        players: match.players.map(id => ({ id, name: room.people.get(id)?.name ?? '컴퓨터 ' + id.slice(3), penalty: match.game.winners.length ? match.game.hands[id].reduce((sum, tile) => sum + numberOf(tile), 0) : null, count: match.game.hands[id].length })),
        turn: match.game.players[match.game.turn], winners: match.game.winners, revision: match.game.revision
      }
    }
  };
}

export function addPerson(room, name) {
  if (room.people.size >= 32) throw new Error('방에 빈자리가 없습니다.');
  const person = { id: crypto.randomUUID(), name: String(name || '').trim().slice(0, 20) || '플레이어' };
  room.people.set(person.id, person);
  return person;
}

function scheduleComputer(match) {
  const game = match.game;
  const current = game.players[game.turn];
  if (!game.winners.length && current.startsWith('cpu')) {
    setTimeout(() => {
      move(game, current, computerMove(game));
      scheduleComputer(match);
    }, 450);
  }
}

export function dispatch(room, person, action, body = {}) {
  const matchId = body.match;
  const match = room.matches.get(matchId);
  if (action === 'state') return view(room, person, match?.players.includes(person.id) ? match : null);
  let result = match;
  if (action === 'match') {
    if (body.game !== 'tiles') throw new Error('지원하지 않는 게임입니다.');
    if (room.matches.size >= 100) {
      const finished = [...room.matches.values()].find(m => m.game?.winners.length);
      if (!finished) throw new Error('방에 경기가 너무 많습니다.');
      room.matches.delete(finished.id);
    }
    const seats = body.seats ?? 2;
    if (![2, 3, 4].includes(seats)) throw new Error('경기 인원을 2~4명 중 선택하세요.');
    result = { seats, id: crypto.randomUUID(), owner: person.id, solo: body.solo === true, players: [person.id] };
    if (result.solo) {
      for (let seat = 1; seat < seats; seat++) result.players.push('cpu' + seat);
      result.game = createGame(result.players);
      scheduleComputer(result);
    }
    room.matches.set(result.id, result);
  } else {
    if (!match) throw new Error('경기를 찾을 수 없습니다.');
    if (action === 'match/join') {
      if (!match.players.includes(person.id)) {
        if (match.solo || match.game || match.players.length >= match.seats) throw new Error('참가 가능한 경기가 아닙니다.');
        match.players.push(person.id);
      }
    } else if (action === 'match/start') {
      if (match.owner !== person.id || match.game || match.players.length !== match.seats) throw new Error('설정한 인원이 모두 모이면 방장이 시작할 수 있습니다.');
      match.game = createGame(match.players);
    } else if (action === 'move') {
      if (!match.game || !match.players.includes(person.id) || !['play', 'draw'].includes(body.type)) {
        throw new Error('진행 중인 경기에서만 플레이할 수 있습니다.');
      }
      move(match.game, person.id, body);
      scheduleComputer(match);
    } else {
      throw new Error('요청을 찾을 수 없습니다.');
    }
  }
  return view(room, person, result);
}
