const Game = require("./game");

function* legalMoves(game, player) {
  const targets = new Set();
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    if (game.board[y * 20 + x] !== player) continue;
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
      const tx = x + dx, ty = y + dy;
      if (tx >= 0 && tx < 20 && ty >= 0 && ty < 20 && game.board[ty * 20 + tx] === -1)
        targets.add(`${tx},${ty}`);
    }
  }
  if (game.used[player].length === 0) {
    const [x, y] = Game.CORNERS[player];
    targets.clear();
    targets.add(`${x},${y}`);
  }

  const used = new Set(game.used[player]);
  const seen = new Set();
  for (const piece of Game.PIECES) {
    if (used.has(piece.id)) continue;
    const orientationKeys = new Set();
    for (let orientation = 0; orientation < 8; orientation++) {
      const shape = Game.transform(piece.cells, orientation);
      const shapeKey = JSON.stringify(shape);
      if (orientationKeys.has(shapeKey)) continue;
      orientationKeys.add(shapeKey);
      for (const target of targets) {
        const [tx, ty] = target.split(",").map(Number);
        for (const [dx, dy] of shape) {
          const x = tx - dx, y = ty - dy;
          const moveKey = `${piece.id}:${shapeKey}:${x}:${y}`;
          if (seen.has(moveKey)) continue;
          seen.add(moveKey);
          if (!Game.placementError(game, player, piece.id, orientation, x, y))
            yield { pieceId: piece.id, orientation, x, y, shape };
        }
      }
    }
  }
}

// Uniformly samples a distinct legal placement for an expired human turn.
function chooseRandomMove(game, player, random = Math.random) {
  let chosen = null, count = 0;
  for (const { pieceId, orientation, x, y } of legalMoves(game, player)) {
    count++;
    if (random() < 1 / count) chosen = { pieceId, orientation, x, y };
  }
  return chosen;
}

// A deliberately modest AI opponent: it samples among several good moves.
function chooseMove(game, player, random = Math.random) {
  const candidates = [];
  for (const move of legalMoves(game, player)) {
    const { pieceId, orientation, x, y, shape } = move;
    const cells = shape.map(([cx, cy]) => [x + cx, y + cy]);
    const reach = Math.max(...cells.map(([cx, cy]) => 19 - Math.abs(cx - 9.5) - Math.abs(cy - 9.5)));
    const openCorners = new Set();
    for (const [cx, cy] of cells) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const nx = cx + sx, ny = cy + sy;
      if (nx >= 0 && nx < 20 && ny >= 0 && ny < 20 && game.board[ny * 20 + nx] === -1 &&
          !cells.some(([px, py]) => px === nx && py === ny)) openCorners.add(`${nx},${ny}`);
    }
    const score = Game.PIECES[pieceId].size * 11 + reach * 1.4 + Math.min(openCorners.size, 8) * 0.8 + random() * 8;
    candidates.push({ pieceId, orientation, x, y, score });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  const pool = candidates.slice(0, Math.min(18, candidates.length));
  const pick = Math.floor(Math.pow(random(), 1.5) * pool.length);
  const chosen = pool[Math.min(pick, pool.length - 1)];
  return { pieceId: chosen.pieceId, orientation: chosen.orientation, x: chosen.x, y: chosen.y };
}

module.exports = { chooseMove, chooseRandomMove };
