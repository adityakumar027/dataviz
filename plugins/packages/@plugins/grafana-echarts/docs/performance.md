# Relations refresh limits

A Relations refresh rejects data that exceeds the safety limit before it builds tooltips or an ECharts option. This prevents a large layout from blocking the main thread.

## Trace evidence

The supplied 500-node force trace contained one main-thread task of 1,364.489 ms. Sampled CPU time was 89.9% force settling, 6.2% other ECharts and zrender work, 1.2% Grafana and React work, 0.5% plugin data work, 0.2% garbage collection, and 2.0% other work.

The force solver completed 373 synchronous steps because layout animation was off. Its all-pairs repulsion loop did approximately 46.5 million pair evaluations for 500 nodes.

The system transformations took less than 8 ms in total. Legacy row conversion took approximately 2.2 ms, derived-node work took 0.6 ms, supplier selection took 0.1 ms, and field overrides took 4.6 ms. The safety change does not modify these transformations.

Grafana core shows no more than 200 ordinary Node Graph nodes, then it can add frontier markers. Core calculates the complete layout in a worker before it applies that visible-node limit. Relations rejects data before main-thread ECharts layout work.

## Automatic limits

The panel counts visible marks after field visibility rules remove nodes, links, and links that touch hidden nodes. Sankey counts links after it removes self-loops, merges parallel links, and removes cycle-closing links.

| Variant        | Maximum nodes | Maximum marks |
| -------------- | ------------: | ------------: |
| Force graph    |           200 |           500 |
| Circular graph |           500 |         1,000 |
| Fixed graph    |           500 |         1,000 |
| Sankey         |           100 |           400 |
| Chord          |            40 |           200 |

The Advanced `Max nodes + edges` option in the Performance section replaces the automatic node and edge limits. An empty or invalid value uses the automatic limits.

A value above the automatic mark limit can render more links than the benchmarked boundary. The 300 ms refresh target is not guaranteed above that boundary.

Default editor mode ignores a stored `Max nodes + edges` value. Advanced and API editor modes apply a valid stored value.

## Refresh benchmark

`pnpm run bench:relations-refresh` measures full `notMerge` option replacements in Chromium. Each case uses two warmups and seven measured refreshes.

The reference operation used ECharts 6.1.0 on 2026-09-16. The result file was `echarts-relations-refresh-kvekZZ/results.json` in the system temporary directory.

| Variant boundary                    | Bundle      |     p50 |     p95 | Maximum | Long Task maximum | Drawn nodes | Drawn links |
| ----------------------------------- | ----------- | ------: | ------: | ------: | ----------------: | ----------: | ----------: |
| Force, 200 nodes and 500 marks      | Development | 66.8 ms | 68.1 ms | 68.1 ms |           68.0 ms |         200 |         300 |
| Circular, 500 nodes and 1,000 marks | Development | 12.0 ms | 14.2 ms | 15.1 ms |              0 ms |         500 |         500 |
| Fixed, 500 nodes and 1,000 marks    | Development | 12.5 ms | 13.2 ms | 13.2 ms |              0 ms |         500 |         500 |
| Sankey, 100 nodes and 400 marks     | Development |  6.7 ms |  7.1 ms |  7.1 ms |              0 ms |         100 |         300 |
| Chord, 40 nodes and 200 marks       | Development |  3.0 ms |  3.3 ms |  3.3 ms |              0 ms |          40 |         160 |
| Force, 200 nodes and 500 marks      | Production  | 67.8 ms | 69.4 ms | 69.7 ms |           69.0 ms |         200 |         300 |
| Circular, 500 nodes and 1,000 marks | Production  | 12.3 ms | 12.6 ms | 12.6 ms |              0 ms |         500 |         500 |
| Fixed, 500 nodes and 1,000 marks    | Production  | 12.4 ms | 13.2 ms | 13.3 ms |              0 ms |         500 |         500 |
| Sankey, 100 nodes and 400 marks     | Production  |  6.7 ms |  6.9 ms |  6.9 ms |              0 ms |         100 |         300 |
| Chord, 40 nodes and 200 marks       | Production  |  3.3 ms |  3.4 ms |  3.4 ms |              0 ms |          40 |         160 |

Every development maximum is less than the 200 ms benchmark target. The force result leaves more than 100 ms of headroom below the 300 ms product limit.

The refresh benchmark measures ECharts work. The force resize benchmark measures resize merges and settle behavior. Do not use resize results as evidence for data-refresh limits.

# Cartesian render performance

## Goal

Keep a dense cartesian time-series panel — hundreds of series, or hundreds of
thousands of points — inside a usable render budget, without changing how small
charts look. This doc records the levers, the thresholds they trigger at, and
the measurements behind both.

Everything here lives in `src/lib/echarts/performance/` — `resolvers.ts` (the
resolvers) and `constants.ts` (the thresholds, split out so they can be read and
mocked without pulling in the resolvers) — plus
`src/lib/grafana/editor/common/performance-options.ts` (the editor fragment).
`src/lib/components/EChart.tsx` deliberately passes no perf flags to `init`; see
"Rejected: `useDirtyRect`".

To see it in a real dashboard, use the provisioned **ECharts Performance**
dashboard (`provisioning/dashboards/performance.json`): one collapsed row per
scenario, most pairing an ECharts panel with its core Grafana counterpart on a
byte-identical query (uPlot for the time-series and xychart rows, core `heatmap`
for the last one). One row does not pair: "Symbol threshold" is three ECharts
panels straddling the 100-point total (100, 101, and 4x26=104), with no core
equivalent to compare against.
The rows are collapsed because the panels are deliberately heavy — open one at a
time.

Three things that each broke it: `mapping: 'auto'` (which ignores `series[]`
entirely — it is the _manual_ mapping config), a `byType` y matcher, and giving
the query an `alias` (which renames the value field away from `A-series`, the
default name the matcher targets). Note that the field names are load-bearing, so
this config is coupled to the `random_walk` scenario.

Two things to know when a change to this file doesn't appear in Grafana:
provisioned dashboards poll every 10s by default, and because `default.yaml` sets
no `allowUiUpdates`, Grafana **rejects UI saves** for them — so panel edits made
in the browser live only in that tab's unsaved state and will keep shadowing the
file until the dashboard is reloaded without them.

## The problem

A Chrome profile of 500 time series showed the initial render as one ~4.5s
main-thread task. The cost was not ingestion — it was scene-graph and raster
work that scales with the number of drawn elements: per-point symbols, transition
diffing, and animation.

That shape is what the levers below target. They are all ECharts features; none
of this is custom rendering.

## The levers

| Lever                   | ECharts option                           | Applies to       | Trigger                                 |
| ----------------------- | ---------------------------------------- | ---------------- | --------------------------------------- |
| Hide per-point symbols  | `series.showSymbol`                      | `line`           | > 100 points **in the chart total**     |
| LTTB downsampling       | `series.sampling: 'lttb'`                | `line`           | always armed; **ECharts** gates it (\*) |
| Batched large-data mode | `series.large` + `series.largeThreshold` | `scatter`, `bar` | ≥ 2000 points in the densest series     |
| No animation            | `animation`                              | panel-wide       | always (opt-in to re-enable)            |

(\*) Sampling deliberately carries no threshold of ours. ECharts re-gates it on
the rendered width — its `dataSample` processor thins a series only once
`round(count / axisWidthPx * dpr) > 1`, i.e. at roughly 1.5x more points than the
x axis has pixels. Any per-series count we picked sat far below that and never
fired first, so it read as a behavior boundary that did not exist. It is now armed
on every line series unless the user turns Downsampling off, and ECharts decides
when it engages.

Density is measured once per render, so every series in a chart resolves against
the same numbers and a chart never renders half on the fast path. Each measurement
returns both numbers the table above needs — `totalPoints` and
`maxPointsPerSeries`. Two converters resolve the levers, each measuring its own
series:
`getSeriesDensity(frames)` on the time-axis path (`converters/timeSeries.ts`) and
`getDensityFromSeriesValues` on the category-axis path
(`converters/categoryCartesian.ts`, whose series are flattened already). The
binned heatmap measures only its cartesian overlay subset, since that is what it
passes to the time-series converter. `effectScatter` (a ripple animation meant for
a handful of highlighted points) and the heatmap cell layer are deliberately left
untouched.

**One exception keeps the symbol lever from hiding data.** Markers are the only
thing that renders a series with no line to draw, so `auto` keeps them when a
series holds no two _adjacent_ non-null values — a single-point series (a
Prometheus instant query), or a series whose values are each separated by nulls
(`connectNulls` is off, so a null breaks the path). Without it those charts paint
nothing at all: no marker, and a zero-length path per point covers no pixels. Core
Grafana guards the same case, via the `pointsFilter` its uPlot series builder
applies to gap-isolated points. Two limits worth knowing: a series with even one
contiguous pair takes the fast path, so isolated points _elsewhere_ in it still
lose their markers (`showSymbol` is per-series, and ECharts has no per-point
filter); and the guard belongs to `auto` only — an explicit `never` is obeyed even
when it blanks the series.

Animation is the other exception: it is not density-driven at all. It is off for
every panel family unless a user opts in. See "Rejected: animation density
thresholds" below for why the threshold version had to go. Two series override even
the opt-in and never animate, via a series-level `animation: false` that beats the
panel-level flag: the matrix heatmap's cells (a grid has no shape to grow into, and
the rect count scales with the product of both axes) and the binned heatmap's
cartesian overlay (animating independently of the cells it annotates reads as two
layers disagreeing). The binned layout's own cell series is not covered and still
honors the opt-in — an asymmetry, not a decision.

The thresholds are chosen so that fixtures below them are visually unchanged —
which is why the existing canvas snapshots did not move when this landed. The
symbol threshold has its own canvas regression test
(`src/lib/components/performance.canvas.test.tsx`), which mocks
`performance/constants` down to a handful of points rather than committing a
100-point snapshot: it pins the behavior at the boundary (markers on at the
threshold, off one point past it, back on under `Show points: Always`) instead of
the constant's current value. The no-drawable-line exception is tested in the same
file by counting ink (`arc` and `lineTo` draw calls) rather than snapshotting,
because "did anything render at all" is the whole claim — a snapshot would state it
in a thousand lines and still pass if it were ever re-recorded blank.

## Editor overrides

Three Advanced-tier options on the cartesian panel (gated behind editor mode —
see [options-modes.md](./options-modes.md)). The first two override the
density-driven auto behavior; the third is a plain opt-in:

| Option              | Path                       | Default | Effect                                     |
| ------------------- | -------------------------- | ------- | ------------------------------------------ |
| Show points         | `performance.showPoints`   | `auto`  | `auto` / `always` / `never` → `showSymbol` |
| Downsampling (LTTB) | `performance.downsampling` | `true`  | Turns `sampling` off when set to false     |
| Animation           | `animation.enabled`        | `false` | Opt in to load/update animation            |

Show points and Downsampling apply to both cartesian x-axis paths (time and
category). They do nothing on `boxplot` and `candlestick`, which are the same
panel but a different converter (`converters/multiValueCartesian.ts`) with no
`showSymbol`/`sampling` equivalent — the controls are visible there and inert.
Wiring candlestick's own `large` mode would be the fix; it is not done.

Animation uses the shared `animation.enabled` boolean rather than a
`performance.*` key, because part-to-whole offers the same switch and they should
mean the same thing. Because off _is_ the default, a plain switch is unambiguous:
what it shows is what the chart does.

## Suggestion previews

The one part of this document that is not cartesian-specific. Grafana renders every
Visualization Suggestion card as a **real panel** at 350×219
(`VisualizationSuggestionCard`), so each card is a full converter run plus an
ECharts canvas paint. Roughly twenty cards are possible across the seven nested
panels, and a given response typically matches two or three families — but before
this was bounded, opening the Suggestions pane over a 500-series query meant ten
full panel renders back to back on the main thread, with the DOM legend on, point
symbols on, and no downsampling.

Previews are capped with Grafana's own `cardOptions` mechanism rather than anything
bespoke, because it applies to a `cloneDeep` of the suggestion — so **preview-only
degradation never leaks into the panel the user creates from the card.**

| Mechanism         | What Grafana does with it                        | This plugin's value                                                                                 |
| ----------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `maxSeries`       | `data.series.slice(0, n)`                        | `PREVIEW_MAX_SERIES` (20), every card                                                               |
| `maxRows`         | truncates each field's `values` to the first `n` | `PREVIEW_MAX_ROWS` (500) cartesian/stream; `MULTIVARIATE_PREVIEW_MAX_ROWS` (12) radar/parallel      |
| `previewModifier` | runs against a `cloneDeep` of the suggestion     | hides the legend, forces `showPoints: 'never'` + `downsampling: true`, suppresses per-family labels |

Why those degradations specifically:

- **Legend off.** The Grafana `VizLegend` is React DOM, one row per series, and is
  illegible at card scale regardless. Core Grafana makes the same trade via its
  `SUGGESTIONS_LEGEND_OPTIONS`.
- **`performance` forced.** Exactly the two levers above, pinned rather than left to
  the density heuristic — a card is 350px wide, so there is no point at which point
  markers help.
- **Labels off per family.** `displayLabels: []` (pie/funnel) and
  `relationsShowNodeLabels: false`. Text layout dominates in those families and none
  of it is readable at 350×219. The stream family needs no override: its layer labels
  already default to off.

Two constraints on anything added to the modifier later:

1. **It must not be in an `ADVANCED_*_DEFAULTS` set.** In Default editor mode
   `applyEditorModeDefaults` spreads those over the stored options before the chart
   is built, which would silently undo the modifier. `legend` and `performance` were
   checked; `animation` is in `ADVANCED_CARTESIAN_DEFAULTS`, which is one of two
   reasons it is not set here (the other being that it already defaults off).
2. **It must tolerate `options === undefined`.** Cards are built by hand here, so
   several carry no options object at all — core's own modifiers assign into
   `s.options!.legend` and only get away with it because they always run after a
   `defaultsDeep`.

The gates in `charts/fitness.ts` are the other half of this. They bound what is
_offered_, so a shape that cannot be drawn legibly never becomes a card in the first
place: 50 radar axes, 30 pie slices, 20 stream layers, 500 relations edges. Both the
caps and the gates live in `charts/suggestionLimits.ts`, kept free of imports so a
test can mock it and cross a limit with a handful of rows.

## What the levers are worth

Measured in headless Chromium against ECharts 6.1.0, rendering into a
1200×600 canvas. Each number is the median of 7 iterations after 2 warmups,
timed from option construction to ECharts' own `finished` event (so animated
runs are not under-counted). Baseline is the pre-branch behavior: inline
`[time, value]` tuples, no fast-path props, animation on.

Reproduce with `pnpm run bench:dataset` (see
[scripts/bench/README.md](../scripts/bench/README.md)). Absolute numbers are
machine-specific; the ratios are what to compare.

| Scenario               | Total pts | Baseline | With levers | Speedup |
| ---------------------- | --------- | -------- | ----------- | ------- |
| 500 series × 100 pts   | 50 000    | 1693 ms  | 44 ms       | 39×     |
| 500 series × 1000 pts  | 500 000   | 7162 ms  | 182 ms      | 39×     |
| 20 series × 5000 pts   | 100 000   | 1829 ms  | 35 ms       | 52×     |
| 1 series × 100 000 pts | 100 000   | 1885 ms  | 31 ms       | 61×     |

The 500 × 1000 row reproduces the original profile closely (7.2s ≈ the reported
~4.5s task plus animation tail) and is the case the thresholds were tuned
against.

Most of the benefit comes from `showSymbol: false`, which cuts drawn elements
rather than making the same drawing faster. The first row is the clearest
evidence: it has only 100 points **per series**, so an earlier per-series symbol
threshold left markers on and that row measured 375 ms instead of 44 ms — an 8.5×
regression hiding behind a threshold that looked like it was doing its job. Total
points is the measure that matters; see the note in `performance/constants.ts`.

## Force graph resize

A force graph uses the panel dimensions to calculate repulsion, edge length, and
gravity. A full option replacement recalculates the force layout. This work can
block the main thread during each step of an active panel resize.

The force resize benchmark used Chromium 143.0.7499.4 and ECharts 6.1.0. It used
60 size steps from 400 by 300 to 800 by 500. These synchronous step times are
machine-specific:

| Graph                | Path                    | p50      | p95      | Active max | Longest sync | Total settle |
| -------------------- | ----------------------- | -------- | -------- | ---------- | ------------ | ------------ |
| 12 nodes, 11 edges   | Full option and resize  | 3.5 ms   | 4.7 ms   | 7.6 ms     | 7.6 ms       | 510.9 ms     |
|                      | Former plugin lifecycle | 1.5 ms   | 1.8 ms   | 2.1 ms     | 5.1 ms       | 516.5 ms     |
|                      | Corrected final partial | 1.4 ms   | 1.8 ms   | 2.0 ms     | 2.0 ms       | 6745.0 ms    |
| 100 nodes, 200 edges | Full option and resize  | 52.6 ms  | 54.3 ms  | 63.5 ms    | 63.5 ms      | 3236.5 ms    |
|                      | Former plugin lifecycle | 6.3 ms   | 7.1 ms   | 7.5 ms     | 54.9 ms      | 562.1 ms     |
|                      | Corrected final partial | 6.1 ms   | 6.5 ms   | 6.9 ms     | 6.9 ms       | 6861.2 ms    |
| 500 nodes, 499 edges | Full option and resize  | 613.7 ms | 626.5 ms | 653.7 ms   | 653.7 ms     | 36916.4 ms   |
|                      | Former plugin lifecycle | 24.1 ms  | 24.8 ms  | 25.9 ms    | 607.0 ms     | 2134.7 ms    |
|                      | Corrected final partial | 24.4 ms  | 27.2 ms  | 27.6 ms    | 27.6 ms      | 8650.8 ms    |

The selected path uses force animation during an active resize. The initial
configured option is a full replacement. Each changed size receives a merging
partial option with `force.layoutAnimation: true`, `force.friction: 0.05`, and
`force.initLayout: 'none'`. After 150 ms without a new size, one graph-only merge
uses the final automatic force values. It keeps `initLayout: 'none'` and
asynchronous layout steps. The next data or editor option rebuild restores the
saved `relationsLayoutAnimation` value.

The final merge uses `force.friction: 0.2`, `force.initLayout: 'none'`, and
`force.layoutAnimation: true`. The benchmark confirms these runtime values.

Only a visible Relations force graph uses this path. Fixed and circular graphs,
sankey, chord, and other chart families use immediate resize. Initial size and
chart replacement keep the configured force state. Later force resizes use the
transient option. A chart context change rebuilds the full option with the latest
dimensions. ECharts does not receive a resize call when the dimensions are
equal. Cleanup cancels a pending final merge.

A force-layout preset preview uses a fixed strategy. It keeps its initial chart
size and option dimensions when Grafana resizes the preview card. User panels
continue to use the animated force strategy.

The corrected path kept p95 below 16 ms for the 100-node graph. For the 500-node
graph, p95 was 27.2 ms and the longest synchronous update was 27.6 ms. The former
plugin lifecycle spent 607.0 ms in its final full replacement and cursor action.
Final hashes differ because the corrected merge keeps the current simulation
state while a full replacement starts a new state.

The benchmark found all expected node and edge marks in each image. Both plugin
paths kept all 12 small-graph nodes inside the plot. The corrected path had 49
nodes outside the plot for the 100-node graph and 322 for the 500-node graph. These
synthetic results do not make a containment claim. The mounted plugin integration
test verifies that all final node symbols have finite geometry.

The per-step full rebuild path was rejected because it blocks each resize step.
The former plugin path keeps active steps short but stalls on its final full
replacement and duplicate cursor update. The corrected path keeps both active
steps and the final size-aware update below the accepted limits.

The focused tests cover the 60-update quiet period, the final partial option,
strategy selection, the fixed preset preview, and one mounted resize burst. The
benchmark command and its interpretation are in
[scripts/bench/README.md](../scripts/bench/README.md).

## Rejected: animation density thresholds

Animation was originally auto-disabled above 50 series or 5000 points/series,
keeping it for small charts. That shipped and was removed: **the threshold fires
correctly, just too late to help.**

Verified by driving successive `setOption` calls and comparing the first painted
frame against the settled one:

| render                       | series | `animation` | animated? |
| ---------------------------- | ------ | ----------- | --------- |
| first response               | 10     | `true`      | yes       |
| dense response               | 60     | `false`     | **no**    |
| control, same jump           | 60     | `true`      | yes       |
| growth still under threshold | 30     | `true`      | **yes**   |

The dense render behaves exactly as designed. The problem is everything leading
up to it:

- **A panel cannot know a response is dense until it has it.** By the time the
  count is known, that render is already correct — but the render _before_ it
  animated on the old, smaller count.
- **Grafana re-renders with the previous data while a query is in flight**, so
  that intermediate render animates too.
- **Any threshold leaves a band below it.** Growing 10 → 40 series stays under 50
  and animates, and 40 series is already heavy enough to feel.

Raising or lowering the threshold just moves the band. Suppressing animation
whenever the series set changes shape would need per-instance history in
`EChart.tsx`, and would end up disabling animation on virtually every real data
refresh anyway — converging on "off" with extra machinery.

So animation is opt-in, off by default, for every family including the pie. That
is also **closer to core Grafana**, whose viz panels do not animate at all — so
this is parity rather than a regression, which is worth more here than an
animation nobody asked for. `ANIMATION_MAX_SERIES`, `ANIMATION_MAX_POINTS` and
`SeriesStats.seriesCount` all went away with it, as did the second stats
computation per render — the surviving density helper is `getSeriesDensity`, which
returns both `totalPoints` and `maxPointsPerSeries` and is called once, in the
converter.

## Rejected: `useDirtyRect`

`init(dom, undefined, { useDirtyRect: true })` repaints only changed regions
instead of the whole canvas. It shipped on this branch and was reverted: it
corrupts the initial draw, and it does not measurably help.

**The bug.** On mount, `EChart.tsx` runs the option effect and then the resize
effect, so `chart.resize()` lands while the load animation is still running. With
dirty rect on, the region the resize exposes is left partly unpainted — zrender's
dirty regions were computed against the pre-resize layout. It was first reported
in Grafana as gridline gaps (blank rectangles where gridlines belong); the
committed repro loses the line paths while the point markers survive. Which
elements go missing depends on what is animating, so the symptom is not a
reliable signature. Setting animation off makes it disappear, which is what
pinned the trigger.

**The non-benefit.** Timed on and off across initial render, full-option updates
and hover highlight, the difference sits inside run-to-run variance and does not
hold a consistent sign — the 500-series case measured both +0.4% and −5.7% on
initial render across two runs. That is the expected result: `setOption` runs with
`notMerge: true`, so every update replaces the whole option, every repaint
invalidates everything, and there is no partial repaint left to skip. Dirty rect
pays off for incremental updates, which this render loop does not do.

So it was a correctness regression bought with no reliable gain. Reproduce both
halves with `pnpm run bench:dirty-rect` before proposing it again.

Gating it on "animation is off" was considered and rejected: `useDirtyRect` is an
`init()` option, and the animation decision is data-dependent, so honoring it
would mean disposing and re-initializing the instance whenever a chart crossed a
density threshold — losing brush state and flashing — to buy an effect that
measures as noise.

## Rejected: feeding ECharts through `dataset`

A columnar `option.dataset` + per-series `encode` path was prototyped on this
branch and removed after measurement. It is pixel-identical to the tuple path
but saved only 1–55 ms once the levers above were already applied — against a
permanent second data path and a silent multi-series tooltip bug. Full rationale
and numbers: [dataset.md](./dataset.md).

## Notes and open questions

- **`useDirtyRect` is deliberately off** — see "Rejected: `useDirtyRect`" above.
  Do not re-add it without running `pnpm run bench:dirty-rect`.
- **The option build is not separately memoized, deliberately.** A `useMemo` over
  `chartContext` + `isGrafanaLegend` was tried and removed: the build already sits
  in a `useEffect` keyed on the same memoized `chartContext` (see `Panel.tsx`), so
  it already skipped incidental re-renders — hover, legend interaction. A resize builds the option again only for
  the families with `rebuildOnResize` or `updateAxesOnResize`.
  The memo changed nothing except moving the build onto the render path, which
  delays paint on dense charts.
- **`setOption` still runs with `notMerge: true`**, replacing the option
  outright on every change. That is required because the panel switches across
  chart families with different component structures. It also means the
  "swap data without rebuilding config" optimization is unavailable; capturing it
  would mean moving to `replaceMerge`, a separate and larger change.
- **`sampling: 'lttb'` has not been compared against `'minmax'`.** LTTB
  preserves visual shape; `minmax` preserves extremes, which can matter more for
  spiky monitoring data. Worth revisiting (there is a `@todo` at the call site).
- **Stacked line/area charts under LTTB have a fidelity wart, not a correctness
  bug.** Stack values are computed before sampling — ECharts runs `dataStack` at
  processor priority 900 and `dataSample` at 5000 — so the stacked totals at every
  retained point are right. But each series is sampled independently, and against
  the _raw_ value dimension rather than the stacked one, so bands in a dense stack
  can keep mismatched x positions and the retained points are not chosen from the
  geometry actually drawn. Only bites above the pixel-width gate. Untested.
- **Density is computed once per render per converter.** Dropping the animation
  thresholds removed the second stats call in `panelOption.ts`, and with it the
  incidental coupling where a large heatmap auto-disabled its own animation (its
  numeric frame columns were being counted like series). Both were noted here as
  warts; both are gone.
- **Point markers can still disappear _within_ a series.** The no-drawable-line
  exception above saves a series that would render as nothing, but a series holding
  one contiguous pair plus many gap-isolated points takes the fast path and loses
  the markers on those isolated points. `showSymbol` is per-series, and ECharts
  offers no per-point equivalent of core Grafana's `pointsFilter`, so closing this
  fully would mean splitting a series in two or drawing a companion scatter series.
- **Cartesian does not normalize its options by editor mode.** Unlike
  part-to-whole, a stored `performance.*` value keeps applying after the user
  switches back to Default. Defaults are the fast path so nothing renders worse,
  but it is inconsistent — see the known gap in
  [options-modes.md](./options-modes.md).

# Heatmap against core Heatmap

The cartesian performance levers do not reach the heatmap cell layer. The cell layer has its own fast path, the large mode, from 3,000 cells: see "How the panel draws the cells" below. The row "Heatmap: large mode from 3,000 cells" of the provisioned ECharts Performance dashboard shows it next to core Heatmap. This section records how the ECharts Heatmap panel compares with the core Heatmap panel, and the budget for each measure.

## Method

`pnpm run bench:heatmap-vs-core` opens each panel alone in a running Grafana. The two panels have equal options and get the same generated frame. The command and the definition of each measure are in [scripts/bench/README.md](../scripts/bench/README.md#benchheatmap-vs-core).

The reference operation was on 2026-12-11 with Grafana Enterprise 13.3.0, ECharts 6.1.0, the production build of the plugin, and headless Chromium 159.0.8154.6 on an Apple M4 Pro. The viewport was 1200 by 700 pixels. Each number is the median of five pages after one warmup page.

The times have a resolution of one animation frame, which is approximately 17 ms. Absolute numbers depend on the machine. Compare the ratios.

## Results

| Shape  |   Cells | Panel   | First draw | Resize | Time range | Hover |  Heap |
| ------ | ------: | ------- | ---------: | -----: | ---------: | ----: | ----: |
| dense  |   1,000 | Core    |      32 ms |  17 ms |      12 ms | 17 ms | 28 MB |
| dense  |   1,000 | ECharts |      50 ms |  33 ms |      16 ms | 17 ms | 33 MB |
| dense  |   1,000 | Ratio   |       1.6x |   2.0x |       1.3x |  1.0x |  1.2x |
| dense  |  10,000 | Core    |      41 ms |  17 ms |      13 ms | 16 ms | 29 MB |
| dense  |  10,000 | ECharts |      62 ms |  33 ms |      28 ms | 17 ms | 33 MB |
| dense  |  10,000 | Ratio   |       1.5x |   1.9x |       2.2x |  1.0x |  1.1x |
| dense  | 100,000 | Core    |      99 ms |  70 ms |      49 ms | 14 ms | 38 MB |
| dense  | 100,000 | ECharts |     109 ms |  90 ms |      82 ms | 17 ms | 40 MB |
| dense  | 100,000 | Ratio   |       1.1x |   1.3x |       1.7x |  1.2x |  1.1x |
| dense  | 500,000 | Core    |     345 ms | 255 ms |     174 ms | 16 ms | 68 MB |
| dense  | 500,000 | ECharts |     314 ms | 323 ms |     337 ms | 17 ms | 74 MB |
| dense  | 500,000 | Ratio   |       0.9x |   1.3x |       1.9x |  1.0x |  1.1x |
| sparse |   1,000 | Core    |      33 ms |  16 ms |      10 ms | 16 ms | 28 MB |
| sparse |   1,000 | ECharts |      54 ms |  33 ms |      23 ms | 17 ms | 34 MB |
| sparse |   1,000 | Ratio   |       1.6x |   2.1x |       2.2x |  1.0x |  1.2x |
| sparse |  10,000 | Core    |      44 ms |  19 ms |      19 ms | 16 ms | 29 MB |
| sparse |  10,000 | ECharts |      61 ms |  33 ms |      22 ms | 17 ms | 33 MB |
| sparse |  10,000 | Ratio   |       1.4x |   1.7x |       1.2x |  1.1x |  1.1x |
| sparse | 100,000 | Core    |     111 ms |  84 ms |      54 ms | 16 ms | 39 MB |
| sparse | 100,000 | ECharts |     116 ms |  99 ms |      86 ms | 17 ms | 45 MB |
| sparse | 100,000 | Ratio   |       1.0x |   1.2x |       1.6x |  1.0x |  1.2x |
| sparse | 500,000 | Core    |     473 ms | 339 ms |     244 ms | 16 ms | 76 MB |
| sparse | 500,000 | ECharts |     437 ms | 411 ms |     447 ms | 17 ms | 99 MB |
| sparse | 500,000 | Ratio   |       0.9x |   1.2x |       1.8x |  1.0x |  1.3x |

The calculate-from-data shape was measured on 2026-12-16, on the same machine and with the same versions. "Buckets" is the number of buckets that the panel calculates. "Drawn cells" is the approximate number of buckets that have a value, which is the number of cells that the panel draws.

| Shape     | Buckets | Drawn cells | Panel   | First draw | Resize | Time range |     Hover |  Heap |
| --------- | ------: | ----------: | ------- | ---------: | -----: | ---------: | --------: | ----: |
| calculate |   1,000 |         900 | Core    |      41 ms |  17 ms |      13 ms |     16 ms | 28 MB |
| calculate |   1,000 |         900 | ECharts |      67 ms |  25 ms |      23 ms |     17 ms | 34 MB |
| calculate |   1,000 |         900 | Ratio   |       1.6x |   1.5x |       1.8x |      1.0x |  1.2x |
| calculate |  10,000 |      10,000 | Core    |      59 ms |  28 ms |      31 ms |     15 ms | 30 MB |
| calculate |  10,000 |      10,000 | ECharts |      71 ms |  31 ms |      34 ms |     17 ms | 33 MB |
| calculate |  10,000 |      10,000 | Ratio   |       1.2x |   1.1x |       1.1x |      1.1x |  1.1x |
| calculate | 100,000 |      50,000 | Core    |      90 ms |  51 ms |      56 ms |     13 ms | 38 MB |
| calculate | 100,000 |      50,000 | ECharts |     122 ms |  58 ms |      90 ms | no result | 40 MB |
| calculate | 100,000 |      50,000 | Ratio   |       1.4x |   1.1x |       1.6x | no result |  1.1x |
| calculate | 500,000 |      85,000 | Core    |     133 ms |  68 ms |      95 ms |     12 ms | 57 MB |
| calculate | 500,000 |      85,000 | ECharts |     224 ms |  58 ms |     189 ms |     18 ms | 50 MB |
| calculate | 500,000 |      85,000 | Ratio   |       1.7x |   0.9x |       2.0x |      1.6x |  0.9x |

Read the calculate rows with these limits:

- Do not compare a calculate row with the dense row of the same number. The generated series have only the integer values 0 to 99, so no more than 100 rows have cells. The two largest cases draw 50,000 and 85,000 cells, not 100,000 and 500,000. No row measures the calculate shape with 500,000 drawn cells: see [issue 1012](https://github.com/grafana/dataviz/issues/1012).
- At 100,000 buckets, each of the seven pointer positions of the command is on a gap for the ECharts panel, so the command gives no hover time for that panel.
- With calculate, the first draw and the time range include the calculation of the buckets from 10 raw series. At 500,000 buckets, that input is 1.5 million points.

Before the fix of [issue 1011](https://github.com/grafana/dataviz/issues/1011), the calculation cost the ECharts panel more than core, although the two panels use the same core transformer. In the reference measurement, at 500,000 buckets the ECharts time range was 131 ms longer than its resize, and the core time range was 27 ms longer than its resize. A second operation gave 134 ms and 43 ms. The dense shape does not have this difference. The cause was the conversion of core's dense `heatmap-cells` frame in the ECharts panel: for each of the 500,000 cells it built a string key to find the cell's Y bucket, although a dense frame has one bucket for each Y bound. It also built filtered intermediate arrays for the bucket sizes and checked whether they fit a log scale when the rows scale was not log. The fix precomputes one bucket for each dense Y bound and reuses it for every cell, collects finite bounds in a Set without an intermediate array, skips the log check unless the rows scale is log, and keeps the first frame's cell array instead of copying it.

The fix was measured on 2026-12-30 with Grafana 13.3.0, ECharts 6.1.0, the production build of the plugin, headless Chromium 1260 (Playwright 1.66.1) on a Linux x86_64 machine with an Intel Core i5-4590 CPU in Docker. Before the change, the same machine measured 2.2x core for the time range at 500,000 buckets (711 ms against 322 ms). After the change, two operations measured 1.5x (484 ms against 322 ms in both). Absolute numbers on this machine differ from the reference machine above; compare the ratios.

Two results are not related to the frame shape:

- The first draw of the ECharts panel is approximately 20 ms to 30 ms longer than its redraw at 1,000 and 10,000 cells. This is a fixed cost that does not come from the cells.
  The panel loads its script files (`echarts.js`, 871 KiB, and four other chunks) when its entry file loads, which is before the data arrives. Grafana first renders the panel when the data arrives. A panel that is ready at that time renders with no Suspense fallback. This is necessary because React holds the content back for 300 ms after it shows a fallback.
- The dense shape and the sparse shape are almost equal at each size.

## How the panel draws the cells

Below 3,000 cells (`HEATMAP_LARGE_THRESHOLD`), each cell is one element of an ECharts custom series. One element takes approximately 5 µs to update and paint. One cell of core takes approximately 0.5 µs. Thus this mode is in budget only for some thousand cells.

From 3,000 cells, the panel draws in large mode: the cells of one color are one path (`getLargeBinnedHeatmapSeries`), and the path finds the cell below the pointer for the tooltip. A heatmap with a cartesian overlay does not use the large mode. The differences that a user can see are in the [parity notes of the Heatmap module](../src/modules/heatmap/parity.md#notes--known-limitations).

Before the large mode, on 2026-12-04, a resize took 416 ms at 10,000 cells, 4,407 ms at 100,000 cells and 74,312 ms at 500,000 cells. The heap was 699 MB at 500,000 cells. There were three causes:

- From 3,000 items, ECharts paints 400 items of a series in each animation frame (`progressive`). 10,000 cells took 25 frames.
- For each new option, the panel made two updates and two paints of the chart: one for `setOption`, and one for the action that arms the time brush. `useChartOption` now leaves the update to that action. This applies to each chart that has a time brush, not only to the heatmap.
- Each cell was one element, at 500,000 cells also.

A resize paints the chart two times: zrender paints the elements at the new size, and then ECharts updates and paints them.

In large mode, the cells and the two axes are on a canvas layer below the default layer (`zlevel` -1). A hover of a cell moves the axis pointer and the marker of the color scale, which are on the default layer. With all elements on one layer, each mouse move painted all cells again, which took 60 ms at 500,000 cells, and the tooltip came after that paint. The axes are on the layer of the cells because their split lines must stay below the cells.

## Budgets

Each budget is a ratio of the ECharts panel to the core panel in the same operation.

| Measure    | Budget  |
| ---------- | ------- |
| First draw | 2x core |
| Resize     | 2x core |
| Time range | 2x core |
| Hover      | 2x core |
| Heap       | 2x core |

A time that is no more than 50 ms (three animation frames) longer than the core time is also in budget. The measurement has a resolution of one frame, and ECharts paints one frame after the option change, so a ratio of two small times has no value.

A workflow runs `pnpm run bench:heatmap` on each PR that changes the heatmap module or the shared library. The command fails when a measure is over its budget by a margin of 1.5x. See [scripts/bench/README.md](../scripts/bench/README.md#the-budget-check).

Each measure is in budget at each size, for the dense shape and the sparse shape. The smallest margin is the time range at 500,000 dense cells: 1.9x.

For the calculate shape, the reference table above was measured before the fix of issue 1011. It had one measure at the budget: the time range at 500,000 buckets, at 2.0x (189 ms against 95 ms) and 1.85x (196 ms against 106 ms). In the post-fix measurement above, that ratio is 1.5x (484 ms against 322 ms), which is 160 ms below 2x core, or more than one animation frame. The hover of the ECharts panel at 100,000 buckets has no result.

# Flame graph against core Flame graph

The flame graph chart type of the Hierarchy panel draws each frame as an element of an ECharts custom series, the
method that made the first heatmap slow (#610). This section records how it compares with core Flame graph
(grafana/dataviz#711), and the budget for each measure.

## Method

`pnpm run bench:flame-graph-vs-core` opens each panel alone in a running Grafana, with the method of the heatmap
benchmark. The cases and the measures are in
[scripts/bench/README.md](../scripts/bench/README.md#benchflame-graph-vs-core): profiles of 1k, 10k and 100k rows with
the shape of a CPU profile, and chains of 50, 800 and 2,500 levels.

The reference operation was on 2026-12-16 with Grafana Enterprise 13.3.0, ECharts 6.1.0, the production build of the
plugin, and headless Chromium 159.0.8154.6 on an Apple M5. The viewport was 1200 by 700 pixels. Each number is the
median of five pages after one warmup page.

## Results

| Shape  |    Size | Panel   | First draw | Resize | Time range | Hover |  Zoom | Scroll |  Heap | Canvas |
| ------ | ------: | ------- | ---------: | -----: | ---------: | ----: | ----: | -----: | ----: | -----: |
| rows   |   1,000 | Core    |      45 ms |  31 ms |       6 ms | 12 ms | 11 ms |  17 ms | 31 MB |   1 MB |
| rows   |   1,000 | ECharts |       7 ms |  31 ms |       6 ms | 13 ms |  7 ms |  17 ms | 32 MB |   3 MB |
| rows   |   1,000 | Ratio   |       0.1x |   1.0x |       1.0x |  1.1x |  0.6x |   1.0x |  1.0x |   2.0x |
| rows   |  10,000 | Core    |      53 ms |  31 ms |       1 ms | 12 ms | 10 ms |  17 ms | 36 MB |   2 MB |
| rows   |  10,000 | ECharts |      11 ms |  31 ms |       2 ms | 13 ms |  6 ms |  17 ms | 34 MB |   4 MB |
| rows   |  10,000 | Ratio   |       0.2x |   1.0x |       1.4x |  1.1x |  0.6x |   1.0x |  0.9x |   2.0x |
| rows   | 100,000 | Core    |     148 ms |  31 ms |       9 ms | 12 ms | 10 ms |  17 ms | 99 MB |   2 MB |
| rows   | 100,000 | ECharts |      24 ms |  31 ms |      12 ms | 13 ms |  6 ms |  17 ms | 48 MB |   5 MB |
| rows   | 100,000 | Ratio   |       0.2x |   1.0x |       1.3x |  1.1x |  0.6x |   1.0x |  0.5x |   2.0x |
| levels |      50 | Core    |      46 ms |  31 ms |       8 ms | 12 ms |   n/a |  17 ms | 30 MB |   2 MB |
| levels |      50 | ECharts |      10 ms |  31 ms |       7 ms | 13 ms |  7 ms |  17 ms | 31 MB |   5 MB |
| levels |      50 | Ratio   |       0.2x |   1.0x |       0.9x |  1.1x |   n/a |   1.0x |  1.0x |   2.0x |
| levels |     800 | Core    |      43 ms |  31 ms |       6 ms | 13 ms |   n/a |  17 ms | 31 MB |  38 MB |
| levels |     800 | ECharts |       7 ms |  31 ms |       7 ms | 13 ms |  7 ms |  17 ms | 31 MB |   7 MB |
| levels |     800 | Ratio   |       0.2x |   1.0x |       1.0x |  1.0x |   n/a |   1.0x |  1.0x |   0.2x |
| levels |   2,500 | Core    |      57 ms |  31 ms |       5 ms | 13 ms |   n/a |  17 ms | 32 MB | 120 MB |
| levels |   2,500 | ECharts |       6 ms |  31 ms |       5 ms | 13 ms |  7 ms |  17 ms | 31 MB |   7 MB |
| levels |   2,500 | Ratio   |       0.1x |   1.0x |       0.9x |  1.0x |   n/a |   1.0x |  1.0x |   0.1x |

Core draws a chain of frames with one value as one bar, so a chain has no core zoom (`n/a`). Core shows its top table
next to the flame graph, so its canvas is about half as wide.

## How the panel draws the frames

- A hover paints nothing, as in core. A frame has no emphasis state (`emphasisDisabled` in `getFlameGraphSeries`).
  Before, the `highlight` of each hover changed the state of the hovered frame, and ECharts painted all frames again:
  3,201 canvas calls and a clear of the whole canvas (20.2 million pixels) for each hover of a chain of 800 levels.
- A chart that is higher than three panels draws only a window of three panels around the rows in view (`EChart`).
  The box scrolls the window. When the rows in view come to less than half a panel from the edge of the window, the
  window moves and the chart draws it again. Before, the canvas was as high as the chart, up to the largest canvas of
  the browser: a resize of a chain of 2,500 levels took 182 ms (core 32 ms), its canvas took 144 MB, and the chart
  showed 1,489 of the 2,500 levels at a pixel ratio of 1.

## Budgets

The budgets of the heatmap apply: 2x core for the first draw, the resize, the time range, the hover and the heap, or a
time that is no more than 50 ms longer than the core time.

Each measure is in budget at each size. The zoom, the scroll and the canvas have no budget. The zoom of core is an
item of a menu, the longest frame of a scroll is one animation frame for both panels, and the canvas memory follows
the width of the canvas.
