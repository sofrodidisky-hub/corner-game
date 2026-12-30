const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const Game = require("./game");
const AI = require("./ai");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const publicDir = path.join(__dirname, "public");
const rooms = new Map();
const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

function send(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function code() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let result;
  do { result = Array.from(crypto.randomBytes(6), b => alphabet[b % alphabet.length]).join(""); }
  while (rooms.has(result));
  return result;
}

function publicState(room, token) {
  const seat = room.players.findIndex(player => !player.ai && player.token === token);
  return {
    code: room.code,
    serverNow: Date.now(),
    seat,
    hostSeat: room.players.findIndex(player => !player.ai && player.token === room.hostToken),
    players: room.players.map((player, index) => ({ name: player.name, color: Game.COLORS[index], ai: !!player.ai })),
    game: room.game ? {
      board: room.game.board,
      used: room.game.used,
      blocked: room.game.blocked,
      turn: room.game.turn,
      turnDeadline: room.game.turnDeadline,
      moves: room.game.moves,
      finished: room.game.finished,
      scores: room.players.map((_, index) => Game.score(room.game, index)),
      log: room.game.log,
    } : null,
  };
}

function broadcast(room) {
  for (const client of room.clients) {
    try { client.res.write(`data: ${JSON.stringify(publicState(room, client.token))}\n\n`); }
    catch { room.clients.delete(client); }
  }
}

function closeClients(room, token = null) {
  for (const client of room.clients) {
    if (token !== null && client.token !== token) continue;
    room.clients.delete(client);
    client.res.end();
  }
}

function skipTurn(game, player) {
  game.blocked[player] = true;
  game.log.push({ type: "blocked", player });
  for (let step = 1; step <= 4; step++) {
    const next = (player + step) % 4;
    if (game.blocked[next]) continue;
    if (Game.hasMove(game, next)) { game.turn = next; return; }
    game.blocked[next] = true;
    game.log.push({ type: "blocked", player: next });
  }
  game.turn = -1;
  game.finished = true;
}

function turnDuration() {
  const configured = Number(process.env.TURN_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 60000;
}

function armTurn(room) {
  if (room.turnTimer) clearTimeout(room.turnTimer);
  room.turnTimer = null;
  if (!room.game || room.game.finished) {
    if (room.game) room.game.turnDeadline = null;
    return;
  }
  const game = room.game;
  game.turnDeadline = Date.now() + turnDuration();
  const turn = game.turn, deadline = game.turnDeadline;
  room.turnTimer = setTimeout(() => expireTurn(room, game, turn, deadline), Math.max(0, deadline - Date.now()));
  room.turnTimer.unref();
}

function expireTurn(room, game, turn, deadline) {
  if (room.game !== game || game.finished || game.turn !== turn || game.turnDeadline !== deadline) return false;
  if (Date.now() < deadline) {
    room.turnTimer = setTimeout(() => expireTurn(room, game, turn, deadline), deadline - Date.now());
    room.turnTimer.unref();
    return false;
  }
  if (room.turnTimer) clearTimeout(room.turnTimer);
  room.turnTimer = null;
  const move = AI.chooseRandomMove(game, turn);
  if (move) {
    const error = Game.place(game, turn, move.pieceId, move.orientation, move.x, move.y);
    if (error) { console.error("Timed move rejected:", error); skipTurn(game, turn); }
  } else skipTurn(game, turn);
  game.log.push({ type: "timeout", player: turn });
  if (game.log.length > 12) game.log.splice(0, game.log.length - 12);
  armTurn(room);
  broadcast(room);
  scheduleAi(room);
  return true;
}

function scheduleAi(room) {
  if (room.aiTimer || !room.game || room.game.finished || !room.players[room.game.turn]?.ai) return;
  room.aiTimer = setTimeout(() => {
    room.aiTimer = null;
    if (!room.game || room.game.finished || !room.players[room.game.turn]?.ai) return;
    const player = room.game.turn;
    const move = AI.chooseMove(room.game, player);
    if (move) {
      const error = Game.place(room.game, player, move.pieceId, move.orientation, move.x, move.y);
      if (error) { console.error("AI move rejected:", error); return; }
    } else skipTurn(room.game, player);
    armTurn(room);
    broadcast(room);
    scheduleAi(room);
  }, 650);
}

function auth(body) {
  const room = rooms.get(String(body.code || "").toUpperCase());
  if (!room) return { error: "방을 찾을 수 없습니다." };
  const seat = room.players.findIndex(player => !player.ai && player.token === body.token);
  if (seat < 0) return { error: "참가 정보가 없습니다. 초대 링크로 다시 들어와 주세요." };
  return { room, seat };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 4096) { reject(new Error("요청이 너무 큽니다.")); req.destroy(); }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); }
      catch { reject(new Error("잘못된 요청입니다.")); }
    });
    req.on("error", reject);
  });
}

async function api(req, res, pathname, url) {
  if (req.method === "GET" && pathname === "/api/state") {
    const access = auth({ code: url.searchParams.get("code"), token: url.searchParams.get("token") });
    if (access.error) return send(res, 403, { error: access.error });
    return send(res, 200, publicState(access.room, url.searchParams.get("token")));
  }
  if (req.method === "GET" && pathname === "/api/events") {
    const token = url.searchParams.get("token");
    const access = auth({ code: url.searchParams.get("code"), token });
    if (access.error) return send(res, 403, { error: access.error });
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", Connection: "keep-alive" });
    const client = { res, token };
    access.room.clients.add(client);
    res.write(`data: ${JSON.stringify(publicState(access.room, token))}\n\n`);
    req.on("close", () => access.room.clients.delete(client));
    return;
  }
  if (req.method !== "POST") return send(res, 405, { error: "허용되지 않는 요청입니다." });
  let body;
  try { body = await readBody(req); }
  catch (error) { return send(res, 400, { error: error.message }); }

  if (pathname === "/api/create") {
    const name = String(body.name || "").trim().slice(0, 20);
    if (!name) return send(res, 400, { error: "이름을 입력해 주세요." });
    const token = crypto.randomBytes(24).toString("hex");
    const room = { code: code(), players: [{ name, token }], hostToken: token, game: null, clients: new Set(), created: Date.now() };
    rooms.set(room.code, room);
    return send(res, 200, { code: room.code, token: room.players[0].token });
  }
  if (pathname === "/api/join") {
    const room = rooms.get(String(body.code || "").trim().toUpperCase());
    const name = String(body.name || "").trim().slice(0, 20);
    if (!room) return send(res, 404, { error: "방을 찾을 수 없습니다." });
    if (!name) return send(res, 400, { error: "이름을 입력해 주세요." });
    if (room.game || room.players.length >= 4) return send(res, 409, { error: "이미 시작했거나 가득 찬 방입니다." });
    const token = crypto.randomBytes(24).toString("hex");
    const firstAi = room.players.findIndex(player => player.ai);
    room.players.splice(firstAi < 0 ? room.players.length : firstAi, 0, { name, token });
    broadcast(room);
    return send(res, 200, { code: room.code, token });
  }
  const access = auth(body);
  if (access.error) return send(res, 403, { error: access.error });
  const { room, seat } = access;
  if (pathname === "/api/set-ai") {
    if (room.hostToken !== body.token) return send(res, 403, { error: "방장만 AI 인원을 바꿀 수 있습니다." });
    if (room.game) return send(res, 409, { error: "게임이 시작된 뒤에는 AI 인원을 바꿀 수 없습니다." });
    const count = body.count;
    const humans = room.players.filter(player => !player.ai);
    if (!Number.isInteger(count) || count < 0 || count > 3 || humans.length + count > 4)
      return send(res, 400, { error: "AI는 빈자리에 최대 3명까지 추가할 수 있습니다." });
    room.players = [...humans, ...Array.from({ length: count }, (_, index) => ({ name: `코너봇 ${index + 1}`, token: null, ai: true }))];
    broadcast(room);
    return send(res, 200, { ok: true });
  }
  if (pathname === "/api/leave") {
    if (room.game) room.players[seat] = { name: `코너봇 ${seat + 1}`, token: null, ai: true };
    else room.players.splice(seat, 1);
    if (room.hostToken === body.token) room.hostToken = room.players.find(player => !player.ai)?.token || null;
    closeClients(room, body.token);
    if (!room.hostToken) {
      if (room.aiTimer) clearTimeout(room.aiTimer);
      if (room.turnTimer) clearTimeout(room.turnTimer);
      closeClients(room);
      rooms.delete(room.code);
    } else {
      broadcast(room);
      scheduleAi(room);
    }
    return send(res, 200, { ok: true });
  }
  if (pathname === "/api/start") {
    if (room.hostToken !== body.token) return send(res, 403, { error: "방장만 시작할 수 있습니다." });
    if (room.players.length !== 4) return send(res, 409, { error: "사람과 AI를 합쳐 4명이 필요합니다." });
    if (room.game && !room.game.finished) return send(res, 409, { error: "진행 중인 게임이 있습니다." });
    room.game = Game.createGame();
    armTurn(room);
    broadcast(room);
    return send(res, 200, { ok: true });
  }
  if (pathname === "/api/place") {
    if (!room.game) return send(res, 409, { error: "아직 게임이 시작되지 않았습니다." });
    if (!room.game.finished && Date.now() >= room.game.turnDeadline) {
      expireTurn(room, room.game, room.game.turn, room.game.turnDeadline);
      return send(res, 409, { error: "60초가 지나 랜덤으로 조각을 놓았습니다." });
    }
    const { pieceId, orientation, x, y } = body;
    const error = Game.place(room.game, seat, pieceId, orientation, x, y);
    if (error) return send(res, 400, { error });
    armTurn(room);
    broadcast(room);
    scheduleAi(room);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: "요청을 찾을 수 없습니다." });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;
  if (pathname.startsWith("/api/")) return void api(req, res, pathname, url);
  const filename = pathname === "/" ? "index.html" : pathname === "/game.js" ? null : pathname.slice(1);
  const file = filename === null ? path.join(__dirname, "game.js") : path.resolve(publicDir, filename);
  if (filename !== null && !(file === publicDir || file.startsWith(publicDir + path.sep))) {
    res.writeHead(403); res.end(); return;
  }
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404); res.end("Not found"); return; }
    res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  });
});

const heartbeat = setInterval(() => {
  for (const room of rooms.values()) for (const client of room.clients) {
    try { client.res.write(": ping\n\n"); } catch { room.clients.delete(client); }
  }
  for (const [id, room] of rooms) {
    if (Date.now() - room.created > 24 * 60 * 60 * 1000 && room.clients.size === 0) {
      if (room.aiTimer) clearTimeout(room.aiTimer);
      if (room.turnTimer) clearTimeout(room.turnTimer);
      rooms.delete(id);
    }
  }
}, 25000);
heartbeat.unref();

if (require.main === module) server.listen(PORT, HOST, () => console.log(`Corner game: http://localhost:${PORT}`));
module.exports = server;
