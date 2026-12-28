# 0058: Racing game handling v2: grip-relative steering, car-up camera, braking cues

- **Status:** Accepted
- **Date:** 2026-12-28
- **Milestone:** v2 (supersedes part of [0054](0054-racing-game.md): the steering model,
  the physics constants, the north-up view and the touch steering buttons)

## Context
The owner asked for better game handling, specifically: fast-corner slides, phone controls,
braking and speed feel (hard to judge braking, no sense of speed, sluggish car), and the
camera. The causes, as measured on 2026-12-28:

- **Keys steered far past grip.** A held key ramps to full lock in 0.2 s, and above about
  90 km/h full lock asked for 2.5–3.3× the yaw that grip allows: 1.47 vs 0.58 rad/s at
  40 m/s, and 1.85 vs 0.56 at 80 m/s. The nose over-rotated, and the leftover slip kept
  turning the car after the key was released.
  - Holding full lock at 60 m/s slid at 0.134 rad in v1.
  - A 0.15 s tap at 60 m/s turned the car 0.067 rad, then 0.054 more after release.
- **North-up camera:** "left" turned the car to the screen's right whenever it drove down
  the screen.
- **Touch steering** was two all-or-nothing buttons.
- **Sluggish:** acceleration was a flat 11 m/s² minus drag, about 4 m/s² net at 250 km/h.
- **No cues** showed where a corner needed braking, and nothing on screen conveyed speed.

The test bots hadn't noticed: they steer from exact geometry with perfect 120 Hz reflexes,
and they lap v1 validly with analogue or keys-only input.

## Options considered
1. **Retune the constants only.** This leaves the digital-steering problem, which is the
   main complaint.
2. **Grip-relative steering, more lock, a friction circle, a car-up camera, a drag pad,
   and cues** (kerbs, brake boards). This addresses each cause directly, and it needs no
   new dependency.
3. **Steering assists** that steer for the player (auto-follow the racing line). This
   removes the skill the time trials measure.
4. **Tilt steering on phones.** iOS asks for motion permission, and the input is noisy. A
   drag pad is simpler and analogue too.

## Decision
Use option 2.

**Steering** (`apps/web/lib/game/physics.ts`):
- At speed, input is a share of the turn grip allows. Full input asks for 1.08× the limit,
  so a held key takes a fast corner at the limit with a faint slide.
- Entering too fast still runs wide, because grip ÷ speed shrinks.
- Steering lock goes from 0.32 to 0.40 rad, which gives about a 12 m radius at 10 m/s.
  Hairpins were lock-limited: even the careful bot left the track at Monaco's Grand Hotel
  hairpin for 3.4 s.
- The key ramp slows with speed (5/s standing, 2.5/s at 95 m/s), so taps are small.
- Friction circle: grip spent turning isn't available for driving (traction is at least
  25%), so full throttle at full lock pulls gently instead of pushing the car wide.
- **Results:**
  - Held full lock at 60 m/s now slides at 0.043 rad.
  - A 0.15 s tap turns 0.022 rad, then 0.005 after release.

**Physics constants, version 2** (`services/api/app/services/game_physics.py`):

| Constant | v1 | v2 |
|---|---|---|
| `accel_max` | 11 | 14 m/s² |
| `drag` | 0.0014 | 0.0012 |
| `top_speed` | 92 | 95 m/s (342 km/h) |

- Grip and braking are unchanged.
- `PHYSICS_VERSION = 2`, so the boards keep v1 and v2 laps apart. Production boards were
  empty, so no one lost a lap.
- **Calibration** (26 circuits, best possible centerline lap ÷ real pole):

  | | Mean | Range |
  |---|---|---|
  | v1 | 1.020 | 0.85–1.17 |
  | v2 | 0.959 | 0.79–1.10 |

  The ghost stays a real target. The low end comes from wet or slow poles (Las Vegas
  0.79, Interlagos 0.80).
- The server's ideal lap ignores the friction circle, so it stays a true lower bound for
  the plausibility floors.

**Braking cues:**
- `GET /game/circuits/{id}` gains `brake_points`: wherever the ideal lap loses more than
  15 m/s into a corner, the distance where braking starts and which side is the outside.
  Monza has 7 (both parts of the Rettifilo, Roggia, both Lesmos, Ascari, Parabolica),
  Monaco 10 and Suzuka 12.
- The web app draws boards 100, 50 and 0 m before each braking point, on the outside,
  getting darker as the corner nears. The field is optional, so older API builds show none.

**Camera and speed:**
- The world turns so the travel direction points up, easing with a 0.2 s time constant.
- The car sits 68% of the way down the view.
- At top speed the view is 340 m across, against 420 before.
- Kerb stripes mark both edges of every corner tighter than a 160 m radius.
- The minimap stays north-up. With reduced motion, the original north-up view is kept.

**Phones:** a drag pad replaces the steering buttons. Horizontal drag gives analogue
steering, with full lock at 56 px. Brake stays, and throttle stays automatic.

## Consequences
- Keyboard players can hold a key through fast corners. Taps are small corrections that
  stop when released, which is what made v1 twitchy.
- **Tests:**
  - `apps/web/tests/game.test.ts` checks the tap-and-release behaviour. v1 fails it by
    construction (0.067 rad against a 0.04 limit).
  - It also checks the held-corner slide, the ramp, the camera easing across ±π, the pad
    mapping, kerbs and boards.
  - A keys-only bot must lap Monza and Monaco validly. It guards viability, not feel: it
    failed at the Monaco hairpin with the v2 constants until the extra lock and the
    friction circle were added.
- Laps are not comparable with v1, which is why the version changed.
- The README game image was re-shot, since the car-up view changes it.
- The feel was judged from these measurements and from screenshots mid-drive, not from
  long play sessions. The constants live in one place, so they're easy to adjust after
  real players try them.
