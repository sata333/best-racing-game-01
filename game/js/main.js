// main.js — Neon Dusk GP: race state machine, input, camera, car-to-car
// contact, tyre marks and drift smoke, the frame loop, and the small
// window.__race staging hook the screenshot session uses.
//
// Phases: "ready" (title card) -> "countdown" (3-2-1-GO) -> "racing"
// -> "finished" (results board). Three laps, six cars, three
// checkpoints a lap on the Sunset Serpent circuit.

const TOTAL_LAPS = 3;
const PLAYER_SPEC = { name: "YOU", color: "#00c8e0", accent: "#ffffff", isPlayer: true, skill: 1, aggression: 0.6 };

const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");

let viewW = 1280;
let viewH = 800;

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resizeCanvas);
resizeCanvas();

// ---------------- input ----------------

const keysDown = new Set();
const touchState = { left: false, right: false, gas: false, brake: false, drift: false };

window.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
  keysDown.add(e.key.toLowerCase());
  RaceAudio.ensure();
  if (e.key === "Enter") advancePhase();
  if (e.key.toLowerCase() === "m") RaceAudio.toggleMute();
  if (e.key.toLowerCase() === "r" && race.phase === "finished") startRace();
});
window.addEventListener("keyup", (e) => keysDown.delete(e.key.toLowerCase()));
canvas.addEventListener("pointerdown", () => { RaceAudio.ensure(); advancePhase(); });

function bindTouchButton(id, prop) {
  const node = document.getElementById(id);
  if (!node) return;
  const on = (e) => { e.preventDefault(); RaceAudio.ensure(); touchState[prop] = true; node.classList.add("active"); };
  const off = (e) => { e.preventDefault(); touchState[prop] = false; node.classList.remove("active"); };
  node.addEventListener("pointerdown", on);
  node.addEventListener("pointerup", off);
  node.addEventListener("pointerleave", off);
  node.addEventListener("pointercancel", off);
}
bindTouchButton("btn-left", "left");
bindTouchButton("btn-right", "right");
bindTouchButton("btn-gas", "gas");
bindTouchButton("btn-brake", "brake");
bindTouchButton("btn-drift", "drift");
document.getElementById("touch-controls").addEventListener("pointerdown", () => {
  if (race.phase === "ready" || race.phase === "finished") advancePhase();
});

function playerControl() {
  const up = keysDown.has("arrowup") || keysDown.has("w") || touchState.gas;
  const down = keysDown.has("arrowdown") || keysDown.has("s") || touchState.brake;
  const left = keysDown.has("arrowleft") || keysDown.has("a") || touchState.left;
  const right = keysDown.has("arrowright") || keysDown.has("d") || touchState.right;
  return {
    throttle: up ? 1 : 0,
    brake: down ? 1 : 0,
    steer: (left ? -1 : 0) + (right ? 1 : 0),
    handbrake: keysDown.has(" ") || keysDown.has("shift") || touchState.drift,
  };
}

// ---------------- race state ----------------

const race = {
  phase: "ready",
  cars: [],
  player: null,
  time: 0,
  countdownT: 0,
  lastCount: 4,
  frozen: false,
  messageT: 0,
};

const tyreMarks = []; // {x1,y1,x2,y2,alpha}
const particles = []; // {x,y,vx,vy,life,maxLife,size,kind}

function buildField() {
  const player = createRaceCar(PLAYER_SPEC);
  const rivals = OpponentDrivers.ROSTER.map((r) => createRaceCar(r));
  race.player = player;
  race.cars = [...rivals, player]; // player starts at the back: slot 5
  race.cars.forEach((car, i) => {
    const pose = NeonTrack.gridPose(i);
    car.x = pose.x; car.y = pose.y; car.angle = pose.angle;
    car.vx = 0; car.vy = 0;
    car.seg = NeonTrack.nearestIndex(car.x, car.y, null);
    const along = NeonTrack.samples[car.seg].dist;
    car.lapDist = along;
    car.prevLapDist = along;
    car.totalDist = along - NeonTrack.length; // grid sits behind the line
    car.lap = 1;
    car.checkpoints = 0;
    car.lapStartTime = 0;
    car.startedRace = false;
    car.raceAge = 0;
    car.finishTime = null;
    car.lastLapTime = null;
    car.bestLapTime = null;
  });
}

function startRace() {
  buildField();
  race.time = 0;
  race.countdownT = 3.6;
  race.lastCount = 4;
  race.phase = "countdown";
  tyreMarks.length = 0;
  particles.length = 0;
  RaceHud.hideResults();
  RaceHud.clearMessage();
}

function advancePhase() {
  if (race.phase === "ready") startRace();
  else if (race.phase === "finished") startRace();
}

function currentPositions() {
  const ranked = [...race.cars].sort((a, b) => {
    const af = a.finishTime !== null, bf = b.finishTime !== null;
    if (af && bf) return a.finishTime - b.finishTime;
    if (af) return -1;
    if (bf) return 1;
    return b.totalDist - a.totalDist;
  });
  return ranked;
}

function playerPosition() {
  return currentPositions().indexOf(race.player) + 1;
}

// ---------------- effects ----------------

function leaveTyreMarks(car, dt) {
  if (!car.drifting && Math.abs(carLateralSpeed(car)) < 34) return;
  if (Math.abs(carForwardSpeed(car)) < 60) return;
  const back = -CAR_LENGTH / 2 + 5;
  const side = CAR_WIDTH / 2 - 2;
  const cos = Math.cos(car.angle), sin = Math.sin(car.angle);
  for (const s of [-1, 1]) {
    const wx = car.x + cos * back - sin * side * s;
    const wy = car.y + sin * back + cos * side * s;
    const prev = car.markPrev && car.markPrev[s + 1];
    if (prev) {
      tyreMarks.push({ x1: prev.x, y1: prev.y, x2: wx, y2: wy, alpha: 0.42 });
      if (tyreMarks.length > 1100) tyreMarks.splice(0, tyreMarks.length - 1100);
    }
    car.markPrev = car.markPrev || {};
    car.markPrev[s + 1] = { x: wx, y: wy };
  }
  void dt;
}

function spawnParticles(car, dt) {
  const vf = carForwardSpeed(car);
  if (car.drifting && Math.random() < 0.75) {
    particles.push({
      x: car.x - Math.cos(car.angle) * 16 + (Math.random() - 0.5) * 14,
      y: car.y - Math.sin(car.angle) * 16 + (Math.random() - 0.5) * 14,
      vx: -car.vx * 0.12 + (Math.random() - 0.5) * 22,
      vy: -car.vy * 0.12 + (Math.random() - 0.5) * 22,
      life: 0, maxLife: 0.55 + Math.random() * 0.4, size: 7 + Math.random() * 11, kind: "smoke",
    });
  }
  if (car.offTrack && Math.abs(vf) > 120 && Math.random() < 0.6) {
    particles.push({
      x: car.x + (Math.random() - 0.5) * 18,
      y: car.y + (Math.random() - 0.5) * 18,
      vx: (Math.random() - 0.5) * 40, vy: (Math.random() - 0.5) * 40,
      life: 0, maxLife: 0.4 + Math.random() * 0.3, size: 4 + Math.random() * 6, kind: "dust",
    });
  }
  void dt;
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.life >= p.maxLife) particles.splice(i, 1);
  }
}

// ---------------- contact ----------------

function resolveCarContact() {
  const cars = race.cars;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const minD = 30;
      if (d > 0.01 && d < minD) {
        const push = (minD - d) / 2;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const relVx = b.vx - a.vx, relVy = b.vy - a.vy;
        const relN = relVx * nx + relVy * ny;
        if (relN < 0) {
          const impulse = -relN * 0.55;
          a.vx -= nx * impulse; a.vy -= ny * impulse;
          b.vx += nx * impulse; b.vy += ny * impulse;
        }
      }
    }
  }
}

// ---------------- update ----------------

function handleRaceEvents(events) {
  for (const ev of events) {
    if (ev.car !== race.player) continue;
    if (ev.type === "lap") {
      if (race.player.lap === TOTAL_LAPS) {
        RaceHud.showMessage("FINAL LAP!", `Last lap ${RaceHud.formatTime(ev.lapTime)}`);
        race.messageT = 2.2;
        RaceAudio.checkpointChime();
      } else if (race.player.lap <= TOTAL_LAPS) {
        RaceHud.showMessage(`LAP ${race.player.lap}`, `Lap time ${RaceHud.formatTime(ev.lapTime)}`);
        race.messageT = 1.8;
        RaceAudio.checkpointChime();
      }
    } else if (ev.type === "missed") {
      RaceHud.showMessage("CHECKPOINT MISSED", "The lap does not count — hit every gate");
      race.messageT = 2.4;
    } else if (ev.type === "finish") {
      finishRace();
    }
  }
}

function finishRace() {
  race.phase = "finished";
  RaceAudio.finishJingle();
  const ranked = currentPositions();
  const rows = ranked.map((car, i) => ({
    pos: i + 1,
    name: car.name,
    color: car.color,
    isPlayer: car.isPlayer,
    timeText: car.finishTime !== null
      ? RaceHud.formatTime(car.finishTime)
      : `${Math.max(0, Math.round((race.player.totalDist - car.totalDist) / 22))}m behind`,
  }));
  // The results board carries the headline itself; a giant FINISH
  // behind the panel would just fight it for attention.
  RaceHud.clearMessage();
  RaceHud.showResults(rows, playerPosition());
}

function updateRace(dt) {
  const events = [];
  const control = playerControl();
  for (const car of race.cars) {
    car.raceAge += dt;
    const c = car.isPlayer
      ? control
      : OpponentDrivers.think(car, NeonTrack, race.player, race.cars, dt);
    const beforeCheckpoints = car.checkpoints;
    updateCarPhysics(car, c, dt, NeonTrack);
    updateCarProgress(car, NeonTrack, race.time, TOTAL_LAPS, events);
    if (car.isPlayer && car.checkpoints > beforeCheckpoints && car.checkpoints < NeonTrack.CHECKPOINT_COUNT) {
      RaceAudio.checkpointChime();
    }
    leaveTyreMarks(car, dt);
    spawnParticles(car, dt);
  }
  resolveCarContact();
  handleRaceEvents(events);
  updateParticles(dt);
  const p = race.player;
  RaceAudio.updateEngine(
    Math.min(1, Math.abs(carForwardSpeed(p)) / 640),
    Math.min(1, Math.abs(carLateralSpeed(p)) / 130),
    p.offTrack,
    race.phase === "racing" || race.phase === "countdown",
  );
}

function updateCountdown(dt) {
  race.countdownT -= dt;
  const count = Math.ceil(race.countdownT - 0.6);
  if (count !== race.lastCount) {
    race.lastCount = count;
    if (count > 0) RaceAudio.countdownBeep(false);
    else RaceAudio.countdownBeep(true);
  }
  if (race.countdownT <= 0.6) {
    if (race.countdownT > 0) {
      RaceHud.showMessage("GO!", "Arrows / WASD to drive — SPACE to drift");
    }
    race.phase = "racing";
    race.time = 0;
    for (const car of race.cars) car.lapStartTime = 0;
    race.messageT = 1.1;
  } else {
    RaceHud.showMessage(String(Math.max(1, count)), "Neon Dusk GP — 3 laps of the Sunset Serpent");
  }
  // Revving on the grid: wheels stay put, particles stay calm.
  for (const car of race.cars) {
    car.seg = NeonTrack.nearestIndex(car.x, car.y, car.seg);
  }
}

// ---------------- drawing ----------------

function cameraFor(car) {
  const vf = carForwardSpeed(car);
  const look = Math.min(120, Math.abs(vf) * 0.22);
  const cx = car.x + Math.cos(car.angle) * look * Math.sign(vf || 1);
  const cy = car.y + Math.sin(car.angle) * look * Math.sign(vf || 1);
  const speedRatio = Math.min(1, Math.abs(vf) / 640);
  const scale = 1.12 - speedRatio * 0.16;
  return { x: cx, y: cy, scale };
}

function drawScene() {
  const cam = cameraFor(race.player);
  const view = NeonTrack.drawWorld(ctx, cam.x, cam.y, viewW, viewH, cam.scale);
  ctx.save();
  ctx.scale(view.scale, view.scale);
  ctx.translate(-view.sx, -view.sy);

  // Tyre marks live on the asphalt, under the cars.
  ctx.lineCap = "round";
  for (const m of tyreMarks) {
    ctx.strokeStyle = `rgba(12,10,16,${m.alpha})`;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(m.x1, m.y1);
    ctx.lineTo(m.x2, m.y2);
    ctx.stroke();
  }
  // Drift smoke and off-track dust.
  for (const p of particles) {
    const t = p.life / p.maxLife;
    ctx.fillStyle = p.kind === "smoke"
      ? `rgba(210,205,230,${0.30 * (1 - t)})`
      : `rgba(196,150,90,${0.4 * (1 - t)})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * (0.6 + t), 0, Math.PI * 2);
    ctx.fill();
  }
  // Cars, far ones first so the player draws on top.
  const sorted = [...race.cars].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
  for (const car of sorted) drawRaceCar(ctx, car, car.isPlayer);
  ctx.restore();
}

function refreshHud() {
  const p = race.player;
  RaceHud.update({
    lap: p.lap,
    totalLaps: TOTAL_LAPS,
    raceTime: race.time,
    lastLap: p.lastLapTime,
    bestLap: p.bestLapTime,
    checkpoints: p.checkpoints,
    checkpointTotal: NeonTrack.CHECKPOINT_COUNT,
    position: playerPosition(),
    fieldSize: race.cars.length,
    speedKmh: carSpeedKmh(p),
    speedRatio: Math.min(1, Math.abs(carForwardSpeed(p)) / 640),
  });
  RaceHud.drawMinimap(NeonTrack, race.cars, p);
}

// ---------------- frame loop ----------------

let lastTimestamp = 0;
function frame(timestamp) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.033, (timestamp - lastTimestamp) / 1000 || 0.016);
  lastTimestamp = timestamp;
  if (race.frozen) { drawScene(); return; }

  if (race.phase === "countdown") {
    updateCountdown(dt);
  } else if (race.phase === "racing") {
    race.time += dt;
    updateRace(dt);
  } else if (race.phase === "finished") {
    updateParticles(dt);
    // Let the field roll on for a living backdrop.
    const events = [];
    for (const car of race.cars) {
      if (car.isPlayer) continue;
      const c = OpponentDrivers.think(car, NeonTrack, race.player, race.cars, dt);
      updateCarPhysics(car, c, dt, NeonTrack);
      updateCarProgress(car, NeonTrack, race.time, TOTAL_LAPS, events);
    }
    resolveCarContact();
  }

  if (race.messageT > 0) {
    race.messageT -= dt;
    if (race.messageT <= 0 && race.phase !== "countdown") RaceHud.clearMessage();
  }
  if (race.phase === "ready") {
    RaceHud.showMessage("NEON DUSK GP", "Press ENTER or tap — arrows / WASD drive, SPACE drifts, M mutes");
  }
  drawScene();
  refreshHud();
}

// ---------------- boot + screenshot staging hook ----------------

RaceHud.init();
buildField();
requestAnimationFrame(frame);

// The staging hook lets a screenshot session pose the game: it only
// rearranges the same state the game itself uses, then freezes time.
function stagePose(car, dist, lateral, speed, angleOffset = 0) {
  const pose = NeonTrack.pointAt(dist);
  const px = Math.cos(pose.angle + Math.PI / 2);
  const py = Math.sin(pose.angle + Math.PI / 2);
  car.x = pose.x + px * lateral;
  car.y = pose.y + py * lateral;
  car.angle = pose.angle + angleOffset;
  car.vx = Math.cos(car.angle) * speed;
  car.vy = Math.sin(car.angle) * speed;
  car.seg = pose.index;
  car.lapDist = pose.dist !== undefined ? pose.dist : NeonTrack.samples[pose.index].dist;
  car.prevLapDist = car.lapDist;
  car.totalDist = dist;
  car.markPrev = undefined;
}

window.__race = {
  state() {
    return {
      phase: race.phase,
      time: race.time,
      player: {
        lap: race.player.lap, pos: playerPosition(),
        speedKmh: Math.round(carSpeedKmh(race.player)),
        checkpoints: race.player.checkpoints,
      },
    };
  },
  freeze(on = true) { race.frozen = on; },
  stage(name) {
    startRace();
    race.frozen = true;
    const L = NeonTrack.length;
    if (name === "grid") {
      race.phase = "countdown";
      race.countdownT = 3.3;
      race.lastCount = 4;
      RaceHud.showMessage("3", "Neon Dusk GP — 3 laps of the Sunset Serpent");
    } else if (name === "race") {
      race.phase = "racing";
      race.time = 31.6;
      // Lap 2, threading the S-curves, running 3rd of 6.
      stagePose(race.player, L * 0.55, -14, 415);
      race.player.lap = 2;
      race.player.totalDist = L + L * 0.55;
      race.player.checkpoints = 1;
      race.player.lastLapTime = 26.4;
      race.player.bestLapTime = 25.8;
      race.player.lapStartTime = 5.2;
      const gaps = [150, 340, -240, -520, -910]; // two ahead, three behind
      race.cars.filter((c) => !c.isPlayer).forEach((car, i) => {
        stagePose(car, L + L * 0.55 + gaps[i], (i % 2 === 0 ? 18 : -20), 400);
        car.lap = 2;
        car.checkpoints = 1;
      });
      RaceHud.clearMessage();
    } else if (name === "drift") {
      race.phase = "racing";
      race.time = 38.5;
      const hairpin = NeonTrack.nearestIndex(470, 690, null);
      const dist = NeonTrack.samples[hairpin].dist;
      stagePose(race.player, dist, 6, 285, 0.85);
      race.player.drifting = true;
      // Lay twin arcs of tyre marks behind the sliding car, one per
      // rear wheel, darkening as the slide bites.
      for (let k = 34; k > 0; k--) {
        const backPose = NeonTrack.pointAt(dist - k * 7);
        const a = backPose.angle + 0.85 * (k / 34);
        for (const sideOff of [-9, 9]) {
          const px = Math.cos(a + Math.PI / 2), py = Math.sin(a + Math.PI / 2);
          const prevPose = NeonTrack.pointAt(dist - (k - 1) * 7);
          tyreMarks.push({
            x1: backPose.x + px * sideOff, y1: backPose.y + py * sideOff,
            x2: prevPose.x + px * sideOff, y2: prevPose.y + py * sideOff,
            alpha: 0.5,
          });
        }
      }
      for (let k = 0; k < 22; k++) {
        particles.push({
          x: race.player.x - Math.cos(race.player.angle) * 18 + (Math.random() - 0.5) * 34,
          y: race.player.y - Math.sin(race.player.angle) * 18 + (Math.random() - 0.5) * 34,
          vx: 0, vy: 0, life: Math.random() * 0.35, maxLife: 1.0, size: 11 + Math.random() * 15, kind: "smoke",
        });
      }
      const others = race.cars.filter((c) => !c.isPlayer);
      stagePose(others[0], dist - 210, -16, 300);
      stagePose(others[1], dist + 330, 12, 310);
      others.forEach((car) => { car.lap = 2; });
      race.player.lap = 2;
      race.player.checkpoints = 2;
      race.player.lastLapTime = 26.1;
      race.player.bestLapTime = 25.8;
      RaceHud.clearMessage();
    } else if (name === "finish") {
      race.phase = "racing";
      race.time = 79.1;
      stagePose(race.player, L * 3 - 30, 0, 470);
      race.player.lap = 3;
      race.player.totalDist = L * 3 - 30;
      race.player.checkpoints = 3;
      race.player.lastLapTime = 26.3;
      race.player.bestLapTime = 25.8;
      const others = race.cars.filter((c) => !c.isPlayer);
      const gaps = [-1500, -420, 240, -2600, -3900];
      others.forEach((car, i) => {
        stagePose(car, L * 3 - 30 + gaps[i], (i % 2 === 0 ? 16 : -18), 430);
        car.lap = 3;
        car.checkpoints = 3;
        if (gaps[i] > 0) car.finishTime = 77.9; // Vera beat us home
      });
      RaceHud.showMessage("FINAL LAP!", "The finish line is right there");
    } else if (name === "results") {
      race.phase = "finished";
      race.time = 79.4;
      stagePose(race.player, L * 3 + 120, 0, 260);
      race.player.lap = 4;
      race.player.finishTime = 79.4;
      race.player.lastLapTime = 26.3;
      race.player.bestLapTime = 25.8;
      const others = race.cars.filter((c) => !c.isPlayer);
      const times = [77.8, 81.2, 84.6, 88.9, null];
      others.forEach((car, i) => {
        stagePose(car, L * 3 - 500 - i * 700, (i % 2 === 0 ? 15 : -15), 380);
        car.lap = 3;
        car.finishTime = times[i];
      });
      finishRace();
      race.phase = "finished";
    }
    drawScene();
    refreshHud();
  },
};
