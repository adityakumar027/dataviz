# Hierarchy (treemap, sunburst, flame graph) editor option parity

Covers the ECharts **Hierarchy** module ([module.tsx](./module.tsx)), which draws three variants from one tree model
([data-plane/hierarchy.md](../../../data-plane/hierarchy.md)):

| Variant         | ECharts series | Reads as                                                                    |
| --------------- | -------------- | --------------------------------------------------------------------------- |
| **Treemap**     | `treemap`      | Nested rectangles. The area of a rectangle is the value of the node.        |
| **Sunburst**    | `sunburst`     | Rings. The top level is the centre ring, and the angle of an arc its value. |
| **Flame graph** | `custom`       | Rows, with the root at one edge. The width of a frame is its value.         |

The variants read the same `HierarchyData`, so the "Chart type" option draws one data set in three ways.

## Core Grafana equivalent

Core Grafana has **no treemap panel and no sunburst panel**. Thus those two variants have no parity target. This
document records the query shapes that the module reads, each option in the editor, and the options that do nothing.

Core has a **Flame graph** panel. The Flame graph chart type draws the same frames with the same widths and order:

| Part               | Core Flame graph                                            | Flame graph chart type                                  |
| ------------------ | ----------------------------------------------------------- | ------------------------------------------------------- |
| Direction          | The root is at the top.                                     | The Direction option: root at top (default) or bottom.  |
| Row height         | 22 px. The panel scrolls.                                   | The same. After a zoom, only the rows of its branch.    |
| Frame under 0.5 px | Not drawn, with the frames below it.                        | The same.                                               |
| Frame up to 10 px  | One muted color, no label.                                  | The same.                                               |
| Label              | From 20 px. Name and value, cut at the edge of the frame.   | From 20 px. The Labels option, cut at a character.      |
| Symbol label       | With the import path (default) or without it.               | The same rule, but the label is never empty.            |
| Text align         | A name that does not fit shows its start or its end.        | The same.                                               |
| Groups             | A chain of frames with almost one value is one bar.         | **None.** Each frame has a bar, as "Expand all groups". |
| Hover              | A tooltip. The frame does not change.                       | The same.                                               |
| Focus              | "Focus block" in the menu of a frame. A refresh removes it. | A click on a frame. A refresh keeps it.                 |
| Color              | By package name (default) or by value.                      | Classic palette (default) by package, or by value.      |
| Diff profile       | Green to red, by the change of the share of a frame.        | The same widths, colors and tooltip values.             |

These parts of core Flame graph are not in this module: search, sandwich view, the top table, and the color blind
colors of a diff profile. Use core Flame graph when you need them.

## Query shapes

`frameToHierarchy` ([converters/hierarchy.ts](../../lib/echarts/converters/hierarchy.ts)) reads these shapes. The first
flame graph frame wins. With no flame graph frame, each frame that has a number field is read.

| Shape                                                   | Example                               | Result                                                                                 |
| ------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------- |
| Flame graph frame (`level`, `value`, `label`, `self`)   | Pyroscope, TestData Flame Graph       | A tree with the levels of the frame. The Levels option does nothing.                   |
| Table: text fields and a number field                   | SQL `GROUP BY region, country`        | One level for each text field, in field order. One leaf for each row.                  |
| Table: one text field and a number field                | SQL `GROUP BY service`                | One level. One node for each row.                                                      |
| One frame for each series, labels on the number field   | Prometheus instant query, Time series | One node for each series, with the name of the series. Levels option: labels as levels |
| Time series: a time field, number fields, no text       | Prometheus range query                | One node for each series, with the Calculation of the Value options (default Last \*). |
| Time series, long format: time, text and number fields  | SQL with a time column and a category | One leaf for each row. The text fields are the levels. No calculation.                 |
| Table with many number fields                           | SQL with two aggregates               | The first number field is read, or the field that the Fields option selects.           |
| Names with a separator (`a.b.c`), parent and id columns | Graphite names, an organization chart | Not read as levels.                                                                    |

A frame with no number field gives the Grafana error view ("Data is missing a number field"). A flame graph frame
with a missing field or a level jump gives a data issue with the steps to correct it
([hierarchyIssue.ts](../../lib/echarts/charts/hierarchyIssue.ts)).

## Panel options

| Option (path)                          | Treemap  | Sunburst | Flame graph | Notes                                                                                                                                                                                                                                                           |
| -------------------------------------- | -------- | -------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chart type (`seriesType`)              | Yes      | Yes      | Yes         | `treemap` (default), `sunburst` or `flamegraph`.                                                                                                                                                                                                                |
| Levels (`hierarchyLevels`)             | Yes      | Yes      | Yes         | Names of text fields or labels, top level first. Empty (default): each text field is a level. Does nothing for a flame graph frame.                                                                                                                             |
| Levels shown (`hierarchyLeafDepth`)    | Yes      | **None** | **None**    | ECharts `leafDepth`, default 5. The treemap shows this number of levels. A click on a parent shows the levels below it. The editor hides it for the sunburst and the flame graph.                                                                               |
| Direction (`flameGraphDirection`)      | **None** | **None** | Yes         | `rootAtTop` (default) as core, or `rootAtBottom` as the classic flame graph. A chart that is higher than the panel opens at the root. The editor shows it for the flame graph only.                                                                             |
| Sort (`sort`)                          | Yes      | Yes      | **None**    | ECharts `sort`. Descending (default), Ascending, or None: the nodes keep the order of the data. The same path and values as the pie option.                                                                                                                     |
| Labels (`displayLabels`)               | Yes      | Yes      | Yes         | ECharts `label.formatter`. Name (default), Value, Percent. The value has the unit of the field. The percent is the share of the total. No selection hides the labels. A treemap header always shows the name first. The same path and values as the pie option. |
| Symbol label (`flameGraphSymbolLabel`) | **None** | **None** | Yes         | `full` (default) or `name`, as core. `name` removes the import path: `net/http.(*conn).serve` shows `http.(*conn).serve`. The tooltip, the color and the overrides use the full name. The editor shows it for the flame graph only.                             |
| Text align (`flameGraphTextAlign`)     | **None** | **None** | Yes         | `left` (default) or `right`, as core. `right` shows the end of a name that does not fit, without the value and the percent. A name that fits starts at the left. The editor shows it for the flame graph only.                                                  |
| Value options: Show, Limit             | Yes      | Yes      | Yes         | Calculate (default): one node for each time series. All values: one node for each row, up to Limit (default 25, time series only).                                                                                                                              |
| Value options: Calculation             | Yes      | Yes      | Yes         | The value of a time series. Default Last \*, as core Stat. Does nothing for a table frame or a flame graph frame.                                                                                                                                               |
| Value options: Fields                  | Yes      | Yes      | Yes         | The number fields that give the values. Empty (default): the number fields. Does nothing for a flame graph frame.                                                                                                                                               |
| Legend: Visibility, Mode, Placement    | Yes      | Yes      | Yes         | The legend lists the top-level nodes only.                                                                                                                                                                                                                      |
| Legend: Limit (`legend.limit`)         | Yes      | Yes      | Yes         | The shared legend component applies it.                                                                                                                                                                                                                         |
| Legend: Values (`legend.calcs`)        | **None** | **None** | **None**    | A node has one value, so the legend has no calculation. Table mode shows the names only.                                                                                                                                                                        |
| Tooltip mode (`tooltip.mode`)          | Yes      | Yes      | Yes         | Single or Hidden. A hover is always one node, so the editor does not show All.                                                                                                                                                                                  |
| Tooltip max width (`tooltip.maxWidth`) | Yes      | Yes      | Yes         | The shared tooltip applies it.                                                                                                                                                                                                                                  |

### Why these three ECharts options

The data of an observability dashboard is a tree of labels (cluster, namespace, pod) with one value. The dashboard
refreshes, and it is frequently on a wall screen. Each option answers one need of that use:

- **Labels.** A wall screen has no hover, so the value and the share must be on the node.
- **Sort.** Descending answers "what is the largest". None keeps each node in its place on each refresh, and the
  chart agrees with the legend, which lists the nodes in the order of the data.
- **Levels shown.** With many leaves (thousands of pods), the user sees the top levels first and drills down.

The other series options are not panel options. The Grafana color scheme owns the color, so `visualDimension`,
`colorSaturation` and `levels[].color` are not used. `roam` is off, because a scroll must scroll the dashboard.
`squareRatio`, `startAngle`, `radius` and `label.rotate` change the look only.

### Legend interactions

- A click on a legend item hides or shows a top-level node (`custom.hideFrom`), as core Pie chart hides a slice. The
  "Of total" percent of the tooltip uses the visible nodes only.
- The color picker of a legend item writes a fixed color override by node name.
- Nodes with the same name share the legend toggle and the color override.

### Drill down

- **Treemap.** A click on the header of a parent node zooms to it. After a drill down, the breadcrumb starts with
  "All"; a click on it goes back to the top level. The top level has no breadcrumb. The breadcrumb shows only while
  the data has the drilled-down node; when a refresh removes it, the chart shows the top level without a breadcrumb.
  The view root is view state only and is not saved.
- **Sunburst.** No drill down (grafana/dataviz#727).
- **Flame graph.** A click on a frame makes it as wide as the chart. The frames between it and the root stay, and a click
  on one of them zooms out to it. The chart then has only the rows of this branch, so a deeper branch next to it adds no
  empty rows. Core Flame graph keeps the height of the full profile. The Reset zoom button shows all frames again. A
  click on the focused frame pins its tooltip.

## Standard (field-config) options

The options apply to the value field: the `value` field of a flame graph frame, or the first number field of each
flat frame. A by-value color scheme comes from the value field of the first frame. In the flame graph, the classic
palette (default) gives each package one color, as core Flame graph. Each other color scheme colors the frames as
the treemap. A diff profile shows the change of each frame with each color scheme.

| Option                           | Effect                                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Color scheme                     | Fixed color override: wins, by node name. By-value scheme (continuous, thresholds): each node from its value. Other schemes: each top-level node, as one series.                                             |
| Thresholds                       | Colors each node when the color scheme is "From thresholds".                                                                                                                                                 |
| Min / Max, Field min/max         | The range of a continuous color scheme.                                                                                                                                                                      |
| Unit, Decimals                   | Tooltip values, and the Value part of the Labels option. The percent has no decimals.                                                                                                                        |
| No value                         | Tooltip text of a node with no value.                                                                                                                                                                        |
| Value mappings                   | Tooltip text, and the color of a node with a by-value color scheme.                                                                                                                                          |
| Display name                     | The name of a node from a frame with no level (one frame for each series). **None** for a node that a text field or a label names, and for a flame graph frame.                                              |
| Data links                       | The footer of a pinned tooltip, for a node with a source row. A parent node of the flat path has no row and no links.                                                                                        |
| Ad-hoc filters                   | The footer of a pinned tooltip, as the shared tooltip gives them.                                                                                                                                            |
| Hide in area (`custom.hideFrom`) | The legend toggle writes it. It hides a top-level node. In a "Fields with name" override that names a node, Legend removes the legend item of a top-level node, and Tooltip removes the tooltip of the node. |

## Options that do nothing

- **Legend values (`legend.calcs`)** for both variants.
- **Levels** for a flame graph frame.
- **Display name** for a node that a text field or a label names.
- **Levels shown** for the sunburst and the flame graph. They show all levels.
- **Direction** for the treemap and the sunburst.
- **Sort** for the flame graph. The frames keep the order of the data, which is the order of the call stack.
- **Symbol label** and **Text align** when the Labels option has no Name.
- **Color scheme** and a fixed color override by name for the flame graph of a diff profile. It shows the change of
  each frame.

## Notes / known limitations

- **A parent is the sum of its leaves** on the flat path. The sum has no meaning for a percent or a mean. A by-value
  color scheme colors the parent from the sum.
- **Rows with the same full path stay as separate leaves.** They are not summed. Thus, when the Levels option has
  fewer names than the data has dimensions, a name shows two or more times. Sum in the query (`sum by`, `GROUP BY`).
- **A text field that is empty in each row** is not a level when the Levels option is empty.
- **A row with an empty name on the last level** is a leaf with the name of the number field, below its parent.
- **A name in Levels that the data does not have** gives an empty name on that level. When the data has none of the
  names, each text field is a level, as with an empty option.
- **Show: All values with an empty Limit shows the first 25 rows of the time series**, as core Stat does. The rows
  after the limit are not drawn, and the panel shows no notice. A table frame has no default limit: each row is
  drawn until the Limit option has a value.
- **A Calculation that gives no number** (for example All unique values) gives a data issue with the steps to
  correct it, when the data has a time series.
- **The treemap shows 5 levels at one time** by default (the Levels shown option). Drill down to see the deeper
  levels.
- **A small node shows a part of its label, or no label.** A sunburst arc drops the percent first, then the value,
  and hides the label when the name does not fit. A treemap tile drops the last lines and cuts a long line with `...`.
- **The color is the size.** The first number field gives the size and the by-value color. A second number field for
  the color is in grafana/dataviz#726.
- **Tooltip percent.** "Of total" is the share of the visible top-level nodes. "Of parent" is the share of the parent
  node. For a flame graph frame, `self` is shown and is not a part of the percent.

## ECharts API support

High-level [ECharts option](https://echarts.apache.org/en/option.html) components that this module uses. See
[hierarchy.ts](../../lib/echarts/families/hierarchy.ts) for the registered runtime surface.

| ECharts API                             | Status          | Notes                                                                                                                        |
| --------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `series-treemap`                        | Supported       | `upperLabel` headers, `breadcrumb` after a drill down, `leafDepth`, `sort`. `roam` and the ECharts `nodeClick` zoom are off. |
| `series-sunburst`                       | Partial         | `sort`. No `levels`, no `nodeClick` drill down.                                                                              |
| `series-custom`                         | Supported       | The flame graph. One data item for each frame of 0.5 px or more.                                                             |
| `series-tree`                           | Not implemented | One root for each series, and the value does not set the size. See data-plane/hierarchy.md.                                  |
| `tooltip`                               | Supported       | Content from a React `@grafana/ui` `VizTooltip` overlay: value, self, percent of total and parent.                           |
| `legend`                                | Not used        | The Grafana DOM legend lists the top-level nodes.                                                                            |
| `visualMap`, `levels[].visualDimension` | Not implemented | Node colors come from the Grafana color scheme.                                                                              |
| `label.formatter`                       | Supported       | The Labels option: name, value and percent. Also `upperLabel.formatter` for the treemap headers.                             |
| `animation`                             | Partial         | Off by default, as in each family.                                                                                           |
