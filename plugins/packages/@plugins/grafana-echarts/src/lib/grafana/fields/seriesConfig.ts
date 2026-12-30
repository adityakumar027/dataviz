import {
  ByNamesMatcherMode,
  type ConfigOverrideRule,
  type DataFrame,
  type DynamicConfigValue,
  type Field,
  type FieldColor,
  FieldColorModeId,
  type FieldConfigSource,
  type FieldMatcher,
  FieldMatcherID,
  FieldType,
  getFieldDisplayName,
  getFieldMatcher,
  isSystemOverride,
  isSystemOverrideWithRef,
  type MatcherConfig,
  stringToJsRegex,
  type SystemConfigOverrideRule,
  type GrafanaTheme2,
} from '@grafana/data';
import { type HideSeriesConfig } from '@grafana/schema';
import { SeriesVisibilityChangeMode } from '@grafana/ui';
import { debug, LOG_LEVELS } from 'development';

// Legend interaction write-back (see `Panel.tsx`). Grafana re-applies these
// field-config overrides to `data.series` before the next render. The core
// factories that build them are not exported to plugins, so we replicate them.
//
// Two representations, matching Core Grafana:
// - Visibility: a single system override (`__systemRef: 'hideSeriesFrom'`) with a
//   `byNames` matcher in `exclude` mode listing the *kept* (visible) series, i.e.
//   "hide all except these". This is the exact shape core writes and reads, so
//   panels saved by core round-trip and Grafana's override engine applies it onto
//   the matching numeric fields for per-field families (cartesian/radar/heatmap
//   overlays), which then read it back through `field.config.custom.hideFrom.viz`.
// - Color: a per-series `byName` fixed-color override.
//
// Row/series families (pie slices, candlestick/boxplot) have no field named after
// the item, so the engine ignores the override; their converters read it directly
// via `getHiddenSeriesNames` / `getSeriesColorOverride` against the known series
// name universe.

/** Standard color field-config property id. */
const COLOR_PROP_ID = 'color';
/** Custom `hideFrom` field-config property id (registered via `addHideFrom`). */
const HIDE_FROM_PROP_ID = 'custom.hideFrom';
/** Per-mark pinned coordinates (registered via `addRelationsCustomConfig`). */
const FIXED_X_PROP_ID = 'custom.fixedX';
const FIXED_Y_PROP_ID = 'custom.fixedY';
const FILTERABLE_PROP_ID = 'filterable';

const NAME_MATCHER_IDS: ReadonlySet<string> = new Set([
  FieldMatcherID.byName,
  FieldMatcherID.byNames,
  FieldMatcherID.byRegexp,
  FieldMatcherID.byRegexpOrNames,
]);

/** System-override ref core uses for the legend visibility toggle. */
const HIDE_SERIES_REF = 'hideSeriesFrom';
/** Matches the single `hideSeriesFrom` system override, as core writes it. */
const isHideSeriesOverride = isSystemOverrideWithRef(HIDE_SERIES_REF);

/** `hideFrom` value core writes for hidden series (kept in the legend, greyed). */
const HIDE_FROM_VALUE: HideSeriesConfig = { viz: true, legend: false, tooltip: true };

// `DynamicConfigValue.value` and `MatcherConfig.options` are typed `any`; narrow
// them through these guards so the readers stay type-safe without assertions.
function isHideSeriesConfig(value: unknown): value is HideSeriesConfig {
  return typeof value === 'object' && value !== null && 'viz' in value;
}

function isFieldColor(value: unknown): value is FieldColor {
  return typeof value === 'object' && value !== null && 'mode' in value;
}

interface ByNamesOptions {
  mode?: ByNamesMatcherMode;
  names?: string[];
}

function isByNamesOptions(value: unknown): value is ByNamesOptions {
  if (typeof value !== 'object' || value === null || !('names' in value)) {
    return false;
  }
  return Array.isArray(value.names);
}

interface RegexpOrNamesOptions {
  pattern?: string;
  names?: string[];
}

function isRegexpOrNamesOptions(value: unknown): value is RegexpOrNamesOptions {
  return typeof value === 'object' && value !== null;
}

/** The series name a `byName` override targets, or `undefined` for other matchers. */
function matcherName(rule: ConfigOverrideRule): string | undefined {
  return rule.matcher.id === FieldMatcherID.byName ? String(rule.matcher.options) : undefined;
}

/**
 * Add or replace a single property on the `byName(name)` override, creating the
 * override when absent. Other overrides and unrelated properties are preserved.
 * With two `byName(name)` rules, it changes the last one: a rule at the end wins,
 * as in Grafana, so a change to the first one can have no effect.
 */
function upsertProperty(
  overrides: ConfigOverrideRule[],
  name: string,
  property: DynamicConfigValue
): ConfigOverrideRule[] {
  const next = [...overrides];
  // `findLastIndex` is ES2023, and the TypeScript lib of this package is ES2022.
  let index = next.length - 1;
  while (index >= 0 && matcherName(next[index]) !== name) {
    index--;
  }

  if (index < 0) {
    next.push({ matcher: { id: FieldMatcherID.byName, options: name }, properties: [property] });
    return next;
  }

  const existing = next[index];
  const properties = existing.properties.filter((p) => p.id !== property.id);
  properties.push(property);
  next[index] = { ...existing, properties };
  return next;
}

/** A mark's pinned position, in whichever coordinate space its render variant reads. */
export interface MarkPosition {
  x: number;
  y: number;
}

/**
 * Persist marks' positions by name — where dragged relations nodes are remembered.
 *
 * The same shape as the legend's colour pick, and deliberately so: dragging a node is
 * an interaction that has to survive a reload, and a field override is the only store
 * the panel has that does. `custom.fixedX`/`custom.fixedY` are ordinary per-mark config
 * the user can see and clear in the override editor afterwards, which a hidden
 * position cache would not be.
 *
 * **Several marks at once, in one config**, so a drag is one undo step rather than 2N —
 * and because one drag legitimately moves more than one mark's *record*. The graph
 * variant seeds every unpinned node onto a ring around the pinned ones, so pinning the
 * first node would otherwise re-seed all its neighbours around it: the user drags one
 * node and the whole topology rearranges. Writing every rendered position turns the
 * first drag into "this is the layout now", which is what Fixed means.
 * See `useRelationsPersistence` for where the coordinates come from.
 */
export function setMarkPositionsConfig(
  fieldConfig: FieldConfigSource,
  positions: ReadonlyMap<string, MarkPosition>
): FieldConfigSource {
  let overrides = fieldConfig.overrides;
  for (const [name, position] of positions) {
    overrides = upsertProperty(overrides, name, { id: FIXED_X_PROP_ID, value: position.x });
    overrides = upsertProperty(overrides, name, { id: FIXED_Y_PROP_ID, value: position.y });
  }
  return { ...fieldConfig, overrides };
}

/**
 * A mark's pinned position read straight out of the overrides, by name.
 *
 * The same by-name escape hatch as {@link getSeriesColorOverride}, and for the same reason:
 * a relations node **derived** from an edge's endpoints has no field, so Grafana's override
 * engine has nothing to apply `custom.fixedX` to and the value never reaches the reader.
 * That is every node of an edges-only response on a host that cannot run the `deriveNodes`
 * pre-pass — which is the default, since `grafana.panelPluginTransformations` is off — so
 * without this read, dragging a node there could not be remembered at all.
 *
 * Only consulted for a mark with no field of its own; a fielded mark has already been
 * answered by the engine, overrides, defaults and all.
 */
export function getMarkPositionOverride(fieldConfig: FieldConfigSource, name: string): MarkPosition | undefined {
  let x: number | undefined;
  let y: number | undefined;
  for (const rule of fieldConfig.overrides) {
    if (matcherName(rule) !== name) {
      continue;
    }
    for (const property of rule.properties) {
      const value: unknown = property.value;
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        continue;
      }
      if (property.id === FIXED_X_PROP_ID) {
        x = value;
      } else if (property.id === FIXED_Y_PROP_ID) {
        y = value;
      }
    }
  }
  // Both or neither: a node with one coordinate lays out at `[NaN, NaN]` under
  // `layout: 'none'` and takes every link touching it with it. See `resolveFixedPositions`.
  return x != null && y != null ? { x, y } : undefined;
}

/** Grafana logs a pattern that is not valid when it applies the overrides. Here it matches no name. */
function toRegExp(pattern: unknown): RegExp | undefined {
  try {
    return typeof pattern === 'string' ? stringToJsRegex(pattern) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The matcher of an override rule. `getFieldMatcher` tests each name with the same regular expression, and one with
 * the `g` or `y` flag starts where the last match ended. `search` always starts at index 0. As in Grafana, the
 * pattern is for the display name.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/transformations/matchers/nameMatcher.ts
 * https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/search
 */
function getOverrideMatcher({ id, options }: MatcherConfig<unknown>): FieldMatcher {
  if (id === FieldMatcherID.byRegexp) {
    const regexp = toRegExp(options);
    return (...args) => regexp !== undefined && getFieldDisplayName(...args).search(regexp) >= 0;
  }
  if (id === FieldMatcherID.byRegexpOrNames && isRegexpOrNamesOptions(options)) {
    const { pattern, names } = options;
    const matchers = [
      getOverrideMatcher({ id: FieldMatcherID.byRegexp, options: pattern }),
      getFieldMatcher({ id: FieldMatcherID.byNames, options: { names } }),
    ];
    return (...args) => matchers.some((matches) => matches(...args));
  }
  return getFieldMatcher({ id, options });
}

export function getFilterableOverrideLookup(fieldConfig: FieldConfigSource): (name: string) => boolean | undefined {
  const lastRuleFirst = fieldConfig.overrides
    .filter(({ matcher }) => NAME_MATCHER_IDS.has(matcher.id) && (matcher.scope ?? 'series') === 'series')
    .flatMap(({ matcher, properties }) =>
      properties
        .filter(({ id }) => id === FILTERABLE_PROP_ID)
        .map(({ value }) => ({ matches: getOverrideMatcher(matcher), filterable: value === true }))
    )
    .reverse();

  return (name) => {
    const field: Field = { name, type: FieldType.number, config: {}, values: [] };
    const frame: DataFrame = { fields: [field], length: 0 };
    return lastRuleFirst.find(({ matches }) => matches(field, frame, [frame]))?.filterable;
  };
}

/**
 * Persist a fixed color for a series by name (the legend color picker action).
 */
export function changeSeriesColorConfig(
  fieldConfig: FieldConfigSource,
  label: string,
  color: string
): FieldConfigSource {
  return {
    ...fieldConfig,
    overrides: upsertProperty(fieldConfig.overrides, label, {
      id: COLOR_PROP_ID,
      value: { mode: FieldColorModeId.Fixed, fixedColor: color } satisfies FieldColor,
    }),
  };
}

/**
 * Fixed color overridden for a series by name, as a CSS color, or `undefined` when unset.
 * A picker can store a Grafana color name (e.g. `dark-red`), so the theme resolves it.
 * See https://grafana.com/docs/grafana/latest/panels-visualizations/configure-standard-options/#color-scheme
 */
export function getSeriesColorOverride(
  fieldConfig: FieldConfigSource,
  name: string,
  theme: GrafanaTheme2
): string | undefined {
  // A rule at the end wins, as in Grafana, so the color rule of the legend (`applyLegendOverrides`) wins.
  for (const rule of [...fieldConfig.overrides].reverse()) {
    if (matcherName(rule) !== name) {
      continue;
    }
    const color: unknown = rule.properties.find((p) => p.id === COLOR_PROP_ID)?.value;
    if (isFieldColor(color) && color.fixedColor) {
      return theme.visualization.getColorByName(color.fixedColor);
    }
  }
  return undefined;
}

/**
 * What the user changed with the legend: the `hideSeriesFrom` override and the fixed colors by series name. The
 * Renderer keeps this as its own state, apart from the viz spec, so a new viz spec does not remove it
 * (`renderer.35`). A state that holds only a part of the fields is one change of the legend.
 */
export interface LegendOverrides {
  /**
   * The `hideSeriesFrom` override. `null` when the user showed every series. `undefined` when the user did not
   * change it, so the override of the viz spec stays.
   */
  hide?: ConfigOverrideRule | null;
  /** The `color` property that the user chose, by series name. */
  colors: ReadonlyMap<string, DynamicConfigValue>;
}

// The overrides are plain JSON, and the legend writes them in one key order.
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The `color` property of a `byName` rule, and its series name. Other rules give `undefined`. */
const legendColorOf = (rule: ConfigOverrideRule | undefined): [string, DynamicConfigValue] | undefined => {
  const name = rule && matcherName(rule);
  const color = rule?.properties.find((p) => p.id === COLOR_PROP_ID);
  return name !== undefined && color ? [name, color] : undefined;
};

/**
 * The one legend change between `current` and `next`. `current` is the field config that the panel draws with, and
 * the legend gives `next` after one action. A visibility action replaces the `hideSeriesFrom` override. A color
 * action writes one color property, in a rule that is there already or in a new rule at the end, so the rules are
 * compared by their place in the list.
 */
export function readLegendChange(next: FieldConfigSource, current: FieldConfigSource): LegendOverrides {
  const nextHide = next.overrides.find(isHideSeriesOverride);
  if (!sameJson(nextHide, current.overrides.find(isHideSeriesOverride))) {
    return { hide: nextHide ?? null, colors: new Map() };
  }
  const colors = new Map<string, DynamicConfigValue>();
  next.overrides.forEach((rule, index) => {
    const color = legendColorOf(rule);
    if (color && !sameJson(color, legendColorOf(current.overrides[index]))) {
      colors.set(color[0], color[1]);
    }
  });
  return { colors };
}

/** `previous` with one legend change on top. A new choice for a series replaces its old one. */
export function mergeLegendOverrides(previous: LegendOverrides | undefined, change: LegendOverrides): LegendOverrides {
  return {
    hide: change.hide !== undefined ? change.hide : previous?.hide,
    colors: new Map([...(previous?.colors ?? []), ...change.colors]),
  };
}

/**
 * `fieldConfig` with the legend state on top (`renderer.35`). The state wins over every override of the viz spec,
 * whatever the place of that override: the legend rules are at the end of the list, and a rule at the end wins in
 * Grafana. The color is a new rule at the end, not a property of a `byName` rule of the viz spec, because a broader
 * rule after that rule (`byRegexp`, `byType`) would win over it.
 * https://grafana.com/docs/grafana/latest/panels-visualizations/configure-overrides/
 */
export function applyLegendOverrides(fieldConfig: FieldConfigSource, legend: LegendOverrides): FieldConfigSource {
  let overrides = fieldConfig.overrides;
  if (legend.hide !== undefined) {
    // `renderer.69`: after a visibility action, only the legend hides a series from the chart. The other parts of
    // a `custom.hideFrom` override of the viz spec stay.
    overrides = overrides
      .filter((rule) => !isHideSeriesOverride(rule))
      .map((rule) => ({
        ...rule,
        properties: rule.properties.map((property) =>
          property.id === HIDE_FROM_PROP_ID && isHideSeriesConfig(property.value)
            ? { ...property, value: { ...property.value, viz: false } }
            : property
        ),
      }));
    if (legend.hide) {
      overrides = [...overrides, legend.hide];
    }
  }
  for (const [name, color] of legend.colors) {
    overrides = [...overrides, { matcher: { id: FieldMatcherID.byName, options: name }, properties: [color] }];
  }
  return { ...fieldConfig, overrides };
}

/** Build the `hideSeriesFrom` system override for the given kept (visible) names. */
function createHideOverride(keptNames: string[]): SystemConfigOverrideRule {
  return {
    __systemRef: HIDE_SERIES_REF,
    matcher: {
      id: FieldMatcherID.byNames,
      options: { mode: ByNamesMatcherMode.exclude, names: keptNames, prefix: 'All except:', readOnly: true },
    },
    properties: [{ id: HIDE_FROM_PROP_ID, value: HIDE_FROM_VALUE }],
  };
}

/**
 * Names with only the Legend toggle of "Hide in area": the series draws and has no legend item. A legend action
 * keeps them in the kept names, because the user cannot show them again from the legend.
 */
// shortcut: reads `byName` rules only, read the fields when a `byRegexp` or `byType` rule must also keep its series.
function getLegendOnlyHiddenNames(fieldConfig: FieldConfigSource): string[] {
  const names = new Set<string>();
  for (const rule of fieldConfig.overrides) {
    const name = matcherName(rule);
    const value: unknown = rule.properties.find((p) => p.id === HIDE_FROM_PROP_ID)?.value;
    // Not `isHideSeriesConfig`: a panel JSON that a person wrote can have only the `legend` key.
    if (name !== undefined && typeof value === 'object' && value !== null) {
      const legendOnly = 'legend' in value && value.legend === true && !('viz' in value && value.viz);
      // A rule at the end wins, as in Grafana.
      legendOnly ? names.add(name) : names.delete(name);
    }
  }
  return [...names];
}

/** Names the `hideSeriesFrom` override keeps visible (its `byNames` list). */
function getKeptNames(rule: ConfigOverrideRule): string[] {
  const options: unknown = rule.matcher.options;
  if (!isByNamesOptions(options)) {
    return [];
  }
  return [...(options.names ?? [])];
}

/** Whether the `hideSeriesFrom` override actually hides from the viz. */
function overrideHidesViz(rule: ConfigOverrideRule): boolean {
  return overrideHidesFrom(rule, 'viz');
}

/** Whether the `custom.hideFrom` property of `rule` sets the toggle of `area`. */
function overrideHidesFrom(rule: ConfigOverrideRule, area: keyof HideSeriesConfig): boolean {
  const value: unknown = rule.properties.find((p) => p.id === HIDE_FROM_PROP_ID)?.value;
  return isHideSeriesConfig(value) && value[area] === true;
}

/** Whether the saved `hideSeriesFrom` override (a legend click or the legend filter) hides series from the viz. */
export function hasHideSeriesOverride(fieldConfig: FieldConfigSource): boolean {
  return fieldConfig.overrides.some((rule) => isHideSeriesOverride(rule) && overrideHidesViz(rule));
}

/**
 * Whether a manual per-series `byName` `custom.hideFrom.viz` override targets
 * `name`. Exposed so row/series families can also match a slice by its underlying
 * field name (mirroring Grafana's `byName` matcher, which matches the field name
 * or its display name), not just the display title.
 */
export function isSeriesHiddenByName(
  fieldConfig: FieldConfigSource,
  name: string,
  // Row/series families read `legend` and `tooltip` here too: a row has no field for Grafana to set the toggle on.
  area: keyof HideSeriesConfig = 'viz'
): boolean {
  // The last override that names the series and has `custom.hideFrom` gives the value: Grafana applies the
  // overrides in order, and each one replaces the whole value. A later one with the toggle off shows the series again.
  let hidden = false;
  for (const rule of fieldConfig.overrides) {
    if (matcherName(rule) === name && rule.properties.some((p) => p.id === HIDE_FROM_PROP_ID)) {
      hidden = overrideHidesFrom(rule, area);
    }
  }
  return hidden;
}

/**
 * The "Hide in area" value that the user configured for a field: the defaults, then each override that matches. The
 * override of a legend click is left out. It sets `tooltip: true`, and its matcher also matches the X field and the
 * string fields, so one legend click would remove their rows from the tooltip. Core `decoupleHideFromState` leaves
 * it out too, but that function changes the frames.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/field/decoupleHideFromState.ts
 */
export function getConfiguredHideFrom(
  fieldConfig: FieldConfigSource
): (field: Field, frame: DataFrame, frames: DataFrame[]) => HideSeriesConfig {
  const custom: unknown = fieldConfig.defaults.custom;
  const defaults = typeof custom === 'object' && custom !== null && 'hideFrom' in custom ? custom.hideFrom : undefined;
  const rules = fieldConfig.overrides.flatMap((rule) => {
    const values = rule.properties.flatMap((property) => {
      const value: unknown = property.value;
      return property.id === HIDE_FROM_PROP_ID && typeof value === 'object' && value !== null ? [value] : [];
    });
    return isSystemOverride(rule) || values.length === 0 ? [] : [{ matches: getOverrideMatcher(rule.matcher), values }];
  });
  return (field, frame, frames) => {
    const hideFrom: HideSeriesConfig = { legend: false, tooltip: false, viz: false };
    Object.assign(hideFrom, typeof defaults === 'object' ? defaults : undefined);
    for (const rule of rules) {
      if (rule.matches(field, frame, frames)) {
        Object.assign(hideFrom, ...rule.values);
      }
    }
    return hideFrom;
  };
}

/**
 * Series names currently hidden from the viz, resolved against `seriesNames` (the
 * full legend universe) straight from `fieldConfig` — the source of truth passed
 * fresh on every render.
 *
 * Every chart family reads hidden state here rather than from Grafana-applied
 * `custom.hideFrom.viz` on `data.series`: row/series families (pie slices,
 * candlestick/boxplot) have no field per legend item for the override engine to
 * target, and reading one source keeps the chart and DOM legend in lockstep.
 *
 * Two override shapes contribute:
 * - The `hideSeriesFrom` system override (the legend visibility toggle / core shape).
 * - Manual per-series "Hide in area" overrides (`byName` `custom.hideFrom.viz`).
 */
export function getHiddenSeriesNames(fieldConfig: FieldConfigSource, seriesNames: string[]): Set<string> {
  const hidden = new Set<string>();

  const override = fieldConfig.overrides.find(isHideSeriesOverride);
  if (override && overrideHidesViz(override)) {
    const options: unknown = override.matcher.options;
    const kept = getKeptNames(override);
    const isExclude =
      !isByNamesOptions(options) || (options.mode ?? ByNamesMatcherMode.exclude) === ByNamesMatcherMode.exclude;

    // exclude: hide everything not in `kept`; include: hide the listed names.
    for (const name of seriesNames) {
      if (isExclude ? !kept.includes(name) : kept.includes(name)) {
        hidden.add(name);
      }
    }
  } else {
    debug('getHiddenSeriesNames::noOverride', LOG_LEVELS.debug, {
      override,
      overrideHidesViz: override ? overrideHidesViz(override) : undefined,
    });
  }

  // Manual per-series "Hide in area" overrides (byName custom.hideFrom.viz).
  for (const name of seriesNames) {
    if (isSeriesHiddenByName(fieldConfig, name)) {
      hidden.add(name);
    }
  }

  debug('getHiddenSeriesNames::hiddenSeriesNames', LOG_LEVELS.debug, { hidden, seriesNames });
  return hidden;
}

/**
 * Persist a legend visibility toggle, matching Core Grafana's
 * `seriesVisibilityConfigFactory`: a single `hideSeriesFrom` system override with
 * a `byNames` `exclude` matcher naming the kept (visible) series.
 *
 * - ToggleSelection (plain click): isolate the clicked series; clicking the
 *   already-isolated series clears the override (all visible again).
 * - AppendToSelection (ctrl/cmd click, and pie/multi-value clicks): toggle just
 *   the clicked series in/out of the kept set.
 * - SetExactly (the legend filter, `LegendSeriesFilter`): keep exactly the given
 *   series, or clear the override for `null`.
 *
 * `seriesNames` is the full legend universe, needed to know when everything is
 * visible again (so the override can be dropped).
 *
 * The result must be applied with `onFieldConfigChange(next, true)` (replace
 * mode). The default merge mode cannot remove or shrink overrides, so restores
 * would silently never persist. See `FieldConfigChangeHandler` in `Panel.tsx`.
 */
export function toggleSeriesVisibilityConfig(
  fieldConfig: FieldConfigSource,
  label: string | string[] | null,
  mode: SeriesVisibilityChangeMode,
  seriesNames: string[]
): FieldConfigSource {
  // SetExactly (the legend filter): `label` is the full list of visible series, or `null` to show each series.
  const legendOnly = getLegendOnlyHiddenNames(fieldConfig);
  const hideAllExcept = (kept: string[]) => createHideOverride([...new Set([...kept, ...legendOnly])]);

  if (mode === SeriesVisibilityChangeMode.SetExactly) {
    const rest = fieldConfig.overrides.filter((rule) => !isHideSeriesOverride(rule));
    return { ...fieldConfig, overrides: label === null ? rest : [...rest, hideAllExcept([label].flat())] };
  }

  // A legend item click always sends a single series name; ignore anything else.
  if (typeof label !== 'string') {
    debug('toggleSeriesVisibilityConfig::invalid label!', LOG_LEVELS.warn, { label });
    return fieldConfig;
  }

  const { overrides } = fieldConfig;
  const currentIndex = overrides.findIndex(isHideSeriesOverride);

  if (currentIndex < 0) {
    // Toggle isolates the clicked series; append flips only the clicked one. A series that a manual `byName`
    // override hides stays out of the kept names, so a click on another series does not show it.
    const hidden = getHiddenSeriesNames(fieldConfig, seriesNames);
    const kept =
      mode === SeriesVisibilityChangeMode.ToggleSelection
        ? [label]
        : seriesNames.filter((name) => (name === label) === hidden.has(name));
    return { ...fieldConfig, overrides: [...overrides, hideAllExcept(kept)] };
  }

  const overridesCopy = [...overrides];
  const [current] = overridesCopy.splice(currentIndex, 1);

  if (mode === SeriesVisibilityChangeMode.ToggleSelection) {
    const existing = getKeptNames(current).filter((name) => !legendOnly.includes(name));
    // Clicking the already-isolated series restores all series.
    if (existing.length === 1 && existing[0] === label) {
      return { ...fieldConfig, overrides: overridesCopy };
    }

    return { ...fieldConfig, overrides: [...overridesCopy, hideAllExcept([label])] };
  }

  // AppendToSelection: flip the clicked series in/out of the kept set.
  const kept = getKeptNames(current);
  const next = kept.includes(label) ? kept.filter((name) => name !== label) : [...kept, label];
  // Everything kept again => nothing hidden => drop the override. A series that a manual `byName` override hides
  // is never in the kept names (see above), so it does not hold the override.
  const hidesNothing = seriesNames.every((name) => next.includes(name) || isSeriesHiddenByName(fieldConfig, name));
  // No compare of lengths: the kept names can hold a series with no legend item, which is not in `seriesNames`.
  if (hidesNothing) {
    return { ...fieldConfig, overrides: overridesCopy };
  }

  return { ...fieldConfig, overrides: [...overridesCopy, hideAllExcept(next)] };
}
