const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("./game");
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
});
