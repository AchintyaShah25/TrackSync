# Would a one-stop have won Monza? Building an F1 strategy simulator on free tiers

*Draft. About 1,600 words including tables. Images are relative to this file.*

At the 2024 Italian Grand Prix, McLaren stopped Oscar Piastri twice. Charles Leclerc
stopped once, made his hard tyres last, and won by 2.7 seconds. Piastri finished second.
It's the kind of race where everyone watching asks the same question: would a one-stop
have won it?

I built [TrackSync](https://tracksync-ruddy.vercel.app), an F1 analytics site, partly to
answer questions like that. Its strategy forecaster replays a past race 500 times with the
pit strategy you choose and shows how the result would likely have changed. This post is
about how it works, how I checked whether it's any good, and where it is still wrong.

![Fan chart: 500 simulated races of two one-stop strategies for Piastri at Monza 2024](../images/forecast.png)

## The constraint that shaped everything: $0 a month

TrackSync runs entirely on free tiers: the API on Render (which sleeps after 15 idle
minutes), Postgres on Supabase (500 MB), and the data job on GitHub Actions. That ruled
out a lot. There was no room for a big ML model in the API process, or for a heavy
statistics library, and every request had to stay fast on a small free CPU.

So the work is split in two:

- **The data job fits the model.** Once a week, a GitHub Actions job downloads new races
  from [OpenF1](https://openf1.org), refits a lap-time model for every circuit, and stores
  the parameters in Postgres. Fitting takes seconds.
- **The API only simulates.** When you click "Simulate", the API loads that circuit's
  parameters and runs the Monte Carlo in NumPy.

Both sides import the same small Python package, which depends only on NumPy, so the code
that fits a parameter is the code that uses it.

## A lap-time model you can fit from four races

The model predicts a single lap time:

```
lap_time = driver_race_pace + compound_offset + degradation × tyre_age + trend × lap + noise
```

Each part has a job:

- **Driver-race pace** is a separate intercept for every driver in every race. It absorbs
  everything the model shouldn't try to explain: the car, the driver, the weather, the
  track that weekend. That leaves the shared terms to describe the tyres.
- **Compound offset** and **degradation** are per compound: how much slower a medium is
  than a soft when new, and how much each lap of age costs.
- **Trend** is one combined term for fuel burn and the track getting faster as rubber goes
  down. Both are linear in the lap number, so the data can't tell them apart. It comes out
  at about −0.05 s a lap, which matches the known fuel effect.

The hard part is sparsity. OpenF1's free history starts in 2023, so each circuit has at
most four races. A plain regression per circuit overfits badly. The fix is **ridge
shrinkage toward a global fit**:

1. Fit one model on every dry race at every circuit.
2. Fit each circuit with a penalty pulling its coefficients toward the global ones.

The penalty's strength is expressed in "pseudo-laps": a circuit with that many clean laps
of its own ends up halfway between its fit and the global one. It's most of the benefit of
a hierarchical Bayesian model, at the cost of a NumPy least-squares solve.

Before fitting, the job throws a lot away: lap 1, in and out laps, laps under a safety car
or virtual safety car, wet laps, and any lap slower than 107% of that driver's median.
Then it trims residual outliers.

### The bug that made every one-stop look brilliant

The first version let degradation curve, with a squared tyre-age term. On real data,
every compound came out with *negative* curvature: lap times got worse more slowly as the
tyres aged. Within the range of the data, that's real. Drivers manage their tyres, and
long stints are driven slowly on purpose.

Extrapolated, though, it was a disaster. Ask for a 38-lap stint where the data only went
to 30, and the curve bent back down. Old tyres got *faster* the older they were, and every
one-stop strategy looked tens of seconds quicker than it should.

The fix was a constraint: curvature can't be negative. Wear is then linear or worse, and
past the oldest tyre age seen at a circuit it continues in a straight line. Held-out
accuracy got slightly *better* (0.823 s to 0.817 s), and hard tyres finally came out
slower than softs, as they should. It was a good reminder that a model can fit its data
well and still be wrong where you actually use it.

## Replaying a race 500 times

A deterministic prediction would hide the most interesting part of strategy: luck. So for
each request the simulator builds an array of 500 runs by however many laps the race has,
and draws:

- **Safety cars and virtual safety cars** as Poisson events with per-circuit rates. Start
  laps and durations come from the pooled history. You can also replay the race's real
  safety cars: "with what actually happened, would X have won?"
- **Pace noise** on every lap, with each circuit's own residual spread.
- **Tyre wear uncertainty:** each run scales degradation by a random factor. Without it, a
  replay with no safety cars produced strategy gaps with zero spread, which is false
  certainty.
- **Pit stops** with a per-circuit time loss. A stop under a safety car costs about half
  as much.

One detail matters more than it looks. **All strategies in a request share the same 500
random races**: the same safety cars, lap noise and tyre luck. Only the pit-crew draws
differ. That's the "common random numbers" trick: when you compare strategy A to B, the
difference comes from the strategy, not from A happening to get luckier safety cars.

To turn time into finishing position, the simulator compares each run against the
driver's *actual* strategy, simulated in the same random world. It adds the difference to
the driver's real finishing time and ranks that against everyone else's real times. That
cancels shared errors, such as the standing start or how slow safety-car laps really are.

All of this is vectorised NumPy. Five hundred runs of four strategies over 70 laps take
milliseconds. The whole request, database and network included, takes about 270 ms at the
median (p95 346 ms) on the free API, measured from a home connection.

## So, would a one-stop have won Monza?

Here's the forecaster's answer, with the race's real safety cars:

| Strategy for Piastri | Median vs his real two-stop | 90% of races | Ahead of his real P2 |
| --- | --- | --- | --- |
| Medium 15 laps, then Hard 38 | 14.1 s faster | 1.9 to 23.7 s faster | 95% |
| Medium 21 laps, then Hard 32 | 17.4 s faster | 6.5 to 25.5 s faster | 98% |

On the model's reading, yes, clearly. A one-stop saves a whole pit-lane trip (the model's
Monza pit loss is about 25 seconds) and costs less than that in extra tyre wear, so it
comes out well ahead of a 2.7-second gap.

The caveat is the most important part of the result. **The other cars keep their real
race times.** Leclerc's race doesn't change in the simulation. In reality, if Piastri had
stayed out, Ferrari and McLaren would have reacted to each other. "Ahead of P2" here means
"faster than Leclerc's actual race", not "beat a Leclerc who was racing him".

## Is it any good? A backtest

A simulator is only worth something if its lap times are right, so I backtested the
lap-time model with leave-one-race-out validation. For each race, the model is fitted
without that race. Each driver's pace comes from their first five clean laps, and every
later lap is predicted from the compound, tyre age and lap number.

The prior strength was tuned on 22 dry 2025 races. The results below are for 16 dry 2026
races the tuning never saw (13,867 laps):

| Predictor | Lap-time error (MAE) | Stint mean-pace error |
| --- | --- | --- |
| Constant pace (driver's early laps) | 1.22 s | 1.03 s |
| Fuel/track trend only | 0.98 s | 0.82 s |
| **Full model** | **0.82 s** | **0.63 s** |

The full model is 33% more accurate than assuming constant pace. The honest reading,
though, is that **the fuel trend is most of the predictable signal**. The tyre terms add a
real but modest gain on top. Race data also understates the raw pace gap between
compounds, because teams choose tyres for a reason: softs tend to run early, in traffic,
and under management.

## What it gets wrong

- **No traffic and no overtaking.** A car on fresh tyres passes everyone instantly in
  this model. Monaco, where passing is nearly impossible, has the biggest residuals (about
  1.2 s against about 0.4 s elsewhere).
- **No field compression behind a safety car.** Every car loses the same time under a
  safety car, so the model understates how much a safety car helps a car that's behind.
- **A fixed field.** As above: rivals don't react.

Each of these is documented in the project's
[decision records](https://github.com/AchintyaShah25/TrackSync/tree/main/docs/decisions),
with what would justify revisiting it. A traffic model is the obvious next step, if it
fits in a free CPU budget.

## Try it

The Monza example is the [showcase forecast](https://tracksync-ruddy.vercel.app/races/2024/16/forecast)
on the site. It's pre-built, so it loads instantly even while the free API is asleep. You
can change the driver, build your own strategies and switch between random and as-raced
safety cars. The code, the backtest and every design decision are on
[GitHub](https://github.com/AchintyaShah25/TrackSync).
