// car.js — one race car: arcade physics with a real drift model, and
// the top-down painter that gives every car its own silhouette.
//
// Physics works in the car's own frame: forward velocity is kept or
// bled by throttle, brake and drag; lateral velocity is eaten by tyre
// grip. Hold the handbrake (or steer hard at speed) and grip drops —
// the nose points one way while the car slides another. That gap is
// the drift, and the game draws it.

const CAR_LENGTH = 44;
const CAR_WIDTH = 24;

function createRaceCar(spec) {
  return {
    name: spec.name,
    color: spec.color,
    accent: spec.accent,
    isPlayer: !!spec.isPlayer,
    // pose and motion
    x: 0, y: 0, angle: 0,
    vx: 0, vy: 0,
    steerVis: 0,
    drifting: false,
    offTrack: false,
    // race bookkeeping
    seg: 0,
    lapDist: 0,        // distance into the current lap
    totalDist: 0,      // distance since the start (monotonic-ish)
    lap: 1,
    checkpoints: 0,    // checkpoints banked this lap
    lapStartTime: 0,
    startedRace: false,
    raceAge: 0,
    lastLapTime: null,
    bestLapTime: null,
    finishTime: null,
    // per-car tuning
    skill: spec.skill ?? 1,
    aggression: spec.aggression ?? 0.5,
  };
}

function carForwardSpeed(car) {
  return car.vx * Math.cos(car.angle) + car.vy * Math.sin(car.angle);
}

function carLateralSpeed(car) {
  return -car.vx * Math.sin(car.angle) + car.vy * Math.cos(car.angle);
}

function carSpeedKmh(car) {
  return Math.abs(carForwardSpeed(car)) * 0.36;
}

// control: { throttle 0..1, brake 0..1, steer -1..1, handbrake bool }
function updateCarPhysics(car, control, dt, track) {
  const fx = Math.cos(car.angle), fy = Math.sin(car.angle);
  const rx = -fy, ry = fx;
  let vf = car.vx * fx + car.vy * fy;
  let vl = car.vx * rx + car.vy * ry;

  const MAX_SPEED = 640;
  const ACCEL = 400;
  const BRAKE = 760;

  if (control.throttle > 0) vf += ACCEL * control.throttle * dt * (1 - Math.max(0, vf) / (MAX_SPEED * 1.12));
  if (control.brake > 0) {
    if (vf > 12) vf -= BRAKE * control.brake * dt;
    else vf = Math.max(-150, vf - 260 * control.brake * dt); // reverse
  }

  // Where is the road under this car?
  car.seg = track.nearestIndex(car.x, car.y, car.seg);
  const offDist = track.distanceFromCenter(car.x, car.y, car.seg);
  car.offTrack = offDist > track.ROAD_HALF + 2;

  // Drag and rolling resistance; rough ground bites much harder.
  const dragK = car.offTrack ? 1.15 : 0.22;
  vf -= vf * dragK * dt;
  vl -= vl * (car.offTrack ? 2.4 : 0.4) * dt;
  if (car.offTrack) vf = Math.min(vf, 235);

  // Steering: authority grows with speed, fades at the very top end.
  const speedFactor = Math.max(-1, Math.min(1, vf / 130));
  const topEndFade = 1 - 0.35 * Math.min(1, Math.abs(vf) / MAX_SPEED);
  const wantsDrift = control.handbrake && Math.abs(vf) > 130;
  const turnRate = (wantsDrift ? 3.4 : 2.6) * topEndFade;
  // speedFactor already carries the sign of travel, so reversing
  // naturally flips the steering, as a real car does.
  car.angle += control.steer * turnRate * speedFactor * dt;
  car.steerVis += (control.steer - car.steerVis) * Math.min(1, dt * 10);

  // Grip: the heart of the drift model.
  const hardSteer = Math.abs(control.steer) > 0.85 && Math.abs(vf) > 330;
  const grip = (wantsDrift || hardSteer) ? 2.1 : 9.5;
  vl -= vl * Math.min(1, grip * dt);
  car.drifting = Math.abs(vl) > 62 && Math.abs(vf) > 110;

  const nfx = Math.cos(car.angle), nfy = Math.sin(car.angle);
  const nrx = -nfy, nry = nfx;
  car.vx = nfx * vf + nrx * vl;
  car.vy = nfy * vf + nry * vl;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.x = Math.min(Math.max(car.x, 24), track.WORLD_W - 24);
  car.y = Math.min(Math.max(car.y, 24), track.WORLD_H - 24);
  return { vf, vl };
}

// Progress, laps and checkpoints. Called once per frame per car with
// the race clock; fills lap events into `events` for the HUD/sound.
function updateCarProgress(car, track, raceTime, totalLaps, events) {
  const sample = track.samples[car.seg];
  const along = sample.dist;
  let delta = along - car.lapDist;
  const L = track.length;
  if (delta < -L / 2) delta += L;
  if (delta > L / 2) delta -= L;
  car.totalDist += delta;
  car.lapDist = along;

  // Checkpoints banked in order as their distances are passed.
  while (car.checkpoints < track.CHECKPOINT_COUNT) {
    const cpDist = track.checkpointDist(car.checkpoints);
    let rel = cpDist - car.lapDist;
    if (rel < -L / 2) rel += L;
    if (rel > L / 2) rel -= L;
    if (rel < 0 && rel > -260) { car.checkpoints++; continue; }
    break;
  }

  // Crossing the start line: lapDist wraps from near-L to near-0.
  if (car.prevLapDist !== undefined && car.prevLapDist > L * 0.85 && along < L * 0.15) {
    if (!car.startedRace) {
      // Rolling off the grid over the line: arm the lap clock only.
      car.startedRace = true;
      car.lapStartTime = raceTime;
      car.checkpoints = 0;
    } else if (car.checkpoints >= track.CHECKPOINT_COUNT) {
      const lapTime = raceTime - car.lapStartTime;
      if (car.lap >= 1 && raceTime > 5) {
        car.lastLapTime = lapTime;
        if (car.bestLapTime === null || lapTime < car.bestLapTime) car.bestLapTime = lapTime;
        events.push({ type: "lap", car, lapTime });
      }
      car.lap++;
      car.lapStartTime = raceTime;
      if (car.lap > totalLaps && car.finishTime === null) {
        car.finishTime = raceTime;
        events.push({ type: "finish", car });
      }
    } else {
      events.push({ type: "missed", car });
    }
    car.checkpoints = 0;
  }
  car.prevLapDist = along;
}

// ---- painting ----

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawRaceCar(ctx, car, isPlayerCar) {
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle);

  // Headlight wash on the dusk asphalt.
  const glow = ctx.createRadialGradient(30, 0, 6, 52, 0, 66);
  glow.addColorStop(0, "rgba(255,240,190,0.30)");
  glow.addColorStop(1, "rgba(255,240,190,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(16, -66, 132, 132);

  // Soft shadow.
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  roundRectPath(ctx, -CAR_LENGTH / 2 + 3, -CAR_WIDTH / 2 + 4, CAR_LENGTH, CAR_WIDTH, 8);
  ctx.fill();

  // Wheels (front pair turns with the steering).
  ctx.fillStyle = "#0c0c10";
  const wy = CAR_WIDTH / 2 - 1;
  ctx.fillRect(-CAR_LENGTH / 2 + 5, -wy - 3, 11, 5);
  ctx.fillRect(-CAR_LENGTH / 2 + 5, wy - 2, 11, 5);
  ctx.save();
  ctx.translate(CAR_LENGTH / 2 - 15, -wy);
  ctx.rotate(car.steerVis * 0.42);
  ctx.fillRect(-5, -3, 11, 5);
  ctx.restore();
  ctx.save();
  ctx.translate(CAR_LENGTH / 2 - 15, wy);
  ctx.rotate(car.steerVis * 0.42);
  ctx.fillRect(-5, -2, 11, 5);
  ctx.restore();

  // Body with a long nose and a rear wing: one silhouette per colour.
  ctx.fillStyle = car.color;
  roundRectPath(ctx, -CAR_LENGTH / 2, -CAR_WIDTH / 2, CAR_LENGTH, CAR_WIDTH, 8);
  ctx.fill();
  ctx.fillStyle = car.accent;
  ctx.fillRect(-CAR_LENGTH / 2 + 4, -3, CAR_LENGTH - 18, 6); // centre stripe
  ctx.fillRect(-CAR_LENGTH / 2 - 2, -CAR_WIDTH / 2 - 2, 6, CAR_WIDTH + 4); // rear wing
  // Cockpit and nose cone.
  ctx.fillStyle = "#101018";
  roundRectPath(ctx, -6, -8, 17, 16, 6);
  ctx.fill();
  ctx.fillStyle = "rgba(160,230,255,0.85)";
  roundRectPath(ctx, 0, -6, 8, 12, 4);
  ctx.fill();
  ctx.fillStyle = car.accent;
  ctx.beginPath();
  ctx.moveTo(CAR_LENGTH / 2, 0);
  ctx.lineTo(CAR_LENGTH / 2 - 10, -6);
  ctx.lineTo(CAR_LENGTH / 2 - 10, 6);
  ctx.closePath();
  ctx.fill();
  // Headlights.
  ctx.fillStyle = "#fff3b0";
  ctx.fillRect(CAR_LENGTH / 2 - 3, -CAR_WIDTH / 2 + 3, 3, 5);
  ctx.fillRect(CAR_LENGTH / 2 - 3, CAR_WIDTH / 2 - 8, 3, 5);

  ctx.restore();

  // A floating marker so the player can always find their car.
  if (isPlayerCar) {
    ctx.save();
    ctx.translate(car.x, car.y - 34);
    ctx.fillStyle = "#00e5ff";
    ctx.shadowColor = "rgba(0,229,255,0.9)";
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(-8, -5);
    ctx.lineTo(8, -5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
