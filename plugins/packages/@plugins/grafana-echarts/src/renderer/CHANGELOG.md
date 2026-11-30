# Changelog

## [0.10.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.9.0...grafana-echarts-renderer/v0.10.0) (2026-11-30)


### 🎉 Features

* **echarts:** Renderer draws the stat panel ([#257](https://github.com/grafana/dataviz/issues/257)) ([#324](https://github.com/grafana/dataviz/issues/324)) ([14011d8](https://github.com/grafana/dataviz/commit/14011d8f50909d54c3cb0b92cedc804e2e764f95))

## [0.9.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.8.0...grafana-echarts-renderer/v0.9.0) (2026-11-30)


### 🎉 Features

* **ECharts:** Cartesian gradient modes ([#318](https://github.com/grafana/dataviz/issues/318)) ([c4f068d](https://github.com/grafana/dataviz/commit/c4f068d124c2b179f623d3823a5993e0b10991d5))


### 🐛 Bug Fixes

* **echarts:** remove axis breaks from the binned heatmap bucket axis ([#180](https://github.com/grafana/dataviz/issues/180)) ([#312](https://github.com/grafana/dataviz/issues/312)) ([21cf47b](https://github.com/grafana/dataviz/commit/21cf47bba4527517f5345cadc0f0f6fd218a3799))
* **geo:** guard non-string config.src in getLayerSrc ([#334](https://github.com/grafana/dataviz/issues/334)) ([987dc0c](https://github.com/grafana/dataviz/commit/987dc0c4a07ef68206d5a7ccefb7396715bbd3fb))
* **relation:** graph moving when layout not changing, missing force layout tests ([3208b53](https://github.com/grafana/dataviz/commit/3208b53193a8b31f5344d34cb7215d8b074a9378))

## [0.8.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.7.1...grafana-echarts-renderer/v0.8.0) (2026-11-24)


### 🎉 Features

* **echarts:** add Fill below to for cartesian line series ([#121](https://github.com/grafana/dataviz/issues/121)) ([#317](https://github.com/grafana/dataviz/issues/317)) ([f628dee](https://github.com/grafana/dataviz/commit/f628deeb80667f48163033255578b7406bd224d3))


### 🐛 Bug Fixes

* **echarts:** draw sparse heatmap-cells frames on a log 2 Y axis ([#304](https://github.com/grafana/dataviz/issues/304)) ([#315](https://github.com/grafana/dataviz/issues/315)) ([d27a636](https://github.com/grafana/dataviz/commit/d27a6364cd323973154baf232152e4c2678af157))

## [0.7.1](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.7.0...grafana-echarts-renderer/v0.7.1) (2026-11-24)


### 🐛 Bug Fixes

* **echarts:** hide heatmap bucket axis labels that overlap ([#305](https://github.com/grafana/dataviz/issues/305)) ([#313](https://github.com/grafana/dataviz/issues/313)) ([865ccbf](https://github.com/grafana/dataviz/commit/865ccbf410c07372dfd0b62178c09cd68be6aefb))
* **echarts:** keep core Heatmap options on a change ([#314](https://github.com/grafana/dataviz/issues/314)) ([1af7515](https://github.com/grafana/dataviz/commit/1af7515bab375bf6056b1e1f548fbe47bdc28531))

## [0.7.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.6.0...grafana-echarts-renderer/v0.7.0) (2026-11-19)


### 🎉 Features

* **echarts:** send a chart point to chat from the tooltip ([139d864](https://github.com/grafana/dataviz/commit/139d864b435eeb565506a7737f122ac5fb9a0809))
* **echarts:** stat panel init ([410b7f1](https://github.com/grafana/dataviz/commit/410b7f19e8649067a6c69139c59a83c165dd7ff8))

## [0.6.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.5.0...grafana-echarts-renderer/v0.6.0) (2026-11-19)


### 🎉 Features

* **ECharts:** Renderer draws the gauge panel, on viz contract 1.10.0 ([#242](https://github.com/grafana/dataviz/issues/242)) ([301ccdc](https://github.com/grafana/dataviz/commit/301ccdcb9a7505091c1ccaf5896ad3e387988b0e))

## [0.5.0](https://github.com/grafana/dataviz/compare/grafana-echarts-renderer/v0.4.0...grafana-echarts-renderer/v0.5.0) (2026-11-19)


### 🎉 Features

* **ECharts:** Gauge panel (beta) ([#240](https://github.com/grafana/dataviz/issues/240)) ([8e86401](https://github.com/grafana/dataviz/commit/8e86401293cfab7148d88326d11da4bf56d8c884))
* **echarts:** request new data when the Renderer time range changes ([5112921](https://github.com/grafana/dataviz/commit/51129212d476c9d06935df5c8de97fb7f7c5f6b5))

## [0.4.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.3.1...grafana-echarts-renderer/v0.4.0) (2026-11-17)


### 🎉 Features

* **echarts:** keep the legend changes of the user after update ([#209](https://github.com/grafana/dataViz/issues/209)) ([#227](https://github.com/grafana/dataViz/issues/227)) ([ed28227](https://github.com/grafana/dataViz/commit/ed28227f9807e482d9b4a697cd029cbbddf5013b))

## [0.3.1](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.3.0...grafana-echarts-renderer/v0.3.1) (2026-11-17)


### 🐛 Bug Fixes

* **ci:** check only the plugins a PR changes, and update clock-panel to @grafana/* 13.3.0 ([#228](https://github.com/grafana/dataViz/issues/228)) ([641ee4b](https://github.com/grafana/dataViz/commit/641ee4ba7c67f02710639e3286b11286a271f287))

## [0.3.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.2.1...grafana-echarts-renderer/v0.3.0) (2026-11-17)


### 🎉 Features

* **echarts:** remove @grafana/runtime from the Renderer bundle ([#140](https://github.com/grafana/dataViz/issues/140)) ([#211](https://github.com/grafana/dataViz/issues/211)) ([73d4df0](https://github.com/grafana/dataViz/commit/73d4df0f215c560d18737a60573a3a9cc0fc0959))

## [0.2.1](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.2.0...grafana-echarts-renderer/v0.2.1) (2026-11-16)


### 🐛 Bug Fixes

* **ECharts:** Renderer ignores a late finished event from an earlier … ([#195](https://github.com/grafana/dataViz/issues/195)) ([47af7e4](https://github.com/grafana/dataViz/commit/47af7e4a492b656eece8a9248a6ad34dda654e03))

## [0.2.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.1.0...grafana-echarts-renderer/v0.2.0) (2026-11-16)


### ⚠ BREAKING CHANGES

* **echarts:** read viz contract 1.7.0 and give each refresh an id ([#210](https://github.com/grafana/dataViz/issues/210))

### 🎉 Features

* **echarts:** read viz contract 1.7.0 and give each refresh an id ([#210](https://github.com/grafana/dataViz/issues/210)) ([5404df7](https://github.com/grafana/dataViz/commit/5404df78a184ca75527e4b40ba8914f6f735e58c))

## [0.1.0](https://github.com/grafana/dataViz/compare/grafana-echarts-renderer/v0.0.1...grafana-echarts-renderer/v0.1.0) (2026-11-13)


### 🎉 Features

* **CI:** release tagged versions of the Renderer ([#196](https://github.com/grafana/dataViz/issues/196)) ([#197](https://github.com/grafana/dataViz/issues/197)) ([f124035](https://github.com/grafana/dataViz/commit/f124035147b76572eb3120304168fe4eba87fa20))

## Changelog
