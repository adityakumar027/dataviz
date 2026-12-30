# Status history editor option parity

Compares the ECharts **Status history** module ([module.tsx](./module.tsx)), rendering
`seriesType: custom`, against core Grafana's **Status history** panel
([`public/app/plugins/panel/status-history/module.tsx`](https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/status-history/module.tsx)).

The panel uses the chart module of the [state timeline](../state-timeline/parity.md) in core's
Samples mode: one cell per sample, never merged. The `status-history` chart family selects the mode.
The frame format is in [data-plane/timeline.md](../../../data-plane/timeline.md#samples-mode). The
option paths and defaults are core's.

## Coverage columns

- **Regression test**: `canvas:` names a case in the [canvas snapshot suite][canvas] (recorded draw
  calls). `integration:` names a case in the [integration suite][integration], which compares
  renders. `unit:` names a data prep, option or tooltip test. `—` means no test.
- **Demo panel**: the ECharts panel in the [core parity dashboard][db-parity], which puts core's
  panel on the left and this panel on the right with the same query and options. Live links assume
  `docker compose up` on the default `GRAFANA_PORT` (`http://localhost:3001`).

## Panel options

| Core Grafana option             | ECharts equivalent                                                                                                                                                     | Status        | Regression test                                                                                                                                                                                                                                                                                                                                                                      | Demo panel                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Show values (Auto/Always/Never) | `showValue`, default Auto. The text is always centred                                                                                                                  | Supported     | [integration: centres the value text on each cell][integration], [integration: draws the value text of each sample, not merged step labels][integration]                                                                                                                                                                                                                             | [parity dashboard][db-parity] · [#100][live-100] |
| Row height                      | `rowHeight`, default 0.9                                                                                                                                               | Supported     | [canvas: status grid of numbers in threshold colours][canvas]                                                                                                                                                                                                                                                                                                                        | [parity dashboard][db-parity] · [#112][live-112] |
| Column width                    | `colWidth`, default 0.9 of the first sample interval                                                                                                                   | Supported     | [canvas: column width 0.5][canvas], [integration: draws narrower cells with a lower colWidth, on the same centres][integration], [unit: centres a cell of cellWidth on each sample time][options]                                                                                                                                                                                    | [parity dashboard][db-parity] · [#112][live-112] |
| Page size (enable pagination)   | `perPage`, no default. Page buttons below the chart. The legend lists the states of the page                                                                           | Supported     | [integration: shows the lanes of the selected page after a change of page][integration]                                                                                                                                                                                                                                                                                              | [parity dashboard][db-parity] · [#114][live-114] |
| Legend                          | Read-only `VizLegend`: threshold steps, or state colours                                                                                                               | Supported     | [unit: lists threshold steps in threshold colour mode][prepare]                                                                                                                                                                                                                                                                                                                      | [parity dashboard][db-parity] · [#101][live-101] |
| Tooltip mode                    | Single, All and Hidden. The sample time and value, no duration. All lists each lane that has a cell at the time under the pointer. Sort and hide zeros are not applied | Partial       | [unit: shows the sample time and the lane value only in samples mode][tooltip] · [integration: lists the cell of each lane at the hovered time in the All tooltip][tooltip-int], [integration: shows the cells at the pointer and the sample time in the second half of a cell in the All tooltip][tooltip-int], [integration: hides the All tooltip between two cells][tooltip-int] | [parity dashboard][db-parity] · [#100][live-100] |
| Dashboard Graph tooltip         | Crosshair, and the nearest sample in the shared tooltip. See "Differences from core"                                                                                   | Partial       | [integration: lists the nearest sample of a Status history for a time between two cells][sync]                                                                                                                                                                                                                                                                                       | [shared crosshair dashboard][db-sync]            |
| Annotations                     | —                                                                                                                                                                      | Not supported | —                                                                                                                                                                                                                                                                                                                                                                                    | —                                                |

## Field options

| Core Grafana option   | ECharts equivalent                                       | Status        | Regression test                                                                                                    | Demo panel                                       |
| --------------------- | -------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Line width            | `custom.lineWidth`, default 1. Border inside the cell    | Supported     | [canvas: status grid of numbers in threshold colours][canvas], [canvas: string states with value mappings][canvas] | [parity dashboard][db-parity] · [#112][live-112] |
| Fill opacity          | `custom.fillOpacity`, default 70                         | Supported     | [unit: names lanes by display name and applies fillOpacity to the value colour][prepare]                           | [parity dashboard][db-parity] · [#100][live-100] |
| Color scheme          | Grafana `field.display`, default Thresholds              | Supported     | [canvas: status grid of numbers in threshold colours][canvas]                                                      | [parity dashboard][db-parity] · [#101][live-101] |
| Value mappings        | Grafana `field.display`; mapped `null`/`NaN` draw a cell | Supported     | [canvas: string states with value mappings][canvas], [unit: draws no cell for undefined, null or NaN][prepare]     | [parity dashboard][db-parity] · [#108][live-108] |
| Thresholds            | Grafana `field.display`; never merged by step            | Supported     | [unit: does not merge threshold steps][prepare]                                                                    | [parity dashboard][db-parity] · [#103][live-103] |
| Data links            | Grafana `getLinks`, also with One click                  | Supported     | [integration: shows the link of the hovered item, and a click opens it with no pin: %s][one-click]                 | [parity dashboard][db-parity] · [#115][live-115] |
| Axis placement, width | —                                                        | Not supported | —                                                                                                                  | —                                                |
| Hide in area          | —                                                        | Not supported | —                                                                                                                  | —                                                |

## Data shapes

| Shape                             | Status    | Regression test                                                                                                                                                                      | Demo panel                                       |
| --------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| One cell per sample, never merged | Supported | [integration: draws one cell per sample and never merges, even with mergeValues on][integration], [unit: draws one cell per sample, never merged, even with mergeValues on][prepare] | [parity dashboard][db-parity] · [#112][live-112] |
| Edge cells in full (axis padding) | Supported | [integration: draws every cell at the same width: the half-interval axis padding keeps the edge cells whole][integration]                                                            | [parity dashboard][db-parity] · [#112][live-112] |
| Booleans                          | Supported | —                                                                                                                                                                                    | [parity dashboard][db-parity] · [#110][live-110] |
| No data                           | Supported | —                                                                                                                                                                                    | [parity dashboard][db-parity] · [#111][live-111] |

## Differences from core

- **Too many points.** Core shows "Too many points to visualize properly" when a frame has more
  rows than half the panel width. This panel draws the cells. The chart module does not get the
  panel width. Issue #100.
- **X axis ticks.** Core puts the ticks on the sample times. ECharts puts them on round times, so
  a tick can sit between two cells. Issue #101.
- **Last X axis label.** A tick at the right edge can have its label cut ("16:0"). Issue #120.
- **Data links.** The differences of the state timeline apply. See
  [its parity doc](../state-timeline/parity.md#differences-from-core).
- **Shared crosshair and shared tooltip.** Core draws no line. It lightens the cells at the time of the
  other panel. This panel draws the line and does not lighten the cells. Core hides the shared tooltip in
  the space between two cells. This panel keeps the tooltip of the nearest sample there, so the tooltip
  does not flicker when the pointer moves. A time more than half of a column from each sample shows no
  tooltip, as core.
- The state timeline differences also apply: hover and density. See
  [its parity doc](../state-timeline/parity.md#differences-from-core).

[canvas]: ../../lib/components/status-history.canvas.test.tsx
[integration]: ../../lib/components/status-history.integration.test.tsx
[prepare]: ../../lib/grafana/timeline/prepareTimeline.test.ts
[options]: ../../lib/echarts/options/timeline.test.ts
[tooltip]: ../../lib/echarts/tooltip/timeline.test.ts
[tooltip-int]: ../../lib/components/timeline-tooltip.integration.test.tsx
[sync]: ../../lib/components/cursor-sync.integration.test.tsx
[one-click]: ../../lib/components/one-click-links.integration.test.tsx
[db-parity]: ../../../provisioning/dashboards/timeline/status-history-core-parity.json
[db-sync]: ../../../provisioning/dashboards/cursor-sync.json
[live-100]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=100
[live-101]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=101
[live-103]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=103
[live-108]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=108
[live-110]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=110
[live-111]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=111
[live-112]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=112
[live-114]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=114
[live-115]: http://localhost:3001/d/echarts-status-history-parity?viewPanel=115
