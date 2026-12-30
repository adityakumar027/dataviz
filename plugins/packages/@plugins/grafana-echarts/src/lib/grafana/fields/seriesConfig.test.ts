import {
  ByNamesMatcherMode,
  type ConfigOverrideRule,
  createTheme,
  FieldColorModeId,
  type FieldConfigSource,
  FieldMatcherID,
  FieldType,
  toDataFrame,
} from '@grafana/data';
import { SeriesVisibilityChangeMode } from '@grafana/ui';
import {
  applyLegendOverrides,
  changeSeriesColorConfig,
  getConfiguredHideFrom,
  getFilterableOverrideLookup,
  getHiddenSeriesNames,
  getMarkPositionOverride,
  getSeriesColorOverride,
  isSeriesHiddenByName,
  type LegendOverrides,
  mergeLegendOverrides,
  readLegendChange,
  setMarkPositionsConfig,
  toggleSeriesVisibilityConfig,
} from 'lib/grafana/fields/seriesConfig';

const theme = createTheme();

const emptyConfig = (): FieldConfigSource => ({ defaults: {}, overrides: [] });

const names = ['cpu', 'mem', 'disk'];

describe('changeSeriesColorConfig', () => {
  it('adds a byName fixed color override', () => {
    const result = changeSeriesColorConfig(emptyConfig(), 'cpu', '#ff0000');

    expect(result.overrides).toEqual([
      {
        matcher: { id: FieldMatcherID.byName, options: 'cpu' },
        properties: [{ id: 'color', value: { mode: FieldColorModeId.Fixed, fixedColor: '#ff0000' } }],
      },
    ]);
  });

  it('replaces the color on an existing byName override, preserving other properties', () => {
    const config: FieldConfigSource = {
      defaults: {},
      overrides: [
        {
          matcher: { id: FieldMatcherID.byName, options: 'cpu' },
          properties: [
            { id: 'unit', value: 'bytes' },
            { id: 'color', value: { mode: FieldColorModeId.Fixed, fixedColor: '#000000' } },
          ],
        },
      ],
    };

    const result = changeSeriesColorConfig(config, 'cpu', '#00ff00');

    expect(result.overrides).toHaveLength(1);
    expect(result.overrides[0].properties).toEqual([
      { id: 'unit', value: 'bytes' },
      { id: 'color', value: { mode: FieldColorModeId.Fixed, fixedColor: '#00ff00' } },
    ]);
  });
});

describe('setMarkPositionsConfig', () => {
  const at = (name: string, x: number, y: number) => new Map([[name, { x, y }]]);

  it('writes both axes onto one byName override', () => {
    const result = setMarkPositionsConfig(emptyConfig(), at('gateway', 60, 150));

    expect(result.overrides).toEqual([
      {
        matcher: { id: FieldMatcherID.byName, options: 'gateway' },
        properties: [
          { id: 'custom.fixedX', value: 60 },
          { id: 'custom.fixedY', value: 150 },
        ],
      },
    ]);
  });

  // Dragging a node twice must move it, not accumulate two positions — and it must not
  // wipe whatever else the user configured on that mark.
  it('replaces an earlier position and preserves other properties', () => {
    const first = changeSeriesColorConfig(emptyConfig(), 'gateway', '#ff0000');
    const placed = setMarkPositionsConfig(first, at('gateway', 10, 20));

    const moved = setMarkPositionsConfig(placed, at('gateway', 30, 40));

    expect(moved.overrides).toHaveLength(1);
    expect(moved.overrides[0].properties).toEqual([
      { id: 'color', value: { mode: FieldColorModeId.Fixed, fixedColor: '#ff0000' } },
      { id: 'custom.fixedX', value: 30 },
      { id: 'custom.fixedY', value: 40 },
    ]);
  });

  /**
   * A graph drag writes the layout **as drawn** — every node, not just the one that moved —
   * because the unpinned ones are seeded around whichever nodes are pinned. Recording only
   * the dragged node re-seeds all its neighbours around it on the next render, which reads as
   * the graph rearranging itself. See `useRelationsPersistence`.
   */
  it('writes one override per mark in a single config', () => {
    const result = setMarkPositionsConfig(
      emptyConfig(),
      new Map([
        ['gateway', { x: 1, y: 2 }],
        ['api', { x: 3, y: 4 }],
      ])
    );

    expect(result.overrides.map((rule) => rule.matcher.options)).toEqual(['gateway', 'api']);
    expect(result.overrides[1].properties).toEqual([
      { id: 'custom.fixedX', value: 3 },
      { id: 'custom.fixedY', value: 4 },
    ]);
  });
});

/**
 * The by-name read, for a mark Grafana's override engine cannot reach: a relations node
 * derived from an edge's endpoints has no field, so `custom.fixedX` never lands on one.
 */
describe('getMarkPositionOverride', () => {
  it('round-trips a written position', () => {
    const config = setMarkPositionsConfig(emptyConfig(), new Map([['gateway', { x: 60, y: 150 }]]));

    expect(getMarkPositionOverride(config, 'gateway')).toEqual({ x: 60, y: 150 });
    expect(getMarkPositionOverride(config, 'api')).toBeUndefined();
  });

  // Half a pair lays the node out at `[NaN, NaN]` under `layout: 'none'` and takes every link
  // touching it with it, so a partial override is no position at all.
  it('ignores an override with only one axis', () => {
    const config: FieldConfigSource = {
      defaults: {},
      overrides: [
        {
          matcher: { id: FieldMatcherID.byName, options: 'gateway' },
          properties: [{ id: 'custom.fixedX', value: 60 }],
        },
      ],
    };

    expect(getMarkPositionOverride(config, 'gateway')).toBeUndefined();
  });

  it('ignores a non-numeric value', () => {
    const config: FieldConfigSource = {
      defaults: {},
      overrides: [
        {
          matcher: { id: FieldMatcherID.byName, options: 'gateway' },
          properties: [
            { id: 'custom.fixedX', value: '60' },
            { id: 'custom.fixedY', value: 150 },
          ],
        },
      ],
    };

    expect(getMarkPositionOverride(config, 'gateway')).toBeUndefined();
  });
});

describe('getFilterableOverrideLookup', () => {
  const rule = (matcher: ConfigOverrideRule['matcher'], value?: unknown): ConfigOverrideRule => ({
    matcher,
    properties: [{ id: 'filterable', value }],
  });
  const byName = (name: string, value?: unknown) => rule({ id: FieldMatcherID.byName, options: name }, value);
  const lookup = (...overrides: ConfigOverrideRule[]) => getFilterableOverrideLookup({ defaults: {}, overrides });

  it.each([
    ['byName', { id: FieldMatcherID.byName, options: 'db' }],
    ['byRegexp', { id: FieldMatcherID.byRegexp, options: '/^d/' }],
    ['byNames', { id: FieldMatcherID.byNames, options: { mode: ByNamesMatcherMode.include, names: ['db'] } }],
    [
      'byNames that excludes',
      { id: FieldMatcherID.byNames, options: { mode: ByNamesMatcherMode.exclude, names: ['api'] } },
    ],
    ['byRegexpOrNames', { id: FieldMatcherID.byRegexpOrNames, options: { pattern: '/^x/', names: ['db'] } }],
  ])('reads a %s rule for the names that it matches', (_, matcher) => {
    expect([lookup(rule(matcher, false))('db'), lookup(rule(matcher, true))('db')]).toEqual([false, true]);
    expect(lookup(rule(matcher, false))('api')).toBeUndefined();
  });

  it.each([undefined, null])('reads the value %s as off', (value) => {
    expect(lookup(byName('db', value))('db')).toBe(false);
  });

  it.each([
    ['byRegexp', { id: FieldMatcherID.byRegexp, options: '/^SPAN_KIND_/g' }],
    ['byRegexp, sticky', { id: FieldMatcherID.byRegexp, options: '/SPAN_KIND_/y' }],
    ['byRegexpOrNames', { id: FieldMatcherID.byRegexpOrNames, options: { pattern: '/^SPAN_KIND_/g', names: [] } }],
  ])('gives one answer for each name in any order, with %s', (_, matcher) => {
    const filterable = lookup(rule(matcher, false));
    const names = ['SPAN_KIND_SERVER', 'SPAN_KIND_CLIENT', 'OLD_SPAN_KIND_SERVER', 'SPAN_KIND_CLIENT'];

    expect(names.map(filterable)).toEqual([false, false, undefined, false]);
  });

  it('ignores a pattern that is not valid', () => {
    const notValid = rule({ id: FieldMatcherID.byRegexp, options: '/^d(/g' }, false);

    expect(lookup(byName('db', true), notValid)('db')).toBe(true);
  });

  it('lets the last rule that matches win', () => {
    const regexp = rule({ id: FieldMatcherID.byRegexp, options: '/^d/' }, false);

    expect(lookup(regexp, byName('db', true))('db')).toBe(true);
    expect(lookup(byName('db', true), regexp)('db')).toBe(false);
  });

  it.each([
    ['a type', rule({ id: FieldMatcherID.byType, options: 'number' }, false)],
    ['the name of an annotation field', rule({ id: FieldMatcherID.byName, options: 'db', scope: 'annotation' }, false)],
    ['another property', { ...byName('db'), properties: [{ id: 'unit', value: 'ms' }] }],
  ])('ignores a rule for %s', (_, ignored) => {
    expect(lookup(ignored)('db')).toBeUndefined();
    expect(lookup(byName('db', true), ignored)('db')).toBe(true);
  });
});

describe('getSeriesColorOverride', () => {
  it('returns the fixed color for a name, or undefined', () => {
    const config = changeSeriesColorConfig(emptyConfig(), 'cpu', '#abcdef');

    expect(getSeriesColorOverride(config, 'cpu', theme)).toBe('#abcdef');
    expect(getSeriesColorOverride(config, 'mem', theme)).toBeUndefined();
  });

  it('resolves a named Grafana color to a CSS color', () => {
    const config = changeSeriesColorConfig(emptyConfig(), 'cpu', 'dark-red');

    expect(getSeriesColorOverride(config, 'cpu', theme)).toBe(theme.visualization.getColorByName('dark-red'));
    expect(getSeriesColorOverride(config, 'cpu', theme)).not.toBe('dark-red');
  });
});

describe('toggleSeriesVisibilityConfig', () => {
  it('SetExactly keeps the given series and replaces an earlier selection', () => {
    const isolated = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'cpu',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );

    const result = toggleSeriesVisibilityConfig(
      isolated,
      ['mem', 'disk'],
      SeriesVisibilityChangeMode.SetExactly,
      names
    );

    expect(result.overrides).toHaveLength(1);
    expect(getHiddenSeriesNames(result, names)).toEqual(new Set(['cpu']));
  });

  it('SetExactly with null shows each series', () => {
    const isolated = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'cpu',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );

    expect(
      toggleSeriesVisibilityConfig(isolated, null, SeriesVisibilityChangeMode.SetExactly, names).overrides
    ).toEqual([]);
  });

  it('isolates the clicked series on plain click (hides the rest)', () => {
    const result = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'cpu',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );

    expect(getHiddenSeriesNames(result, names)).toEqual(new Set(['mem', 'disk']));
  });

  it('writes a single hideSeriesFrom byNames-exclude system override (core shape)', () => {
    const result = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'cpu',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );

    expect(result.overrides).toEqual([
      {
        __systemRef: 'hideSeriesFrom',
        matcher: {
          id: FieldMatcherID.byNames,
          options: { mode: 'exclude', names: ['cpu'], prefix: 'All except:', readOnly: true },
        },
        properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: true } }],
      },
    ]);
  });

  it('restores all series when clicking the already-isolated series', () => {
    const isolated = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'cpu',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );

    const restored = toggleSeriesVisibilityConfig(isolated, 'cpu', SeriesVisibilityChangeMode.ToggleSelection, names);

    expect(restored.overrides).toEqual([]);
    expect(getHiddenSeriesNames(restored, names)).toEqual(new Set());
  });

  it('re-isolates a different series on plain click (replaces the override)', () => {
    const isolatedCpu = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'cpu',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );

    const isolatedMem = toggleSeriesVisibilityConfig(
      isolatedCpu,
      'mem',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );

    expect(isolatedMem.overrides).toHaveLength(1);
    expect(getHiddenSeriesNames(isolatedMem, names)).toEqual(new Set(['cpu', 'disk']));
  });

  it('toggles a single series on append (ctrl/cmd click)', () => {
    const hidden = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'mem',
      SeriesVisibilityChangeMode.AppendToSelection,
      names
    );
    expect(getHiddenSeriesNames(hidden, names)).toEqual(new Set(['mem']));

    const shown = toggleSeriesVisibilityConfig(hidden, 'mem', SeriesVisibilityChangeMode.AppendToSelection, names);
    expect(getHiddenSeriesNames(shown, names)).toEqual(new Set());
  });

  it('keeps a series of a manual hide override hidden on the first append, and shows it on its own click', () => {
    const manual: FieldConfigSource = {
      defaults: {},
      overrides: [
        {
          matcher: { id: FieldMatcherID.byName, options: 'disk' },
          properties: [{ id: 'custom.hideFrom', value: { viz: true, legend: false, tooltip: false } }],
        },
      ],
    };
    const keptOf = (config: FieldConfigSource) => config.overrides.at(-1)?.matcher.options.names;
    const { AppendToSelection } = SeriesVisibilityChangeMode;
    expect(keptOf(toggleSeriesVisibilityConfig(manual, 'mem', AppendToSelection, names))).toEqual(['cpu']);
    expect(keptOf(toggleSeriesVisibilityConfig(manual, 'disk', AppendToSelection, names))).toEqual(names);
    // The user hides `mem` and shows it again: only the manual override stays.
    const hidden = toggleSeriesVisibilityConfig(manual, 'mem', AppendToSelection, names);
    expect(toggleSeriesVisibilityConfig(hidden, 'mem', AppendToSelection, names)).toEqual(manual);
  });

  it('keeps a series with only the Legend toggle of Hide in area drawn after each legend action', () => {
    // `disk` draws and has no legend item, so the legend universe is `cpu`, `mem` and `net`.
    const legendNames = ['cpu', 'mem', 'net'];
    const config: FieldConfigSource = {
      defaults: {},
      overrides: [
        {
          matcher: { id: FieldMatcherID.byName, options: 'disk' },
          properties: [{ id: 'custom.hideFrom', value: { viz: false, legend: true, tooltip: false } }],
        },
      ],
    };
    const keptOf = (next: FieldConfigSource) => next.overrides.at(-1)?.matcher.options.names;
    const { ToggleSelection, AppendToSelection, SetExactly } = SeriesVisibilityChangeMode;

    const isolated = toggleSeriesVisibilityConfig(config, 'cpu', ToggleSelection, legendNames);
    expect(keptOf(isolated)).toEqual(['cpu', 'disk']);
    expect(keptOf(toggleSeriesVisibilityConfig(config, 'cpu', AppendToSelection, legendNames))).toEqual([
      'mem',
      'net',
      'disk',
    ]);
    expect(keptOf(toggleSeriesVisibilityConfig(config, ['mem'], SetExactly, legendNames))).toEqual(['mem', 'disk']);

    // `net` stays hidden when the user adds `mem`, and a second click on `cpu` shows each series again.
    expect(keptOf(toggleSeriesVisibilityConfig(isolated, 'mem', AppendToSelection, legendNames))).toEqual([
      'cpu',
      'disk',
      'mem',
    ]);
    expect(toggleSeriesVisibilityConfig(isolated, 'cpu', ToggleSelection, legendNames)).toEqual(config);

    // A panel JSON that a person wrote can have only the `legend` key.
    config.overrides[0].properties[0].value = { legend: true };
    expect(keptOf(toggleSeriesVisibilityConfig(config, 'cpu', ToggleSelection, legendNames))).toEqual(['cpu', 'disk']);
  });

  it('preserves unrelated color overrides when toggling visibility', () => {
    const withColor = changeSeriesColorConfig(emptyConfig(), 'cpu', '#ff0000');

    const result = toggleSeriesVisibilityConfig(withColor, 'mem', SeriesVisibilityChangeMode.AppendToSelection, names);

    expect(getSeriesColorOverride(result, 'cpu', theme)).toBe('#ff0000');
    expect(getHiddenSeriesNames(result, names)).toEqual(new Set(['mem']));
  });
});

describe('isSeriesHiddenByName', () => {
  const rule = (name: string, value: { viz: boolean; legend: boolean; tooltip: boolean }) => ({
    matcher: { id: FieldMatcherID.byName, options: name },
    properties: [{ id: 'custom.hideFrom', value }],
  });
  const on = { viz: true, legend: true, tooltip: true };
  const off = { viz: false, legend: false, tooltip: false };
  const areas = ['viz', 'legend', 'tooltip'] as const;

  // Grafana applies the overrides in order, so the last value of `custom.hideFrom` is the value of the field.
  it.each(areas)('reads the %s toggle of the last override that names the series', (area) => {
    const config = (...overrides: Array<ReturnType<typeof rule>>): FieldConfigSource => ({ defaults: {}, overrides });

    expect(isSeriesHiddenByName(config(rule('cpu', on), rule('cpu', off)), 'cpu', area)).toBe(false);
    expect(isSeriesHiddenByName(config(rule('cpu', off), rule('cpu', on)), 'cpu', area)).toBe(true);
  });

  it('does not read an override that names another series, or one with no `custom.hideFrom`', () => {
    const color = {
      matcher: { id: FieldMatcherID.byName, options: 'cpu' },
      properties: [{ id: 'color', value: { mode: FieldColorModeId.Fixed, fixedColor: 'red' } }],
    };
    const config: FieldConfigSource = { defaults: {}, overrides: [rule('cpu', on), color, rule('mem', off)] };

    expect(isSeriesHiddenByName(config, 'cpu', 'tooltip')).toBe(true);
    expect(isSeriesHiddenByName(config, 'mem', 'tooltip')).toBe(false);
  });
});

describe('the legend state', () => {
  const hideMem = (config: FieldConfigSource) =>
    toggleSeriesVisibilityConfig(config, 'mem', SeriesVisibilityChangeMode.AppendToSelection, names);
  /** The state after the legend gives `next` while the panel draws with `current`. */
  const change = (state: LegendOverrides | undefined, next: FieldConfigSource, current: FieldConfigSource) =>
    mergeLegendOverrides(state, readLegendChange(next, current));

  it('reads no change when the legend changed nothing', () => {
    const config = changeSeriesColorConfig(emptyConfig(), 'cpu', '#111111');
    expect(readLegendChange(config, config)).toEqual({ colors: new Map() });
  });

  it('reads one visibility change, and one color change', () => {
    const base = emptyConfig();
    expect(readLegendChange(hideMem(base), base).hide).toBeDefined();
    const color = readLegendChange(changeSeriesColorConfig(base, 'mem', '#222222'), base);
    expect([...color.colors.keys()]).toEqual(['mem']);
    expect(color.hide).toBeUndefined();
  });

  it('keeps the earlier changes of the user when a later change is another one', () => {
    const base = emptyConfig();
    const first = change(undefined, hideMem(base), base);
    const drawn = applyLegendOverrides(base, first);
    const second = change(first, changeSeriesColorConfig(drawn, 'cpu', '#222222'), drawn);
    const applied = applyLegendOverrides(base, second);
    expect(getHiddenSeriesNames(applied, names)).toEqual(new Set(['mem']));
    expect(getSeriesColorOverride(applied, 'cpu', theme)).toBe('#222222');
  });

  it('keeps a change that equals the overrides of the current viz spec', () => {
    // The viz spec hides `mem`, as the user did. A later color change must not drop the choice of the user.
    const specHidesMem = hideMem(emptyConfig());
    const first = change(undefined, hideMem(emptyConfig()), emptyConfig());
    const drawn = applyLegendOverrides(specHidesMem, first);
    const second = change(first, changeSeriesColorConfig(drawn, 'cpu', '#222222'), drawn);
    // A later viz spec has no hidden series, and the user still hides `mem`.
    expect(getHiddenSeriesNames(applyLegendOverrides(emptyConfig(), second), names)).toEqual(new Set(['mem']));
  });

  it('keeps a color that equals the color of the current viz spec', () => {
    const specColor = changeSeriesColorConfig(emptyConfig(), 'cpu', '#111111');
    const first = change(undefined, changeSeriesColorConfig(emptyConfig(), 'cpu', '#111111'), emptyConfig());
    const drawn = applyLegendOverrides(specColor, first);
    const second = change(first, hideMem(drawn), drawn);
    const newSpec = changeSeriesColorConfig(emptyConfig(), 'cpu', '#999999');
    expect(getSeriesColorOverride(applyLegendOverrides(newSpec, second), 'cpu', theme)).toBe('#111111');
  });

  it('reads that the user showed each series, also when the viz spec hides some', () => {
    const specHides = hideMem(emptyConfig());
    const legend = change(undefined, hideMem(specHides), specHides);
    expect(legend.hide).toBeNull();
    expect(getHiddenSeriesNames(applyLegendOverrides(specHides, legend), names)).toEqual(new Set());
  });

  it('gives the legend state priority over the viz spec, with each color in a rule at the end', () => {
    const hidden = change(undefined, hideMem(emptyConfig()), emptyConfig());
    const drawn = applyLegendOverrides(emptyConfig(), hidden);
    const legend = change(hidden, changeSeriesColorConfig(drawn, 'cpu', '#222222'), drawn);
    // A new viz spec hides `disk` and gives `cpu` another color.
    const newSpec = changeSeriesColorConfig(
      toggleSeriesVisibilityConfig(emptyConfig(), 'disk', SeriesVisibilityChangeMode.AppendToSelection, names),
      'cpu',
      '#333333'
    );
    const applied = applyLegendOverrides(newSpec, legend);
    expect(getHiddenSeriesNames(applied, names)).toEqual(new Set(['mem']));
    expect(applied.overrides.at(-1)).toMatchObject({ matcher: { id: FieldMatcherID.byName, options: 'cpu' } });
    expect(applied.overrides.at(-1)?.properties).toEqual([
      { id: 'color', value: { mode: FieldColorModeId.Fixed, fixedColor: '#222222' } },
    ]);
  });
});

describe('getConfiguredHideFrom', () => {
  const frame = toDataFrame({
    fields: [
      { name: 'x', type: FieldType.number, values: [1] },
      { name: 'cpu', type: FieldType.number, values: [2] },
      { name: 'host', type: FieldType.string, values: ['a'] },
    ],
  });
  const [x, cpu, host] = frame.fields;
  const hideFrom = (value: object) => [{ id: 'custom.hideFrom', value }];
  const read = (fieldConfig: FieldConfigSource) => {
    const resolve = getConfiguredHideFrom(fieldConfig);
    return [x, cpu, host].map((field) => resolve(field, frame, [frame]));
  };
  const off = { viz: false, legend: false, tooltip: false };

  it('reads the defaults and the overrides in order, with any matcher', () => {
    expect(
      read({
        defaults: { custom: { hideFrom: { viz: false, legend: false, tooltip: true } } },
        overrides: [
          {
            matcher: { id: FieldMatcherID.byType, options: FieldType.number },
            properties: hideFrom({ tooltip: false }),
          },
          { matcher: { id: FieldMatcherID.byRegexp, options: 'c.*' }, properties: hideFrom({ viz: true }) },
        ],
      })
    ).toEqual([
      { viz: false, legend: false, tooltip: false },
      { viz: true, legend: false, tooltip: false },
      { viz: false, legend: false, tooltip: true },
    ]);
  });

  it.each([
    ['byRegexp with the g flag', { id: FieldMatcherID.byRegexp, options: '/x|cpu|host/g' }],
    ['byRegexp with the y flag', { id: FieldMatcherID.byRegexp, options: '/x|cpu|host/y' }],
    ['byRegexpOrNames', { id: FieldMatcherID.byRegexpOrNames, options: { pattern: '/cpu|host/g', names: ['x'] } }],
  ])('hides each field that the pattern matches, with %s', (_, matcher) => {
    const hidden = read({ defaults: {}, overrides: [{ matcher, properties: hideFrom({ tooltip: true }) }] });
    expect(hidden.map(({ tooltip }) => tooltip)).toEqual([true, true, true]);
  });

  it('matches a regex with the display name of the field, as Grafana', () => {
    const renamed = toDataFrame({
      fields: [{ name: 'Value', type: FieldType.number, values: [1], config: { displayName: 'cpu load' } }],
    });
    const tooltipHidden = (options: string) =>
      getConfiguredHideFrom({
        defaults: {},
        overrides: [{ matcher: { id: FieldMatcherID.byRegexp, options }, properties: hideFrom({ tooltip: true }) }],
      })(renamed.fields[0], renamed, [renamed]).tooltip;
    expect([tooltipHidden('/^cpu/'), tooltipHidden('/^Value/')]).toEqual([true, false]);
  });

  it('leaves out the override of a legend click, as core decoupleHideFromState', () => {
    const legend = toggleSeriesVisibilityConfig(
      emptyConfig(),
      'cpu',
      SeriesVisibilityChangeMode.ToggleSelection,
      names
    );
    expect(legend.overrides).toHaveLength(1);
    expect(read(legend)).toEqual([off, off, off]);
  });
});
