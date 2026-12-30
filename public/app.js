const G = window.GameCore;
const $ = id => document.getElementById(id);
const COLOR_KO = ["파랑", "노랑", "빨강", "초록"];
let state = null, session = null, stream = null;
let selectedPiece = null, orientation = 0, hover = null, busy = false, toastTimer;
let serverOffset = 0;
let resultDismissed = false;
let aiUpdatePending = false;
const cells = [];

function toast(message) {
  const box = $("toast");
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("show"), 3200);
}

async function request(action, payload) {
  const response = await fetch(`/api/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "요청에 실패했습니다.");
  return data;
}

function saveSession(data) {
  session = data;
  localStorage.setItem(`corner-room-${data.code}`, data.token);
  history.replaceState(null, "", `/?room=${data.code}`);
  connect();
}

async function connect() {
  if (stream) stream.close();
  try {
    const query = new URLSearchParams({ code: session.code, token: session.token });
    const response = await fetch(`/api/state?${query}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    serverOffset = data.serverNow - Date.now();
    state = data;
    render();
    stream = new EventSource(`/api/events?${query}`);
    stream.onmessage = event => {
      const next = JSON.parse(event.data);
      if (session?.code === next.code) {
        const previous = state;
        serverOffset = next.serverNow - Date.now();
        state = next;
        render();
        if (previous?.game && next.game?.log.at(-1)?.type === "timeout" &&
            (previous.game.moves !== next.game.moves || previous.game.turn !== next.game.turn)) {
          toast(`${next.players[next.game.log.at(-1).player].name}의 시간이 끝나 무작위로 놓았습니다.`);
        }
      }
    };
  } catch (error) {
    session = null;
    document.querySelector(".shell").classList.remove("in-game");
    $("entry").classList.remove("hidden");
    $("room").classList.add("hidden");
    toast(error.message);
  }
}

function mini(piece, color, oriented = false) {
  const shape = oriented ? G.transform(piece.cells, orientation) : piece.cells;
  const width = Math.max(...shape.map(([x]) => x)) + 1;
  const height = Math.max(...shape.map(([, y]) => y)) + 1;
  const box = document.createElement("div");
  box.className = "mini";
  const ox = (55 - width * 11) / 2, oy = (53 - height * 11) / 2;
  for (const [x, y] of shape) {
    const square = document.createElement("i");
    square.className = `mini-cell ${color}`;
    square.style.left = `${ox + x * 11}px`;
    square.style.top = `${oy + y * 11}px`;
    box.append(square);
  }
  return box;
}

function renderLobby() {
  const seats = $("lobby-seats");
  seats.replaceChildren();
  for (let index = 0; index < 4; index++) {
    const player = state.players[index];
    const card = document.createElement("div");
    card.className = `seat-card${player ? "" : " empty"}`;
    const number = document.createElement("span"); number.className = "seat-number"; number.textContent = `PLAYER 0${index + 1}`;
    const icon = document.createElement("div"); icon.className = `seat-icon ${G.COLORS[index]}`; icon.textContent = ["◆", "●", "■", "▲"][index];
    const name = document.createElement("strong"); name.textContent = player ? player.name + (index === state.seat ? " (나)" : "") : "참가자 기다리는 중";
    const caption = document.createElement("small"); caption.textContent = `${COLOR_KO[index]}${index === state.hostSeat ? " · 방장" : player?.ai ? " · AI" : ""}`;
    card.append(number, icon, name, caption); seats.append(card);
  }
  const aiCount = state.players.filter(player => player.ai).length;
  const isHost = state.seat === state.hostSeat;
  $("ai-count").textContent = `${aiCount}명`;
  $("ai-minus").disabled = aiUpdatePending || !isHost || aiCount === 0;
  $("ai-plus").disabled = aiUpdatePending || !isHost || aiCount >= 3 || state.players.length >= 4;
  $("start").disabled = !isHost || state.players.length !== 4;
  $("start").textContent = isHost
    ? state.players.length === 4 ? "게임 시작 →" : "4명 모이면 시작"
    : "방장이 시작하기를 기다리는 중";
}

function renderBoard() {
  const game = state.game;
  for (let i = 0; i < 400; i++) {
    const cell = cells[i];
    cell.className = "cell";
    if ([0, 19, 380, 399].includes(i)) cell.classList.add("corner");
    if (game.board[i] >= 0) cell.classList.add(G.COLORS[game.board[i]]);
  }
  drawGhost();
}

function renderPlayers() {
  const box = $("players"); box.replaceChildren();
  state.players.forEach((player, index) => {
    const row = document.createElement("div");
    row.className = `player-row${state.game.turn === index ? " active" : ""}`;
    const dot = document.createElement("span"); dot.className = `player-dot ${player.color}`;
    const name = document.createElement("span"); name.className = "player-name"; name.textContent = `${player.name}${index === state.seat ? " (나)" : player.ai ? " (AI)" : ""}`;
    const status = document.createElement("span"); status.className = "player-status"; status.textContent = state.game.blocked[index] ? "종료" : state.game.turn === index ? player.ai ? "생각 중" : "차례" : "";
    const score = document.createElement("span"); score.className = "player-score"; score.textContent = state.game.scores[index];
    row.append(dot, name, status, score); box.append(row);
  });
}

function renderPieces() {
  const game = state.game, seat = state.seat;
  const used = game.used[seat];
  if (selectedPiece !== null && used.includes(selectedPiece)) selectedPiece = null;
  const box = $("pieces"); box.replaceChildren();
  [...G.PIECES].reverse().forEach(piece => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `piece-button${selectedPiece === piece.id ? " selected" : ""}`;
    button.title = `${piece.size}칸 조각`;
    button.setAttribute("aria-label", `${piece.size}칸 조각 ${piece.id + 1}`);
    button.disabled = used.includes(piece.id) || game.finished;
    button.append(mini(piece, G.COLORS[seat], selectedPiece === piece.id));
    button.onclick = () => { selectedPiece = piece.id; orientation = 0; renderPieces(); drawGhost(); };
    box.append(button);
  });
  $("piece-count").textContent = `${21 - used.length} / 21개 남음`;
  $("rotate").disabled = $("flip").disabled = selectedPiece === null || game.finished;
}

function renderResult() {
  const overlay = $("end-overlay");
  if (!state.game.finished) {
    resultDismissed = false;
    overlay.classList.add("hidden");
    $("show-result").classList.add("hidden");
    return;
  }
  const max = Math.max(...state.game.scores);
  const winners = state.players.filter((_, i) => state.game.scores[i] === max);
  $("winner-title").textContent = `${winners.map(player => player.name).join(", ")} ${winners.length > 1 ? "공동 승리!" : "승리!"}`;
  $("end-summary").textContent = `총 ${state.game.moves}개의 조각을 놓았어요`;
  const rankings = $("end-rankings"); rankings.replaceChildren();
  const order = state.players.map((player, index) => ({ ...player, index, score: state.game.scores[index] }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  for (const player of order) {
    const row = document.createElement("div");
    row.className = `end-rank${player.score === max ? " winner" : ""}`;
    const rank = document.createElement("span"); rank.className = "end-place";
    rank.textContent = String(state.game.scores.filter(score => score > player.score).length + 1);
    const dot = document.createElement("span"); dot.className = `player-dot ${player.color}`;
    const name = document.createElement("strong"); name.textContent = `${player.name}${player.index === state.seat ? " (나)" : ""}`;
    const score = document.createElement("span"); score.className = "end-score";
    score.textContent = `${player.score > 0 ? "+" : ""}${player.score}점`;
    row.append(rank, dot, name, score); rankings.append(row);
  }
  $("end-again").classList.toggle("hidden", state.seat !== state.hostSeat);
  $("show-result").classList.toggle("hidden", !resultDismissed);
  overlay.classList.toggle("hidden", resultDismissed);
}

function render() {
  if (!state) return;
  document.querySelector(".shell").classList.toggle("in-game", !!state.game);
  $("entry").classList.add("hidden"); $("room").classList.remove("hidden");
  $("room-code").textContent = state.code;
  $("lobby").classList.toggle("hidden", !!state.game);
  $("play").classList.toggle("hidden", !state.game);
  if (!state.game) {
    $("room-title").textContent = "친구들을 기다리는 중";
    $("room-subtitle").textContent = `${state.players.length} / 4자리 준비 · 친구를 초대하거나 AI를 추가하세요.`;
    renderLobby(); return;
  }
  $("room-title").textContent = state.game.finished ? "한 판이 끝났어요" : "게임이 시작됐어요";
  $("room-subtitle").textContent = `내 색깔: ${COLOR_KO[state.seat]} · 내 모서리에서 시작하세요.`;
  const turn = state.game.turn;
  $("turn-label").textContent = state.game.finished ? "게임 종료" : turn === state.seat ? "내 차례예요!" : state.players[turn].ai ? "코너봇이 생각 중…" : `${state.players[turn].name}의 차례`;
  $("turn-detail").textContent = state.game.finished ? "점수를 확인하세요" : `(${COLOR_KO[turn]})`;
  $("move-count").textContent = `${state.game.moves}번째 조각`;
  updateTimer();
  renderBoard(); renderPlayers(); renderPieces(); renderResult();
}

function updateTimer() {
  const timer = $("timer");
  if (!state?.game || state.game.finished || !state.game.turnDeadline) {
    timer.textContent = "--:--";
    timer.classList.remove("urgent");
    return;
  }
  const seconds = Math.max(0, Math.ceil((state.game.turnDeadline - Date.now() - serverOffset) / 1000));
  timer.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  timer.classList.toggle("urgent", seconds <= 10);
}

function canPlay() { return state?.game && !state.game.finished && state.game.turn === state.seat && selectedPiece !== null; }

function anchorAt(x, y) {
  if (!canPlay()) return [x, y];
  if (state.game.used[state.seat].length === 0) {
    const [cx, cy] = G.CORNERS[state.seat];
    if (x === cx && y === cy) {
      const shape = G.transform(G.PIECES[selectedPiece].cells, orientation);
      const maxX = Math.max(...shape.map(([px]) => px)), maxY = Math.max(...shape.map(([, py]) => py));
      return [cx - (cx === 19 ? maxX : 0), cy - (cy === 19 ? maxY : 0)];
    }
  }
  return [x, y];
}

function drawGhost() {
  cells.forEach(cell => cell.classList.remove("ghost-valid", "ghost-invalid"));
  if (!canPlay() || !hover) return;
  const [x, y] = anchorAt(...hover);
  const error = G.placementError(state.game, state.seat, selectedPiece, orientation, x, y);
  for (const [dx, dy] of G.transform(G.PIECES[selectedPiece].cells, orientation)) {
    const px = x + dx, py = y + dy;
    if (px >= 0 && px < 20 && py >= 0 && py < 20) cells[py * 20 + px].classList.add(error ? "ghost-invalid" : "ghost-valid");
  }
}

function changeOrientation(kind) {
  if (selectedPiece === null) return;
  const piece = G.PIECES[selectedPiece];
  const current = G.transform(piece.cells, orientation);
  const changed = G.transform(current, kind === "rotate" ? 1 : 4);
  const target = JSON.stringify(changed);
  orientation = Array.from({ length: 8 }, (_, n) => n).find(n => JSON.stringify(G.transform(piece.cells, n)) === target) ?? orientation;
  renderPieces(); drawGhost();
}

function initBoard() {
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    const cell = document.createElement("button"); cell.type = "button"; cell.className = "cell";
    cell.setAttribute("role", "gridcell"); cell.setAttribute("aria-label", `${x + 1}열 ${y + 1}행`);
    cell.onpointerenter = () => { hover = [x, y]; drawGhost(); };
    cell.onclick = async () => {
      if (!canPlay() || busy) return;
      const [ax, ay] = anchorAt(x, y);
      const error = G.placementError(state.game, state.seat, selectedPiece, orientation, ax, ay);
      if (error) return toast(error);
      busy = true;
      try { await request("place", { ...session, pieceId: selectedPiece, orientation, x: ax, y: ay }); }
      catch (failure) { toast(failure.message); }
      finally { busy = false; }
    };
    cells.push(cell); $("board").append(cell);
  }
  $("board").onpointerleave = () => { hover = null; drawGhost(); };
}

$("create").onclick = async () => {
  try {
    const name = $("name").value.trim();
    const data = await request("create", { name });
    localStorage.setItem("corner-name", name);
    saveSession(data);
  } catch (error) { toast(error.message); }
};
$("join").onclick = async () => {
  try {
    const name = $("name").value.trim(), code = $("code").value.trim().toUpperCase();
    const data = await request("join", { name, code });
    localStorage.setItem("corner-name", name);
    saveSession(data);
  } catch (error) { toast(error.message); }
};
$("start").onclick = async () => { try { await request("start", session); } catch (error) { toast(error.message); } };
async function changeAiCount(delta) {
  if (!state || state.game || aiUpdatePending) return;
  const count = state.players.filter(player => player.ai).length + delta;
  aiUpdatePending = true;
  renderLobby();
  try {
    await request("set-ai", { ...session, count });
    const query = new URLSearchParams(session);
    const response = await fetch(`/api/state?${query}`);
    const next = await response.json();
    if (!response.ok) throw new Error(next.error);
    state = next;
  }
  catch (error) { toast(error.message); }
  finally { aiUpdatePending = false; if (state && !state.game) render(); }
}
$("ai-minus").onclick = () => changeAiCount(-1);
$("ai-plus").onclick = () => changeAiCount(1);
$("end-again").onclick = async () => { try { await request("start", session); } catch (error) { toast(error.message); } };
$("end-view").onclick = () => { resultDismissed = true; renderResult(); };
$("show-result").onclick = () => { resultDismissed = false; renderResult(); };
$("leave").onclick = async () => {
  if (!session) return;
  $("leave").disabled = true;
  try {
    const wasPlaying = !!state?.game && !state.game.finished;
    await request("leave", session);
    if (stream) { stream.close(); stream = null; }
    localStorage.removeItem(`corner-room-${session.code}`);
    history.replaceState(null, "", "/");
    session = null; state = null; selectedPiece = null; hover = null;
    resultDismissed = false;
    document.querySelector(".shell").classList.remove("in-game");
    $("end-overlay").classList.add("hidden");
    $("room").classList.add("hidden");
    $("entry").classList.remove("hidden");
    $("code").value = "";
    toast(wasPlaying ? "방에서 나왔어요. 내 자리는 AI가 이어서 플레이합니다." : "방에서 나왔어요.");
  } catch (error) { toast(error.message); }
  finally { $("leave").disabled = false; }
};
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(`${location.origin}/?room=${state.code}`); toast("초대 링크를 복사했어요."); }
  catch { toast(`방 코드: ${state.code}`); }
};
$("rotate").onclick = () => changeOrientation("rotate");
$("flip").onclick = () => changeOrientation("flip");
$("clear").onclick = () => { selectedPiece = null; if (state?.game) renderPieces(); drawGhost(); };
document.onkeydown = event => {
  if (event.target instanceof HTMLInputElement) return;
  if (event.key.toLowerCase() === "r") changeOrientation("rotate");
  if (event.key.toLowerCase() === "f") changeOrientation("flip");
};
initBoard();
setInterval(updateTimer, 250);
$("name").value = localStorage.getItem("corner-name") || "";
const roomFromLink = new URLSearchParams(location.search).get("room")?.toUpperCase();
if (roomFromLink) {
  $("code").value = roomFromLink;
  const token = localStorage.getItem(`corner-room-${roomFromLink}`);
  if (token) { session = { code: roomFromLink, token }; connect(); }
}
