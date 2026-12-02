// hud.js — everything the driver reads at a glance: lap counter,
// race clock, last/best laps, position, the big speed readout, the
// checkpoint tally, centre messages, the track-map minimap and the
// results board. DOM nodes are cached and only rewritten on change.

const RaceHud = (() => {
  const el = {};
  let minimapCtx = null;
  let lastText = {};

  function init() {
    ["hud-lap", "hud-time", "hud-last", "hud-best", "hud-checkpoint",
     "hud-pos", "speed-value", "speed-bar-fill", "message", "submessage",
     "results", "results-rows", "results-title"].forEach((id) => {
      el[id] = document.getElementById(id);
    });
    minimapCtx = document.getElementById("minimap").getContext("2d");
  }

  function setText(id, text) {
    if (lastText[id] !== text) {
      lastText[id] = text;
      if (el[id]) el[id].textContent = text;
    }
  }

  function formatTime(seconds) {
    if (seconds === null || seconds === undefined || !isFinite(seconds)) return "--:--.-";
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
  }

  function ordinal(n) {
    return ["1st", "2nd", "3rd", "4th", "5th", "6th"][n - 1] || `${n}th`;
  }

  // state: { lap, totalLaps, raceTime, lastLap, bestLap, checkpoints,
  //          checkpointTotal, position, fieldSize, speedKmh, speedRatio }
  function update(state) {
    setText("hud-lap", `LAP ${Math.min(state.lap, state.totalLaps)}/${state.totalLaps}`);
    setText("hud-time", `TIME ${formatTime(state.raceTime)}`);
    setText("hud-last", `LAST ${formatTime(state.lastLap)}`);
    setText("hud-best", `BEST ${formatTime(state.bestLap)}`);
    setText("hud-checkpoint", `CHECKPOINT ${state.checkpoints}/${state.checkpointTotal}`);
    if (el["hud-pos"] && lastText.pos !== state.position) {
      lastText.pos = state.position;
      el["hud-pos"].innerHTML = `${state.position}<span id="hud-pos-total">/${state.fieldSize}</span>`;
    }
    setText("speed-value", `${Math.round(state.speedKmh)}`);
    if (el["speed-bar-fill"]) {
      el["speed-bar-fill"].style.width = `${Math.round(state.speedRatio * 100)}%`;
    }
  }

  function showMessage(main, sub = "") {
    setText("message", main);
    setText("submessage", sub);
  }

  function clearMessage() {
    setText("message", "");
    setText("submessage", "");
  }

  // The minimap: the whole circuit outline, a start tick, one dot per
  // car and a bright ring on the player.
  function drawMinimap(track, cars, playerCar) {
    const ctx = minimapCtx;
    if (!ctx) return;
    const W = 200, H = 148, pad = 12;
    const sx = (W - pad * 2) / track.WORLD_W;
    const sy = (H - pad * 2) / track.WORLD_H;
    const s = Math.min(sx, sy);
    const ox = (W - track.WORLD_W * s) / 2;
    const oy = (H - track.WORLD_H * s) / 2;
    ctx.clearRect(0, 0, W, H);
    ctx.beginPath();
    track.samples.forEach((p, i) => {
      const x = ox + p.x * s, y = oy + p.y * s;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = "rgba(0,229,255,0.85)";
    ctx.lineWidth = 3;
    ctx.stroke();
    const start = track.pointAt(0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ox + start.x * s - 3, oy + start.y * s - 3, 6, 6);
    for (const car of cars) {
      const x = ox + car.x * s, y = oy + car.y * s;
      ctx.fillStyle = car.color;
      ctx.beginPath();
      ctx.arc(x, y, car === playerCar ? 4.4 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (car === playerCar) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
  }

  // rows: [{ pos, name, color, timeText, isPlayer }]
  function showResults(rows, playerPos) {
    el["results-title"].textContent = `FINISH — ${ordinal(playerPos)} PLACE`;
    el["results-rows"].innerHTML = rows.map((r) => `
      <div class="results-row${r.isPlayer ? " you" : ""}">
        <span class="pos">${r.pos}</span>
        <span class="dot" style="background:${r.color}"></span>
        <span class="name">${r.name}${r.isPlayer ? " (YOU)" : ""}</span>
        <span class="time">${r.timeText}</span>
      </div>`).join("");
    el["results"].classList.remove("hidden");
  }

  function hideResults() {
    el["results"].classList.add("hidden");
  }

  return { init, update, showMessage, clearMessage, drawMinimap, showResults, hideResults, formatTime, ordinal };
})();
