// opponents.js — the five AI rivals: distinct liveries, pace and
// temperaments, a pure-pursuit steering brain, curvature-aware braking
// and gentle rubber-banding so the whole field stays in one fight.

const OpponentDrivers = (() => {
  const ROSTER = [
    { name: "VERA VOLT", color: "#ff2d95", accent: "#ffe45e", skill: 0.995, aggression: 0.8 },
    { name: "KOBALT KAI", color: "#2d6bff", accent: "#bfe3ff", skill: 0.975, aggression: 0.55 },
    { name: "SOLANA RUE", color: "#ffb020", accent: "#5e2d00", skill: 0.955, aggression: 0.65 },
    { name: "MINT CONDITION", color: "#22cc88", accent: "#eafff3", skill: 0.935, aggression: 0.4 },
    { name: "ULTRA VIOLET", color: "#8b3dff", accent: "#ffd6ff", skill: 0.915, aggression: 0.5 },
  ];

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  // Each driver follows a personal racing line: a lateral offset that
  // leans into corners (apex side) and breathes on the straights.
  function racingLineOffset(car, track, aheadDist) {
    const pose = track.pointAt(car.totalDist + aheadDist + 60);
    const apexLean = Math.max(-30, Math.min(30, -pose.curv * 9000));
    const sway = Math.sin((car.totalDist + car.aggression * 900) / 700) * 7;
    return apexLean + sway;
  }

  // How fast the road ahead allows: scan curvature over the braking
  // horizon and cap speed for the sharpest bend found.
  function cornerSpeedLimit(car, track) {
    let limit = 640;
    const vf = Math.max(0, carForwardSpeed(car));
    const horizon = 120 + vf * 0.55;
    for (let d = 30; d < horizon; d += 30) {
      const pose = track.pointAt(car.totalDist + d);
      const c = Math.abs(pose.curv);
      if (c > 0.0004) {
        // v = sqrt(K / curvature): ~420 px/s on a sweeper, ~180 at the
        // hairpin — early braking is what the corners reward.
        const cornerSpeed = Math.sqrt(360 / c);
        limit = Math.min(limit, Math.max(140, cornerSpeed));
      }
    }
    return limit;
  }

  // Rubber-banding: a rival far behind the player finds a little extra
  // pace; one far ahead eases off. Kept small so skill still tells.
  function rubberBandFactor(car, playerCar) {
    if (!playerCar || car.finishTime !== null) return 1;
    const gap = playerCar.totalDist - car.totalDist; // + when player leads
    return Math.max(0.93, Math.min(1.07, 1 + gap * 0.000045));
  }

  // Produce this frame's control for one AI car.
  function think(car, track, playerCar, allCars, dt) {
    void dt;
    const vf = carForwardSpeed(car);
    const band = rubberBandFactor(car, playerCar);
    const topSpeed = 615 * car.skill * band;

    // Pure pursuit: aim at a point on the racing line ahead.
    const lookAhead = 46 + Math.abs(vf) * 0.34;
    const pose = track.pointAt(car.totalDist + lookAhead);
    const off = racingLineOffset(car, track, lookAhead);
    const tx = pose.x + Math.cos(pose.angle + Math.PI / 2) * off;
    const ty = pose.y + Math.sin(pose.angle + Math.PI / 2) * off;

    let steer = wrapAngle(Math.atan2(ty - car.y, tx - car.x) - car.angle) * 1.9;

    // Courtesy and self-preservation: shy away from a car alongside.
    for (const other of allCars) {
      if (other === car) continue;
      const dx = other.x - car.x, dy = other.y - car.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < 62 * 62) {
        const rel = wrapAngle(Math.atan2(dy, dx) - car.angle);
        if (Math.abs(rel) < 1.15) steer += (rel > 0 ? -0.55 : 0.55) * (1 - Math.sqrt(d2) / 62);
      }
    }
    steer = Math.max(-1, Math.min(1, steer));

    const limit = Math.min(topSpeed, cornerSpeedLimit(car, track) * (0.92 + car.skill * 0.1));
    let throttle = 0, brake = 0;
    if (vf < limit - 14) throttle = 1;
    else if (vf > limit + 26) brake = 0.85;
    else throttle = 0.35;

    // Recover when spun or crawling off-line: full lock and patience.
    if (Math.abs(vf) < 26 && car.raceAge > 2) {
      throttle = 1;
      steer = wrapAngle(pose.angle - car.angle) > 0 ? 1 : -1;
    }

    return { throttle, brake, steer, handbrake: false };
  }

  return { ROSTER, think, cornerSpeedLimit, rubberBandFactor };
})();
