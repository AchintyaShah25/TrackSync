# 0054: Racing game: real circuits in metres, shared arcade physics, a pole-lap ghost

- **Status:** Accepted (phase 1, the playable game; time trials follow in phase 2)
- **Date:** 2026-12-22
- **Milestone:** v2 ("Browser racing game", SPEC §8)

## Context
SPEC §8 asks for a top-down Canvas 2D game on the real circuit outlines, with arcade
physics, keyboard and touch controls, and a ghost of the real pole lap. Time-trial boards
follow in phase 2.
- **Data:** 26 circuits have a 400-point outline (decision 0007), an official length and a
  recorded qualifying lap from 2025 or 2026. The outline was drawn from the newest pole
  lap, so the outline and the ghost share a frame and a direction.
- **Owner's choices:**
  - Arcade handling with grip limits: too fast and the car slides wide, and the grass is
    slow.
  - All-time boards plus race-week boards.
  - Lap checks by checkpoints and plausibility.

## Options considered
1. **A game engine or physics library.** A new dependency (the project asks first) and
   more weight than a top-down time trial needs.
2. **Hand-written Canvas 2D with a small deterministic physics model.** No dependency,
   and fully testable as pure functions.
3. **Physics constants only in the browser.** The server's checks would need a second copy
   that could drift.
4. **Physics constants in the API, sent with each track.** One source of truth that the
   server's lap checks use too.

## Decision
Options 2 and 4.
- **Track:** `GET /game/circuits/{id}` scales the outline to metres (official length over
  the outline's perimeter).
  - It rotates the outline so index 0 is the point nearest the pole lap's start, and flips
    it if it runs against the lap. The first version looked only at the next point, which
    failed when that point sat at a right angle to the lap; it now compares the next and
    previous points.
  - The track is 15 m wide, with 20 timing gates at the middle of equal sections.
  - It includes the pole lap (x, y and time shares from `lap_fractions`), the pole lap's
    time at each gate, the physics constants and `ideal_lap_ms`. That's about 5.6 KB
    gzipped. `GET /game/circuits` lists the playable circuits.
- **Physics** (`services/api/app/services/game_physics.py`, version 1):
  - Grip of 16 m/s² plus 0.0045 per (m/s)²; traction limit 11 m/s²; 92 m/s top speed
    where power meets drag; braking 18 m/s² plus 0.0026 per (m/s)²; 45% grip off track.
  - The browser (`lib/game/physics.ts`) adds a bicycle-model steering, and a slide when a
    corner asks for more grip than there is: the nose rotates up to 25% further while the
    travel direction lags behind, and the slide costs speed. It runs at a fixed 120 Hz, as
    pure, deterministic steps.
  - An early version made the travel direction trail the nose even within grip, so every
    corner scrubbed speed. Within grip it now follows exactly.
- **Calibration** (2026-12-22): on ten circuits, the theoretical best lap on the
  centerline averages the real pole time (0.85x to 1.08x). A scripted careful bot laps
  Monza in 83.6 s (pole 81.8 s, best possible 78.5 s) and Monaco in 78.9 s (pole 72.1 s,
  best possible 70.6 s).
- **Change from the plan:** the lap-check floors will use this physics-based best lap,
  not "90% of the real pole". Real poles can be set in the wet: the stored 2026 Interlagos
  pole is 86.7 s, against a best possible game lap of 76.2 s, so a pole-based floor would
  reject legitimate laps.
- **Laps** (`lib/game/lap.ts`):
  - A flying start 150 m before the line at 40 m/s.
  - A lap counts at a forward crossing of the line after all 20 gates in order, with
    crossing times interpolated inside the physics step.
  - Crossing the line backwards resets the lap.
  - More than 5 s off track (beyond the white line plus a 1.5 m kerb) makes the lap invalid.
- **Drawing:**
  - Canvas 2D, north up. The zoom comes from the canvas size (about 160 m across when slow
    to 420 m at top speed). A fixed zoom showed only about 130 m on a phone.
  - The camera looks 0.6 s ahead, cars are never smaller than 12 px, and a mini map sits
    in the corner.
  - Colours come from tokens. The player's car is the accent colour; the ghost is the pole
    driver's team colour, since it's a data series.
- **The HUD is DOM, not canvas:** speed (km/h or mph by preference), lap, the delta to the
  pole lap at the last gate, last, best and pole.
- **Controls and accessibility:**
  - Arrow keys or WASD, only while the game is focused, so the page still scrolls.
    `P`/`Esc` pauses and `R` restarts.
  - On touch screens, steer and brake buttons with automatic throttle.
  - The game pauses when the tab hides or loses focus.
  - With reduced motion, the camera doesn't zoom.
  - The game is a labelled `application`, and a live region announces each lap time.
- **Pages:** `/play` (circuit grid with mini outlines) and `/play/[circuit]`. "Play" is in
  the header from laptop width up and in the footer everywhere.

## Consequences
- **No new dependency, and small payloads.** The game works for any circuit that gets an
  outline and a qualifying lap, which happens automatically as seasons load.
- **Changing a physics constant means bumping `PHYSICS_VERSION`.** Phase 2 boards accept
  only the current version.
- **Every car drives the pole lap's own line**, so a track's racing line is fixed. Layout
  changes follow the newest outline.
- **Not done here:** time trials, boards and the hall of fame (phase 2), and the
  server-side lap checks that use `ideal_profile`.
