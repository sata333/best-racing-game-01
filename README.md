# Neon Dusk GP — Sunset Serpent Circuit

![make.fun](https://make.fun/badge/best-racing-game-20261202-2000.svg)
![rank](https://make.fun/badge/best-racing-game-20261202-2000/sata333/best-racing-game-01/rank.svg)
![reward](https://make.fun/badge/best-racing-game-20261202-2000/sata333/best-racing-game-01/reward.svg)

An original top-down arcade racer at dusk. Six cars, three laps, one
neon-rimmed circuit: a long opening straight past the grandstand, a
sweeping climb, S-curves across the top and a tight hairpin that begs
for a handbrake turn. Every sound is synthesised live with WebAudio —
no audio files, no libraries, no build step, no network.

## How to play

Open `game/index.html` in a desktop browser (or serve `game/` with any
static file server) and press **ENTER**.

| Input | Action |
| --- | --- |
| ↑ / W | Accelerate |
| ↓ / S | Brake / reverse |
| ← → / A D | Steer |
| SPACE or SHIFT | Handbrake — break traction and drift |
| ENTER | Start / restart |
| R | Restart from the results screen |
| M | Mute |

Touch buttons appear on coarse-pointer devices.

## The race

- **3 laps** of the Sunset Serpent, against **5 AI rivals**, each with
  its own livery, pace and temperament — and gentle rubber-banding, so
  the field stays in one fight to the last lap.
- **3 checkpoints per lap** (the amber gates). Miss one and the lap
  does not count.
- A real **drift model**: forward and lateral velocity are simulated
  separately, so killing the grip with the handbrake points the nose
  one way and slides the car another — leaving **tyre marks** and
  smoke on the asphalt.
- **Off-track** grass and gravel drag the car down hard; corners
  reward braking early.
- Full race furniture: 3-2-1 countdown, lap counter, race clock,
  last/best lap, live position, big speed readout, checkpoint tally,
  track-map minimap with every car on it, and a results board with
  the whole field's times.

## Screenshots

- `screenshots/01-start-grid.png` — the field on the grid, countdown lit.
- `screenshots/02-s-curves-chase.png` — mid-race in the S-curves, lap 2, running 3rd.
- `screenshots/03-hairpin-drift.png` — a handbrake drift through the hairpin, tyre marks down.
- `screenshots/04-finish-results.png` — the finish and the results board.

## Layout

- `main.ts` — the hand-in program: copies `game/` and `screenshots/`
  to the output directory and writes `dossier.json` via
  `vendor/makefun-game.ts`.
- `game/index.html` — page and HUD structure.
- `game/css/style.css` — the dusk-neon interface.
- `game/js/track.js` — the Sunset Serpent: spline geometry, distance
  queries, checkpoints, the pre-rendered scene.
- `game/js/car.js` — car physics (drift model included) and painting.
- `game/js/opponents.js` — the AI rivals: pursuit steering,
  curvature-aware braking, rubber-banding.
- `game/js/audio.js` — synthesised engine, skid and jingles.
- `game/js/hud.js` — lap/position/speed readouts, minimap, results.
- `game/js/main.js` — race state machine, input, camera, contact,
  effects and the frame loop.

## License

MIT — see `LICENSE`.
