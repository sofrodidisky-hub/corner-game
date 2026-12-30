/* Shared rules for the server and browser. */
(function (root) {
  const SIZE = 20;
  const COLORS = ["blue", "yellow", "red", "green"];
  const CORNERS = [[0, 0], [19, 0], [19, 19], [0, 19]];
  const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const DIAGONALS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

  function normalize(cells) {
    const minX = Math.min(...cells.map(([x]) => x));
    const minY = Math.min(...cells.map(([, y]) => y));
    return cells.map(([x, y]) => [x - minX, y - minY])
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }

  function transform(cells, orientation) {
    let result = cells.map(([x, y]) => [x, y]);
    if (orientation >= 4) result = result.map(([x, y]) => [-x, y]);
    for (let n = 0; n < orientation % 4; n++) result = result.map(([x, y]) => [-y, x]);
    return normalize(result);
  }

  function key(cells) {
    return cells.map(([x, y]) => `${x},${y}`).join(";");
  }

  function canonical(cells) {
    return Array.from({ length: 8 }, (_, n) => transform(cells, n))
      .map(key).sort()[0];
  }

  function generatePieces() {
    let current = [[[0, 0]]];
    const pieces = [];
    for (let size = 1; size <= 5; size++) {
      current.sort((a, b) => canonical(a).localeCompare(canonical(b)));
      for (const cells of current) {
        const orientations = [];
        const seen = new Set();
        for (let n = 0; n < 8; n++) {
          const oriented = transform(cells, n);
          if (!seen.has(key(oriented))) {
            seen.add(key(oriented));
            orientations.push(oriented);
          }
        }
        pieces.push({ id: pieces.length, size, cells: normalize(cells), orientations });
      }
      const next = new Map();
      for (const cells of current) for (const [x, y] of cells) {
        for (const [dx, dy] of DIRECTIONS) {
          const neighbor = [x + dx, y + dy];
          if (cells.some(([cx, cy]) => cx === neighbor[0] && cy === neighbor[1])) continue;
          const expanded = [...cells, neighbor];
          next.set(canonical(expanded), normalize(expanded));
        }
      }
      current = [...next.values()];
    }
    return pieces;
  }

  const PIECES = generatePieces();

  function createGame() {
    return {
      board: Array(SIZE * SIZE).fill(-1),
      used: COLORS.map(() => []),
      blocked: COLORS.map(() => false),
      lastPiece: COLORS.map(() => null),
      turn: 0,
      moves: 0,
      finished: false,
      log: [],
    };
  }

  function inside(x, y) { return x >= 0 && x < SIZE && y >= 0 && y < SIZE; }
  function at(board, x, y) { return board[y * SIZE + x]; }

  function placementError(game, player, pieceId, orientation, x, y) {
    if (!Number.isInteger(player) || player < 0 || player > 3) return "플레이어가 올바르지 않습니다.";
    if (!Number.isInteger(pieceId) || !PIECES[pieceId]) return "말을 선택해 주세요.";
    if (!Number.isInteger(orientation) || orientation < 0 || orientation > 7) return "말 방향이 올바르지 않습니다.";
    if (!Number.isInteger(x) || !Number.isInteger(y)) return "보드 칸을 선택해 주세요.";
    if (game.used[player].includes(pieceId)) return "이미 사용한 말입니다.";
    const cells = transform(PIECES[pieceId].cells, orientation).map(([dx, dy]) => [x + dx, y + dy]);
    let touchesCorner = false;
    const [cornerX, cornerY] = CORNERS[player];
    if (game.used[player].length === 0) {
      touchesCorner = cells.some(([cx, cy]) => cx === cornerX && cy === cornerY);
    }
    for (const [cx, cy] of cells) {
      if (!inside(cx, cy)) return "보드 밖으로 나갈 수 없습니다.";
      if (at(game.board, cx, cy) !== -1) return "다른 말과 겹칩니다.";
      for (const [dx, dy] of DIRECTIONS) {
        if (inside(cx + dx, cy + dy) && at(game.board, cx + dx, cy + dy) === player)
          return "같은 색 말끼리는 변이 닿을 수 없습니다.";
      }
      if (game.used[player].length > 0) for (const [dx, dy] of DIAGONALS) {
        if (inside(cx + dx, cy + dy) && at(game.board, cx + dx, cy + dy) === player)
          touchesCorner = true;
      }
    }
    return touchesCorner ? null : game.used[player].length === 0
      ? "첫 말은 자기 색의 모서리를 덮어야 합니다."
      : "같은 색 말과 꼭짓점이 닿아야 합니다.";
  }

  function hasMove(game, player) {
    if (game.used[player].length === PIECES.length) return false;
    const targets = new Set();
    if (game.used[player].length === 0) {
      const [x, y] = CORNERS[player];
      if (at(game.board, x, y) === -1) targets.add(`${x},${y}`);
    } else {
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        if (at(game.board, x, y) !== player) continue;
        for (const [dx, dy] of DIAGONALS) {
          const tx = x + dx, ty = y + dy;
          if (inside(tx, ty) && at(game.board, tx, ty) === -1) targets.add(`${tx},${ty}`);
        }
      }
    }
    for (const target of targets) {
      const [tx, ty] = target.split(",").map(Number);
      for (const piece of PIECES) {
        if (game.used[player].includes(piece.id)) continue;
        for (let orientation = 0; orientation < 8; orientation++) {
          for (const [dx, dy] of transform(piece.cells, orientation)) {
            if (!placementError(game, player, piece.id, orientation, tx - dx, ty - dy)) return true;
          }
        }
      }
    }
    return false;
  }

  function score(game, player) {
    const remaining = PIECES.filter(piece => !game.used[player].includes(piece.id))
      .reduce((sum, piece) => sum + piece.size, 0);
    return -remaining + (remaining === 0 ? 15 + (game.lastPiece[player] === 0 ? 5 : 0) : 0);
  }

  function place(game, player, pieceId, orientation, x, y) {
    if (game.finished) return "게임이 끝났습니다.";
    if (game.turn !== player) return "지금은 내 차례가 아닙니다.";
    const error = placementError(game, player, pieceId, orientation, x, y);
    if (error) return error;
    for (const [dx, dy] of transform(PIECES[pieceId].cells, orientation)) {
      game.board[(y + dy) * SIZE + x + dx] = player;
    }
    game.used[player].push(pieceId);
    game.lastPiece[player] = pieceId;
    game.moves++;
    game.log.push({ type: "place", player, pieceId, size: PIECES[pieceId].size });
    if (game.log.length > 12) game.log.shift();
    for (let step = 1; step <= 4; step++) {
      const candidate = (player + step) % 4;
      if (game.blocked[candidate]) continue;
      if (hasMove(game, candidate)) {
        game.turn = candidate;
        return null;
      }
      game.blocked[candidate] = true;
      game.log.push({ type: "blocked", player: candidate });
    }
    game.finished = true;
    game.turn = -1;
    return null;
  }

  const API = { SIZE, COLORS, CORNERS, PIECES, transform, createGame, placementError, hasMove, score, place };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  if (root) root.GameCore = API;
})(typeof window !== "undefined" ? window : null);
