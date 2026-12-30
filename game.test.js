const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("./game");
const AI = require("./ai");
const server = require("./server");

test("four complete sets of 21 distinct polyominoes", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(size => G.PIECES.filter(p => p.size === size).length), [1, 1, 2, 5, 12]);
  assert.equal(G.PIECES.reduce((n, p) => n + p.size, 0), 89);
});

test("corners, diagonal contact, and edge exclusion", () => {
  const game = G.createGame();
  const mono = G.PIECES.find(p => p.size === 1).id;
  const domino = G.PIECES.find(p => p.size === 2).id;
  assert.match(G.placementError(game, 0, domino, 0, 2, 2), /모서리/);
  assert.equal(G.place(game, 0, mono, 0, 0, 0), null);
  assert.equal(G.place(game, 1, mono, 0, 19, 0), null);
  assert.equal(G.place(game, 2, mono, 0, 19, 19), null);
  assert.equal(G.place(game, 3, mono, 0, 0, 19), null);
  assert.match(G.placementError(game, 0, domino, 0, 0, 1), /변이 닿을/);
  assert.equal(G.place(game, 0, domino, 0, 1, 1), null);
  assert.equal(game.board[0], 0);
  assert.equal(game.board[19], 1);
  assert.equal(game.board[399], 2);
  assert.equal(game.board[380], 3);
});

test("AI chooses a legal opening and a legal follow-up", () => {
  const game = G.createGame();
  const first = AI.chooseMove(game, 3, () => 0.5);
  assert.equal(G.placementError(game, 3, first.pieceId, first.orientation, first.x, first.y), null);
  game.turn = 3;
  assert.equal(G.place(game, 3, first.pieceId, first.orientation, first.x, first.y), null);
  const second = AI.chooseMove(game, 3, () => 0.5);
  assert.equal(G.placementError(game, 3, second.pieceId, second.orientation, second.x, second.y), null);
  assert.notEqual(first.pieceId, second.pieceId);
});

test("timeout choice is a legal, unused placement", () => {
  const game = G.createGame();
  const first = AI.chooseRandomMove(game, 0, () => 0.4);
  assert.equal(G.placementError(game, 0, first.pieceId, first.orientation, first.x, first.y), null);
  game.turn = 0;
  assert.equal(G.place(game, 0, first.pieceId, first.orientation, first.x, first.y), null);
  const second = AI.chooseRandomMove(game, 0, () => 0.4);
  assert.equal(G.placementError(game, 0, second.pieceId, second.orientation, second.x, second.y), null);
  assert.notEqual(first.pieceId, second.pieceId);
});

test("server accepts four friends and enforces turn order", async t => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  async function post(action, payload) {
    const response = await fetch(`${base}/api/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    return { status: response.status, body: await response.json() };
  }
  const owner = (await post("create", { name: "방장" })).body;
  const players = [owner];
  for (const name of ["친구 1", "친구 2", "친구 3"]) players.push((await post("join", { name, code: owner.code })).body);
  assert.equal((await post("join", { name: "다섯째", code: owner.code })).status, 409);
  assert.equal((await post("start", players[1])).status, 403);
  assert.equal((await post("start", owner)).status, 200);
  assert.equal((await post("place", { ...players[1], pieceId: 0, orientation: 0, x: 19, y: 0 })).status, 400);
  assert.equal((await post("place", { ...owner, pieceId: 0, orientation: 0, x: 0, y: 0 })).status, 200);
  const state = await (await fetch(`${base}/api/state?code=${owner.code}&token=${owner.token}`)).json();
  assert.equal(state.game.turn, 1);
  assert.equal(state.game.board[0], 0);
  assert.equal(state.players.length, 4);

  const trio = [(await post("create", { name: "방장" })).body];
  for (const name of ["친구 1", "친구 2"]) trio.push((await post("join", { name, code: trio[0].code })).body);
  assert.equal((await post("start", trio[0])).status, 409);
  assert.equal((await post("set-ai", { ...trio[0], count: 1 })).status, 200);
  assert.equal((await post("start", trio[0])).status, 200);
  const trioState = () => fetch(`${base}/api/state?code=${trio[0].code}&token=${trio[0].token}`).then(r => r.json());
  let aiState = await trioState();
  assert.equal(aiState.players[3].ai, true);
  assert.equal((await post("place", { code: trio[0].code, token: null, pieceId: 0, orientation: 0, x: 0, y: 19 })).status, 403);
  for (const [index, x, y] of [[0, 0, 0], [1, 19, 0], [2, 19, 19]]) {
    assert.equal((await post("place", { ...trio[index], pieceId: 0, orientation: 0, x, y })).status, 200);
  }
  for (let attempt = 0; attempt < 40; attempt++) {
    aiState = await trioState();
    if (aiState.game.used[3].length > 0) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(aiState.game.used[3].length, 1);
  assert.equal(aiState.game.turn, 0);

  assert.equal((await post("leave", trio[0])).status, 200);
  assert.equal((await post("place", { ...trio[0], pieceId: 1, orientation: 0, x: 1, y: 1 })).status, 403);
  const afterHostLeaves = await (await fetch(`${base}/api/state?code=${trio[1].code}&token=${trio[1].token}`)).json();
  assert.equal(afterHostLeaves.hostSeat, 1);
  assert.equal(afterHostLeaves.players[0].ai, true);
  for (let attempt = 0; attempt < 40; attempt++) {
    aiState = await trioStateFor(trio[1]);
    if (aiState.game.used[0].length > 1) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(aiState.game.used[0].length, 2);

  const waiting = [(await post("create", { name: "새 방장" })).body];
  waiting.push((await post("join", { name: "나갈 친구", code: waiting[0].code })).body);
  waiting.push((await post("join", { name: "남을 친구", code: waiting[0].code })).body);
  assert.equal((await post("leave", waiting[1])).status, 200);
  let waitingState = await trioStateFor(waiting[2]);
  assert.equal(waitingState.players.length, 2);
  waiting.push((await post("join", { name: "새 친구", code: waiting[0].code })).body);
  assert.equal((await post("leave", waiting[0])).status, 200);
  waitingState = await trioStateFor(waiting[2]);
  assert.equal(waitingState.hostSeat, 0);
  assert.equal(waitingState.players.length, 2);
  assert.equal((await post("start", waiting[2])).status, 409);
  const last = (await post("join", { name: "마지막 친구", code: waiting[0].code })).body;
  assert.equal((await post("set-ai", { ...waiting[2], count: 1 })).status, 200);
  assert.equal((await post("start", waiting[2])).status, 200);
  assert.equal((await post("leave", waiting[2])).status, 200);
  assert.equal((await post("leave", waiting[3])).status, 200);
  assert.equal((await post("leave", last)).status, 200);
  assert.equal((await fetch(`${base}/api/state?code=${waiting[0].code}&token=${last.token}`)).status, 403);

  const solo = (await post("create", { name: "혼자 플레이" })).body;
  assert.equal((await post("set-ai", { ...solo, count: 4 })).status, 400);
  assert.equal((await post("set-ai", { ...solo, count: 3 })).status, 200);
  let soloState = await trioStateFor(solo);
  assert.equal(soloState.players.filter(player => player.ai).length, 3);
  assert.equal((await post("join", { name: "추가 친구", code: solo.code })).status, 409);
  assert.equal((await post("start", solo)).status, 200);
  assert.equal((await post("place", { ...solo, pieceId: 0, orientation: 0, x: 0, y: 0 })).status, 200);
  for (let attempt = 0; attempt < 60; attempt++) {
    soloState = await trioStateFor(solo);
    if (soloState.game.used.slice(1).every(used => used.length === 1)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(soloState.game.used.slice(1).every(used => used.length === 1));
  assert.equal(soloState.game.turn, 0);
  assert.equal((await post("leave", solo)).status, 200);

  const duo = (await post("create", { name: "두 명 방장" })).body;
  assert.equal((await post("set-ai", { ...duo, count: 2 })).status, 200);
  const duoFriend = (await post("join", { name: "두 번째 사람", code: duo.code })).body;
  let duoState = await trioStateFor(duoFriend);
  assert.equal(duoState.seat, 1);
  assert.deepEqual(duoState.players.map(player => player.ai), [false, false, true, true]);
  assert.equal((await post("set-ai", { ...duoFriend, count: 1 })).status, 403);
  assert.equal((await post("set-ai", { ...duo, count: 3 })).status, 400);
  assert.equal((await post("set-ai", { ...duo, count: 1 })).status, 200);
  duoState = await trioStateFor(duo);
  assert.equal(duoState.players.length, 3);
  assert.equal((await post("set-ai", { ...duo, count: 2 })).status, 200);
  assert.equal((await post("start", duo)).status, 200);
  assert.equal((await post("leave", duo)).status, 200);
  assert.equal((await post("leave", duoFriend)).status, 200);

  const priorDuration = process.env.TURN_MS;
  process.env.TURN_MS = "250";
  try {
    const timed = [(await post("create", { name: "시간제 방장" })).body];
    for (const name of ["A", "B", "C"]) timed.push((await post("join", { name, code: timed[0].code })).body);
    assert.equal((await post("start", timed[0])).status, 200);
    let timedState = await trioStateFor(timed[0]);
    assert.ok(timedState.game.turnDeadline > timedState.serverNow);
    for (let attempt = 0; attempt < 30; attempt++) {
      timedState = await trioStateFor(timed[0]);
      if (timedState.game.used[0].length > 0) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(timedState.game.used[0].length, 1);
    assert.equal(timedState.game.log.find(entry => entry.type === "timeout")?.player, 0);
    for (const player of timed) assert.equal((await post("leave", player)).status, 200);
  } finally {
    if (priorDuration === undefined) delete process.env.TURN_MS;
    else process.env.TURN_MS = priorDuration;
  }

  async function trioStateFor(player) {
    return (await fetch(`${base}/api/state?code=${player.code}&token=${player.token}`)).json();
  }
});
