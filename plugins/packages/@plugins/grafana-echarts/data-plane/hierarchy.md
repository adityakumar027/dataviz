# Hierarchy model

The hierarchy model is a **value-weighted tree**: every node has a name and a
number, and children nest inside their parent. It backs the three render variants
of the hierarchy family panel:

- **Treemap** (nested rectangles, the panel default) — `getTreemapSeries` in
  `src/lib/echarts/options/hierarchy.ts`
- **Sunburst** (radial rings) — `getSunburstSeries` in the same file
- **Flame graph** (one row for each level) — `getFlameGraphSeries` in
  `src/lib/echarts/options/flameGraph.ts`

The variants are built by the same chart module
(`src/lib/echarts/charts/hierarchy.ts`), which picks the variant from the
panel-level `ctx.seriesType`, and all consume one converter,
`frameToHierarchy` (`src/lib/echarts/converters/hierarchy.ts`). The converter
returns a chart-agnostic model — `HierarchyData` (`{ roots: HierarchyNode[] }`)
where each `HierarchyNode` is `{ name, value, self?, children? }`.

ECharts also has a `tree` series, and `'tree'` is a member of the `SeriesType`
union in `src/editor/types.ts`, but **no tree chart module ships**:
`hierarchySeriesTypes` is `['treemap', 'sunburst', 'flamegraph']`
(`src/editor/constants.ts`) and `resolveChartModule`
(`src/lib/echarts/charts/registry.ts`) throws for any unregistered type. The
reason is a property of the ECharts series, not of the data — see
[ECharts data specification](#echarts-data-specification) below.

## Grafana data plane equivalent

There is no hierarchy kind in the data plane contract, and the converter never
looks at `frame.meta.type`. It accepts **two unrelated input shapes**:

1. A **flame-graph nested-set frame** — out of contract, routed by
   `frame.meta.preferredVisualisationType`. This is the only Grafana frame
   format that carries the levels in the rows; see the
   [flame graph spec](./flame-graph.md) for the full field contract.
2. A **flat frame** — the **Numeric** kind
   (https://grafana.com/developers/dataplane/numeric), or a time series
   (https://grafana.com/developers/dataplane/timeseries). The levels come from
   the string fields of the frame or from the labels of the value field. With
   one string field or none, the tree has one level: a part-to-whole chart
   drawn as rectangles or rings. Compare
   [part-to-whole.md](./part-to-whole.md).

## Detection

`frameToHierarchy` runs `frames.find(isFlameGraphFrame)` first; the **first**
matching frame takes the nested-set path. If no frame matches, every frame falls
through to the flat categorical path.

`isFlameGraphFrame` returns true when either of the following holds:

- `frame.meta.preferredVisualisationType === 'flamegraph'` — the canonical
  Grafana signal, or
- the frame has a `level` field of type `number`, **and** a `value` field of
  type `number`, **and** a field named `label` **of any type**.

Note the asymmetry: `level` and `value` are name- **and** type-checked, `label`
is name-checked only. A frame with a numeric or enum column named `label`
satisfies the shape check.

The field-shape fallback exists because provisioned TestData `csv_content`
frames cannot set `meta.preferredVisualisationType`. Two panels in
`provisioning/dashboards/hierarchy.json` ("Treemap (flame-graph nested set)" and
"Sunburst (flame-graph nested set)") feed the CSV
`level,value,self,label` and rely on it. The third pair of panels in that
dashboard feeds `category,value` and exercises the flat path; a fifth panel uses
the TestData `flame_graph` scenario, which carries the meta signal (the unit
fixture in `src/lib/echarts/converters/hierarchy.test.ts` mirrors that frame,
meta signal and enum `label` included).

### Suggestions

`isFlameGraphFrame` has a second caller: `hasFlameGraphFrame`
(`src/lib/echarts/charts/fitness.ts`) applies it to `summary.rawFrames`, so the family
is suggested at `Best` for flame-graph data rather than only when the panel is picked
by hand. Render and suggestion therefore agree by construction.

For flame-graph data, the cards are Flame graph, Treemap and Sunburst, in that order and
at one score. The Flame graph card shows the rows that fit on it, and does not scroll. For
other data, there is no Flame graph card.

Anything else falls back to the flat categorical path, whose gate shares
part-to-whole's slice bounds. The panel has the standard Value options, so the
flat path reduces each time series to one node with the selected calculation
(see [Time series](#time-series)). A time dimension is thus not disqualifying,
as for part-to-whole — see [part-to-whole.md](./part-to-whole.md#detection).

One consequence of counting nodes by row: a wide snapshot frame with many rows (a
large SQL table with two or more numeric columns) is still suggested, and still draws
one node per row. Treemaps tolerate that far better than a pie would, so it is left
alone, but it is a looser bound than the family's slice count implies.

## How a frame is read

### Nested-set path (`flameGraphToRoots`)

Rows are a depth-first traversal and **row order is significant**.

| Grafana field | Type checked      | Used as                                                                                                         |
| ------------- | ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `level`       | number (required) | Stack depth. A missing row value falls back to `0`, making that row a root.                                     |
| `value`       | number (required) | `HierarchyNode.value` — the cumulative value that sizes the tile/arc. Missing → `null`.                         |
| `label`       | any (required)    | `HierarchyNode.name`, resolved through `field.display ?? getDisplayProcessor(...)` so enum labels read as text. |
| `self`        | number (optional) | `HierarchyNode.self`. **Tooltip only** — never encoded geometrically.                                           |
| anything else | —                 | Ignored.                                                                                                        |

If `level`, `value`, or `label` is absent the function returns an empty root
list (and the converter then returns `null`).

The walk keeps a `stack` array where `stack[depth]` is the current node on the
active path:

- the parent is `stack[level - 1]` when `level > 0`; the node is appended to
  `parent.children` (created lazily);
- when `level === 0`, or when `stack[level - 1]` is `undefined`, the node is
  pushed onto `roots` instead;
- afterwards `stack[level] = node` and `stack.length = level + 1`, which
  truncates stale deeper ancestors left over from a previous, longer branch.

The truncation is what makes a sibling row (equal or shallower `level`) attach
to the right ancestor without any lookahead. A **malformed depth jump** — say a
`level` 2 row following a `level` 0 row — finds `stack[1] === undefined` and
therefore **degrades into an extra root** rather than throwing; its own
descendants still attach to it normally, so the result is a forest with more
than one top-level node. Nothing is logged.

### Flat path

When no frame is a flame graph, the converter reads each frame that has a
numeric field. Each row of each frame is one leaf, in frame order:

| Grafana field         | Used as                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ |
| `string` fields       | The levels of the leaf, top level first (see below)                                  |
| First `number` field  | The value of the leaf. Its labels can be levels. Its display name is a fallback name |
| Other `number` fields | **Dropped**                                                                          |
| `time` fields         | With no string field, the frame is a time series and gives one leaf (see below)      |

#### Levels

A level is one step of the path from the top of the tree to a leaf.
`resolveLevels` gives the levels of a frame:

- **The Levels option is empty** (the default). Each string field is a level,
  in field order. The first string field is the top level. A table from SQL
  `GROUP BY region, country` thus draws two levels with no transformation. A
  string field that is empty in each row is not a level.
- **The Levels option has names** (`options.hierarchyLevels`). Each name is a
  string field of the frame (one name for each row) or a label of the value
  field (one name for the frame), in the order of the option. A name matches
  the name or the display name of a string field, as the core `byName` matcher
  does. A name that the frame does not have gives an empty name on that level.
  When the frame has none of the names (a wrong name, or a frame of a
  different query), the frame gets the default levels. This is the only way to
  get levels from labels, because the order of labels is alphabetical and is
  frequently not the order that the user wants.

Rows with the same names share a parent. A parent has no row: its value is the
sum of its leaves, and it has no `sourceRowIndex`. The last level names the
leaf. A row with an empty name on the last level (a SQL `NULL`, a series
without that label) is a leaf with the display name of the number field, below
the same parent as the other rows. A row with an empty name on a higher level
has no node on that level. Rows with the same full path stay as separate
leaves. They are not summed.

With one level, each leaf is a top-level node, as in a part-to-whole chart.

#### A frame with no level

A frame with no string field (and no label from the Levels option) is one
series, so each of its leaves is a top-level node with the display name of its
number field. Core Pie chart names a row the same way
(`getSmartDisplayNameForRow` in `@grafana/data`). This is the `NumericMulti`
shape (one frame for each series, for example a Prometheus instant query with
the Time series format): each series is one node with the name of the series.
The name does not change with the number of frames, so a dashboard variable
that narrows the query to one series keeps the name of the node.

#### Time series

A frame with a time field and no string field is a time series (for example a
Prometheus range query). Each number field of the frame is one series, and each
series gives one leaf. The standard Value options (`reduceOptions`) set its
value:

- **Show: Calculate** (the default). The Calculation option reduces the series
  to one value. The default is Last \* (the last value that is not null), as in
  core Stat.
- **Show: All values.** Each row of the series is one leaf. The Limit option is
  the maximum number of rows of all the frames. With an empty Limit, the
  default of core (25 rows) applies to the time series frames only. A frame
  that is not a time series keeps each row, so All values does not remove rows
  of a table.
- **Fields** selects the number fields that give the values. For a frame that
  is not a time series, the first number field that matches gives the value.

A frame with a time field and a string field (the long format) keeps one leaf
for each row, and the Calculation option does not change it. A flame graph
frame does not use the Value options.

The row "Value options" of `provisioning/dashboards/hierarchy.json` has one
panel for each option.

Nodes with the same name stay as separate nodes. The legend toggle and a color
override work by name, so they apply to all nodes with that name.

Each node keeps its row (`sourceRowIndex`) and, for a frame after the first, the
index of its value field (`sourceFieldIndex`), so the tooltip resolves the data
links on the frame of the node.

The "Treemap: two queries" panel in `provisioning/dashboards/hierarchy.json`
shows this path. The row "Levels from fields and labels" of that dashboard
shows a table with three string fields, the Levels option, and time series
with labels.

### Tooltip shares

The tooltip of a node shows "Of total": its value as a percent of the sum of
the top-level nodes that the legend does not hide. A node below the top level
also shows "Of parent". `toTreeData` puts the value of the parent on each child
item (`parentValue`), and `hierarchyTooltip` gives the total. Both paths get
these rows.

### Node colors

`getHierarchyValueFields` re-derives the numeric fields that sized the nodes — the
flame-graph `value` field, or the first numeric field of each flat frame — so
`makeHierarchyColorResolver` (`src/lib/echarts/options/hierarchy.ts`) can
color nodes from the Color scheme of the first of those fields. A legend color-picker override wins
by node name; an explicitly-configured by-value scheme colors every node from
its value; otherwise the classic palette colors top-level nodes by position and
deeper nodes inherit ECharts' derived shades.

## ECharts data specification

Pinned to **ECharts 6.1.0** (`package.json`). The plugin emits the tree items in
`toTreeData` (`src/lib/echarts/options/hierarchy.ts`) as
`{ name, value, self?, itemStyle?, children? }`. `self` is **not** an ECharts
option — the tooltip formatter reads `params.data`, which is the original item
object, so the extra property survives the round trip.

### `series.treemap.data`

An **array — a forest**, not a single tree ("Tips, the top level is an array";
"in fact the data structure is not 'tree', but is 'forest'"). Each node is

```javascript
{ name: 'description of this node', value: 2323, children: [ /* recursive */ ] }
```

`value` may be a **number or an array**; when it is an array the **first slot**
is the area and the remaining slots are extra dimensions available to
`levels[].visualDimension` for visual mapping. The plugin always emits a plain
number.

Parent auto-summing is **not documented** in the treemap option reference — the
documented example gives every parent an explicit value. It _is_ implemented in
the 6.1.0 source: `completeTreeValue` in the ECharts repo
(`chart/treemap/TreemapSeries.ts`, linked under References) walks the tree
postorder and, when a node's value is `null`/`NaN`, substitutes the sum of its
children (clamping negatives to `0`). Since the behavior is
undocumented, treat it as an implementation detail and supply parent values
explicitly. The plugin does: flame-graph `value` is already cumulative, and the
flat path sums the leaves into each parent. The one case that leans on it is a nested-set
row whose `value` is null — `toTreeData` maps `null` to `undefined`, and ECharts
then fills the tile from the children.

The plugin sets `leafDepth` from the Levels shown option (default 5) and
`nodeClick: false`, so at most that number of levels is drawn at one time. The
deeper nodes are reachable only by a drill down (`useTreemapDrillDown`).

### `series.sunburst.data`

An **array of nodes** (the innermost ring), each `{ name, value, children }`,
recursive through `children`. Parent auto-summing **is** documented here: "If
contains children, value can be left unset, and sum of children values will be
used in this case. If is set, and is larger than sum of children nodes, the
reset can be used for other parts in parent."

`levels` is a separate array whose **first element is the special
return-to-parent centre ring** used during drill-down ("data mining"); elements
after it style the rings from centre outward. The plugin does not set `levels`
and sets `nodeClick: false`, so there is no drill-down and no return-to-parent
ring.

### `series.custom.data` for the flame graph

ECharts has no flame graph series. `getFlameGraphSeries` calculates the bars from
the tree and the width of the plot, and gives a `custom` series one data item for
each bar. A frame under 0.5 px, and each frame below it, is not a data item. Thus
the cost of a draw follows the bars that the user sees and not the rows of the
profile. A new width or a new zoom calculates the bars again.

The items have the order of the data, so the Sort option does not apply. Each item
has the path of its names as its `id`, which is also the zoom state. The Direction
option changes only the vertical place of the rows: they start at the upper edge
of the plot (default) or at the lower edge.

The Symbol label and Text align options change only the text in a bar. The data
item keeps the full name, which the tooltip, the color and the zoom state use.

A chart that is higher than three panels draws only a window of three panels
around the rows in view (`EChart`), so the size of the canvas and the number of
frames that a draw paints do not grow with the depth of the profile, and each
level shows. The color scheme of the field colors the frames
(`makeFlameGraphColor`): the classic palette by the package of each frame, as
core, and each other scheme as the treemap.

### `series.tree.data` — why there is no tree chart

Two reasons, both about the series rather than the frame:

- **One root per series.** The option reference documents the outermost layer as
  a **single object** representing the root node. The 6.1.0 typings declare
  `data?: TreeSeriesNodeItemOption[]`, and `TreeSeries.getInitialData` wraps
  `option.data` as the `children` of a virtual root — but `treeLayout` then lays
  out `virtualRoot.children[0]` only. A forest therefore needs one series per
  root. Treemap and sunburst take the forest directly, which matters because a
  malformed nested set (and any multi-root profile) produces exactly that.
- **`value` does not size the node.** The reference defines tree `value` as "The
  value of the node, displayed in the tooltip"; node size comes from
  `symbolSize`. A tree is a topology diagram, not a value-weighted one, so it is
  a poor fit for profiling data where the number _is_ the point.

### Can a flat Grafana frame supply this?

Not directly. **Nested `children` is the barrier**: a data frame is columnar and
one cell cannot hold a variable-length child array, so a hierarchy has to be
encoded some other way and then rebuilt. Grafana has exactly one convention for
that — the flame-graph nested set (`level` plus depth-first row order). The
flat path rebuilds a tree from a second encoding that needs no convention: each
string field (or label) is one level, so each row holds the full path to its
leaf. A parent-id/child-id edge table would also encode a tree, but Grafana has
**no data plane convention** for one (the closest proposal is the general
digraph in [graph-wide-proposed.md](./graph-wide-proposed.md)), so nothing
reads it. See [echarts-coverage.md](./echarts-coverage.md) for the wider
ECharts surface.

## Divergences from the data plane spec

- **One flame-graph frame only.** The first flame-graph frame wins and the
  other frames are dropped. The flat path reads each frame that has a numeric
  field.
- **One Color scheme on the flat path.** A by-value Color scheme comes from the
  value field of the first frame, for the nodes of all frames.
- **No fallback after a positive detection.** A frame tagged
  `preferredVisualisationType: 'flamegraph'` that lacks `level`, `value`, or
  `label` yields an empty root list, and `frameToHierarchy` returns `null`
  without ever trying the flat categorical path — even when the frame has
  perfectly good numeric columns.
- **Detection is a false-positive risk.** Any frame with a numeric `level`, a
  numeric `value`, and _any_ field named `label` is read as a nested set. The
  untyped `label` check is the loosest part of it.
- **Row order is load-bearing.** The nested set only survives while rows stay in
  depth-first order, so a sort transformation silently rebuilds a different
  tree. Nothing validates the ordering.
- **Malformed depth jumps are silent.** They surface as extra top-level nodes
  (see the stack walk above), not as an error or a no-data view.
- **`self` is decorative.** It is carried onto the ECharts item and printed in
  the tooltip, and nothing else. The diff-profile fields documented in the
  [flame graph spec](./flame-graph.md), `valueRight` and `selfRight`, are added
  to `value` and `self`, as core does, so each chart draws the sum of both
  profiles. Only the flame graph shows the change of each frame.
- **First numeric field only** on the flat path, matching pie. Extra numeric
  fields are dropped rather than becoming a second level or a second series.
- **Levels come from names, not from frame metadata.** The data plane has no
  kind for a tree, so the string fields and the Levels option give the levels.
  A table with a text field that is not a category (a description, an id)
  gets a level for it until the Levels option leaves it out.
- **A parent is a sum.** The flat path sums the leaves into the parent, also
  for a value where a sum has no meaning (a percent, a mean). A by-value Color
  scheme colors the parent from that sum.
- **Field `config.unit` and display processing** of the first value field apply to
  the tooltip, but node labels drawn inside the chart are ECharts'
  own, until the Labels option has Value or Percent. Then the plugin sets
  `label.formatter`, and the value has the unit of the field.
- **Depth is capped visually.** `leafDepth` (default 5) means a profile deeper than five
  levels is only partly visible until the user drills in; sunburst has no
  equivalent cap but thin outer rings become unreadable.
- **The legend lists top-level nodes only** (`buildLegendItems` in
  `src/lib/echarts/charts/hierarchy.ts`), so on a flame graph it shows a single
  entry — the root.

`frameToHierarchy` returns `null` when the flame-graph path yields no roots and
when no frame has a numeric field, letting callers fall back to a no-data view.

## Example

The nested-set CSV provisioned in `provisioning/dashboards/hierarchy.json`:

| level | value | self | label  |
| ----- | ----- | ---- | ------ |
| 0     | 100   | 10   | total  |
| 1     | 60    | 20   | render |
| 2     | 40    | 40   | draw   |
| 1     | 30    | 30   | io     |

The final row is `level` 1 again, so `stack.length = level + 1` drops the
`level` 2 entry and `io` attaches to `total`, not to `draw`. `frameToHierarchy`
returns:

```typescript
{
  roots: [
    {
      name: 'total',
      value: 100,
      self: 10,
      children: [
        { name: 'render', value: 60, self: 20, children: [{ name: 'draw', value: 40, self: 40 }] },
        { name: 'io', value: 30, self: 30 },
      ],
    },
  ],
}
```

which `toTreeData` emits as the treemap/sunburst `series.data` forest (one root
here, colors elided):

```javascript
[
  {
    name: 'total',
    value: 100,
    self: 10,
    children: [
      { name: 'render', value: 60, self: 20, children: [{ name: 'draw', value: 40, self: 40 }] },
      { name: 'io', value: 30, self: 30 },
    ],
  },
];
```

The flat CSV from the same dashboard (`category,value` with rows `Sales,43`,
`Admin,10`, `IT,30`, `Marketing,18`, `Support,7`) has no `level` field, so it
takes the categorical path and yields five valued roots and no `children`.

## References

- Treemap series data (`series-treemap.data`):
  https://echarts.apache.org/en/option.html#series-treemap.data
- Sunburst series data and `levels`:
  https://echarts.apache.org/en/option.html#series-sunburst.data
- Tree series data (`series-tree.data`):
  https://echarts.apache.org/en/option.html#series-tree.data
- Grafana Numeric kind: https://grafana.com/developers/dataplane/numeric
- Treemap parent auto-summing (`completeTreeValue`, undocumented):
  https://github.com/apache/echarts/blob/6.1.0/src/chart/treemap/TreemapSeries.ts
- Tree single-root layout (`treeLayout`):
  https://github.com/apache/echarts/blob/6.1.0/src/chart/tree/treeLayout.ts
