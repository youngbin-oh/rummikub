import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, meld, move, computerMove } from '../game.js';
import { createRoom, addPerson, closeRoom, dispatch } from '../room.js';

function position(hand, board = [], opened = false) {
  return {players:['a','b'], hands:{a:hand,b:[90]}, board, opened:{a:opened},
    turn:0, deck:[], revision:0, passes:0, winners:[]};
}
const play = (g, board) => move(g,'a',{type:'play',revision:g.revision,board});

test('2–4 player deal, membership limits and exact start count', () => {
  for (const seats of [2,3,4]) {
    const room = createRoom('TEST');
    const people = Array.from({length:5},(_,i)=>addPerson(room,String(i)));
    const id = dispatch(room,people[0],'match',{game:'tiles',seats}).match.id;
    assert.throws(()=>dispatch(room,people[0],'match/start',{match:id}));
    for (let i=1;i<seats;i++) dispatch(room,people[i],'match/join',{match:id});
    assert.throws(()=>dispatch(room,people[seats],'match/join',{match:id}));
    dispatch(room,people[0],'match/start',{match:id});
    const g = room.matches.get(id).game;
    assert.equal(g.deck.length,106 - 14*seats);
    assert.ok(Object.values(g.hands).every(h=>h.length===14));
    assert.equal(new Set([...g.deck,...Object.values(g.hands).flat()]).size,106);
  }
});

test('groups, runs, joker values and no wrap from 13 to 1', () => {
  assert.equal(meld([24,0,2]),null);
  assert.equal(meld([0,1,26]),null);
  assert.equal(meld([20,104,24]).points,36);
  assert.equal(meld([104,20,22]).points,33);
  assert.equal(meld([24,50,76,105]).points,52);
  assert.equal(meld([0,2,8,104]),null);
});

test('opening uses only the rack, can combine melds and must total 30', () => {
  const g = position([6,32,58,10,36,62,4],[[0,2,104]]);
  assert.throws(()=>play(g,[[0,2,104],[6,32,58]]),/30/);
  assert.throws(()=>play(g,[[0,2,4,104],[6,32,58],[10,36,62]]),/받침대/);
  assert.equal(g.revision,0);
  play(g,[[0,2,104],[6,32,58],[10,36,62]]);
  assert.equal(g.opened.a,true);
  assert.deepEqual(g.hands.a,[4]);
});

test('table joker must be replaced and replayed on the same turn', () => {
  const g = position([2,40,66,92],[[0,104,4]],true);
  assert.throws(()=>play(g,[[0,104,4],[40,66,92,104]]));
  play(g,[[0,2,4],[40,66,92,104]]);
  assert.deepEqual(g.winners,['a']);
  const missing = position([40,66,92,6,8,10],[[0,2,4,104]],true);
  assert.throws(()=>play(missing,[[0,2,4],[40,66,92,104]]),/조커/);
});

test('blocked round uses face values and a 30-point joker penalty', () => {
  const g = position([104]);
  g.hands.b=[0,2,4,6];
  for (const player of g.players) move(g,player,{type:'draw',revision:g.revision});
  assert.deepEqual(g.winners,['b']);
});

test('computer players finish legal games with the complete tile set', () => {
  for (const seats of [2,3,4]) {
    const g=createGame(Array.from({length:seats},(_,i)=>'cpu'+i));
    while (!g.winners.length && g.revision<350) {
      move(g,g.players[g.turn],computerMove(g));
      assert.equal(new Set([...g.deck,...g.board.flat(),...Object.values(g.hands).flat()]).size,106);
    }
    assert.ok(g.winners.length);
  }
});

test('timed online turns draw once, reject stale moves, reset and stop on game end', t => {
  t.mock.timers.enable({apis:['Date', 'setTimeout'], now: 10000});
  const room = createRoom('TIME');
  const people = ['A','B'].map(name => addPerson(room,name));
  const id = dispatch(room,people[0],'match',{game:'tiles',seconds:30}).match.id;
  dispatch(room,people[1],'match/join',{match:id});
  dispatch(room,people[0],'match/start',{match:id});
  const match = room.matches.get(id);
  const game = match.game;
  const first = people[game.turn];
  const second = people[1-game.turn];
  t.mock.timers.tick(29000);
  assert.equal(game.revision,0);
  // A request can arrive after the deadline before the timer callback runs.
  t.mock.timers.setTime(40000);
  assert.throws(()=>dispatch(room,first,'move',{match:id,type:'draw',revision:0}));
  t.mock.timers.tick(0);
  assert.equal(game.hands[first.id].length,15);
  assert.equal(game.revision,1);
  assert.equal(match.deadline,70000);
  t.mock.timers.tick(5000);
  dispatch(room,second,'move',{match:id,type:'draw',revision:1});
  assert.equal(match.deadline,75000);
  t.mock.timers.tick(25000);
  assert.equal(game.revision,2);
  game.deck.length=0;
  t.mock.timers.tick(5000);
  assert.equal(game.passes,1);
  assert.equal(match.timeout.drew,false);
  t.mock.timers.tick(30000);
  assert.ok(game.winners.length);
  assert.equal(match.deadline,null);
  t.mock.timers.tick(30000);
  assert.equal(game.revision,4);
  closeRoom(room);
});
