// track.js — the Sunset Serpent circuit: spline geometry, distance
// queries, checkpoints and the pre-rendered dusk scene.
//
// The circuit is a closed Catmull-Rom spline through hand-placed
// control points: a long bottom straight, a sweeping climb on the
// right, S-curves across the top and a tight hairpin on the left.
// Everything is sampled once into a dense polyline so physics and AI
// can ask "where is the road?" with cheap table lookups.

const NeonTrack = (() => {
  const WORLD_W = 2800;
  const WORLD_H = 2000;
  const ROAD_HALF = 64; // half the road width, in world pixels

  // Clockwise loop. The spline origin (and so the start/finish line)
  // sits mid-way along the bottom straight, in front of the grandstand,
  // so the grid forms up on the straight rather than round a corner.
  const CONTROL_POINTS = [
    { x: 1150, y: 1660 }, // 0  start / finish, bottom straight
    { x: 1900, y: 1620 }, // 1  straight continues
    { x: 2380, y: 1420 }, // 2  sweeping climb
    { x: 2330, y: 1030 }, // 3  right wall
    { x: 2540, y: 720 },  // 4  right kink
    { x: 2280, y: 430 },  // 5  top-right shoulder
    { x: 1760, y: 350 },  // 6  top straight
    { x: 1500, y: 610 },  // 7  S-curves: dive
    { x: 1240, y: 360 },  // 8  S-curves: crest
    { x: 940, y: 300 },   // 9  top-left run
    { x: 610, y: 430 },   // 10 hairpin entry
    { x: 440, y: 660 },   // 11 hairpin apex (tight)
    { x: 640, y: 900 },   // 12 hairpin exit
    { x: 480, y: 1180 },  // 13 left descent
    { x: 330, y: 1400 },  // 14 bottom-left corner
    { x: 420, y: 1600 },  // 15 run back onto the straight
  ];

  const CHECKPOINT_FRACTIONS = [0.25, 0.5, 0.75];

  let samples = [];       // {x, y, angle, dist, curv}
  let trackLength = 0;
  let sceneCanvas = null; // pre-rendered world, drawn once

  function catmullRomPoint(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return {
      x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    };
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function buildSamples() {
    const raw = [];
    const n = CONTROL_POINTS.length;
    for (let i = 0; i < n; i++) {
      const p0 = CONTROL_POINTS[(i + n - 1) % n];
      const p1 = CONTROL_POINTS[i];
      const p2 = CONTROL_POINTS[(i + 1) % n];
      const p3 = CONTROL_POINTS[(i + 2) % n];
      const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const steps = Math.max(10, Math.round(segLen / 9));
      for (let s = 0; s < steps; s++) raw.push(catmullRomPoint(p0, p1, p2, p3, s / steps));
    }
    // Cumulative distance and heading per sample.
    samples = raw.map((p, i) => {
      const prev = raw[(i + raw.length - 1) % raw.length];
      const next = raw[(i + 1) % raw.length];
      return {
        x: p.x, y: p.y,
        angle: Math.atan2(next.y - prev.y, next.x - prev.x),
        dist: 0, curv: 0,
      };
    });
    let acc = 0;
    for (let i = 0; i < samples.length; i++) {
      const next = samples[(i + 1) % samples.length];
      acc += Math.hypot(next.x - samples[i].x, next.y - samples[i].y);
      if (i + 1 < samples.length) samples[i + 1].dist = acc;
    }
    trackLength = acc;
    // Curvature: heading change per metre, lightly smoothed.
    const rawCurv = samples.map((s, i) => {
      const prev = samples[(i + samples.length - 1) % samples.length];
      const next = samples[(i + 1) % samples.length];
      const step = Math.max(6, (next.dist - prev.dist + trackLength) % trackLength);
      return wrapAngle(next.angle - prev.angle) / step;
    });
    for (let i = 0; i < samples.length; i++) {
      let sum = 0;
      for (let k = -3; k <= 3; k++) sum += rawCurv[(i + k + samples.length) % samples.length];
      samples[i].curv = sum / 7;
    }
  }

  // Nearest sample to (x, y). With a hint, searches a window around it
  // (fast path used every frame); without one, scans the whole loop.
  function nearestIndex(x, y, hint) {
    const n = samples.length;
    if (hint === undefined || hint === null) {
      let best = 0, bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const dx = samples[i].x - x, dy = samples[i].y - y;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    }
    let best = hint, bestD = Infinity;
    for (let k = -70; k <= 70; k++) {
      const i = (hint + k + n) % n;
      const dx = samples[i].x - x, dy = samples[i].y - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function distanceFromCenter(x, y, idx) {
    const s = samples[idx];
    return Math.hypot(x - s.x, y - s.y);
  }

  // Interpolated pose at an absolute distance along the loop.
  function pointAt(dist) {
    let d = ((dist % trackLength) + trackLength) % trackLength;
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (samples[mid].dist <= d) lo = mid; else hi = mid - 1;
    }
    const a = samples[lo];
    const b = samples[(lo + 1) % samples.length];
    const segLen = ((b.dist - a.dist) + trackLength) % trackLength || 1;
    const t = Math.min(1, Math.max(0, (d - a.dist) / segLen));
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: a.angle + wrapAngle(b.angle - a.angle) * t,
      curv: a.curv + (b.curv - a.curv) * t,
      index: lo,
    };
  }

  // Where a car sits on the starting grid: rows behind the start line,
  // two columns, alternating sides.
  function gridPose(slot) {
    const row = Math.floor(slot / 2);
    const col = slot % 2;
    const back = 70 + row * 58;
    const base = pointAt(-back);
    const side = col === 0 ? -1 : 1;
    const off = side * (ROAD_HALF * 0.45);
    return {
      x: base.x + Math.cos(base.angle + Math.PI / 2) * off,
      y: base.y + Math.sin(base.angle + Math.PI / 2) * off,
      angle: base.angle,
    };
  }

  function checkpointDist(k) {
    return CHECKPOINT_FRACTIONS[k] * trackLength;
  }

  // ---------------- pre-rendered scene ----------------

  function tracePath(ctx) {
    ctx.beginPath();
    samples.forEach((s, i) => {
      if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();
  }

  function drawGround(ctx) {
    const grad = ctx.createLinearGradient(0, 0, WORLD_W * 0.4, WORLD_H);
    grad.addColorStop(0, "#1b0f38");
    grad.addColorStop(0.55, "#2a1247");
    grad.addColorStop(1, "#3d1540");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
    // Distant city-light speckles, deterministic so both runs match.
    let seed = 1234567;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 900; i++) {
      const x = rand() * WORLD_W, y = rand() * WORLD_H;
      const r = rand() * 1.8 + 0.4;
      ctx.fillStyle = rand() > 0.5 ? "rgba(255,190,120,0.35)" : "rgba(140,220,255,0.30)";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Infield lake and park patches give the silhouette landmarks.
    ctx.fillStyle = "rgba(10, 40, 70, 0.85)";
    ctx.beginPath();
    ctx.ellipse(1450, 1150, 330, 210, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,229,255,0.25)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "rgba(24, 60, 34, 0.8)";
    ctx.beginPath();
    ctx.ellipse(1050, 900, 260, 170, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(1950, 950, 200, 300, 0.15, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawGrandstand(ctx) {
    // A dotted crowd block beside the start straight.
    const gx = 700, gy = 1760, gw = 900, gh = 110;
    ctx.fillStyle = "#241239";
    ctx.fillRect(gx, gy, gw, gh);
    ctx.strokeStyle = "rgba(255,93,162,0.7)";
    ctx.lineWidth = 3;
    ctx.strokeRect(gx, gy, gw, gh);
    let seed = 987654;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const dots = ["#ffd166", "#ff5da2", "#00e5ff", "#f4ecff", "#ffb347"];
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = dots[Math.floor(rand() * dots.length)];
      ctx.fillRect(gx + 6 + rand() * (gw - 12), gy + 6 + rand() * (gh - 12), 3.4, 3.4);
    }
    ctx.fillStyle = "#ffd166";
    ctx.font = "800 44px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("NEON DUSK GRAND PRIX", gx + gw / 2, gy + gh + 58);
  }

  function drawRoad(ctx) {
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    // Neon under-glow rim.
    ctx.save();
    ctx.shadowColor = "rgba(0,229,255,0.9)";
    ctx.shadowBlur = 34;
    ctx.strokeStyle = "rgba(0,229,255,0.55)";
    ctx.lineWidth = ROAD_HALF * 2 + 22;
    tracePath(ctx);
    ctx.stroke();
    ctx.restore();
    // Kerbs: alternating red / white dashes under the asphalt edge.
    ctx.strokeStyle = "#d8342c";
    ctx.lineWidth = ROAD_HALF * 2 + 12;
    ctx.setLineDash([30, 30]);
    ctx.lineDashOffset = 0;
    tracePath(ctx);
    ctx.stroke();
    ctx.strokeStyle = "#f2ede4";
    ctx.lineDashOffset = 30;
    tracePath(ctx);
    ctx.stroke();
    ctx.setLineDash([]);
    // Asphalt.
    ctx.strokeStyle = "#2e2c38";
    ctx.lineWidth = ROAD_HALF * 2;
    tracePath(ctx);
    ctx.stroke();
    // Worn darker racing band and a faint centre dashes line.
    ctx.strokeStyle = "rgba(0,0,0,0.18)";
    ctx.lineWidth = ROAD_HALF * 1.15;
    tracePath(ctx);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.20)";
    ctx.lineWidth = 3;
    ctx.setLineDash([26, 34]);
    tracePath(ctx);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawStartLine(ctx) {
    const p = pointAt(0);
    const px = Math.cos(p.angle + Math.PI / 2);
    const py = Math.sin(p.angle + Math.PI / 2);
    const fx = Math.cos(p.angle), fy = Math.sin(p.angle);
    const rows = 2, cols = 8, cell = (ROAD_HALF * 2) / cols, depth = 13;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const along = -ROAD_HALF + c * cell;
        const cx = p.x + px * along + fx * (r * depth);
        const cy = p.y + py * along + fy * (r * depth);
        ctx.save();
        ctx.translate(cx + px * cell / 2, cy + py * cell / 2);
        ctx.rotate(p.angle);
        ctx.fillStyle = (r + c) % 2 === 0 ? "#f5f2ea" : "#14121c";
        ctx.fillRect(0, -cell / 2, depth, cell);
        ctx.restore();
      }
    }
    // Grid slot boxes behind the line.
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 2;
    for (let slot = 0; slot < 6; slot++) {
      const g = gridPose(slot);
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.angle);
      ctx.strokeRect(-21, -13, 42, 26);
      ctx.restore();
    }
  }

  function drawCheckpointGates(ctx) {
    for (let k = 0; k < CHECKPOINT_FRACTIONS.length; k++) {
      const p = pointAt(checkpointDist(k));
      const px = Math.cos(p.angle + Math.PI / 2);
      const py = Math.sin(p.angle + Math.PI / 2);
      ctx.strokeStyle = "rgba(255,179,71,0.55)";
      ctx.lineWidth = 5;
      ctx.setLineDash([14, 10]);
      ctx.beginPath();
      ctx.moveTo(p.x - px * ROAD_HALF, p.y - py * ROAD_HALF);
      ctx.lineTo(p.x + px * ROAD_HALF, p.y + py * ROAD_HALF);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function drawCornerChevrons(ctx) {
    ctx.fillStyle = "rgba(255,255,255,0.13)";
    ctx.font = "800 40px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 40; i < samples.length; i += 40) {
      const s = samples[i];
      if (Math.abs(s.curv) < 0.0016) continue;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.fillText(">>", 0, 0);
      ctx.restore();
    }
  }

  function buildScene() {
    sceneCanvas = document.createElement("canvas");
    sceneCanvas.width = WORLD_W;
    sceneCanvas.height = WORLD_H;
    const ctx = sceneCanvas.getContext("2d");
    drawGround(ctx);
    drawGrandstand(ctx);
    drawRoad(ctx);
    drawCheckpointGates(ctx);
    drawCornerChevrons(ctx);
    drawStartLine(ctx);
  }

  // Blit the visible slice of the pre-rendered world.
  function drawWorld(ctx, camX, camY, viewW, viewH, scale) {
    const srcW = viewW / scale;
    const srcH = viewH / scale;
    const sx = Math.min(Math.max(camX - srcW / 2, 0), Math.max(0, WORLD_W - srcW));
    const sy = Math.min(Math.max(camY - srcH / 2, 0), Math.max(0, WORLD_H - srcH));
    ctx.drawImage(sceneCanvas, sx, sy, srcW, srcH, 0, 0, viewW, viewH);
    return { sx, sy, scale };
  }

  buildSamples();
  buildScene();

  return {
    WORLD_W, WORLD_H, ROAD_HALF,
    samples,
    get length() { return trackLength; },
    nearestIndex, distanceFromCenter, pointAt, gridPose,
    checkpointDist, CHECKPOINT_COUNT: CHECKPOINT_FRACTIONS.length,
    drawWorld,
  };
})();
