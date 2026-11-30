import { FieldType } from '@grafana/data';
import { type RenderState } from '@grafana/viz-contract/renderer-api';
import { act, screen, waitFor } from '@testing-library/react';
import { getInstanceByDom } from 'lib/echarts/echarts';
import { fixtureSpec, fixtureState } from 'test/rendererFixtures';
import { drawnTexts } from 'test/statCanvas';
import { render, specVersions } from './index';

/** An element with a size: jsdom has no layout, so `clientWidth` and `clientHeight` are 0. */
function sizedElement(): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: 600 });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 300 });
  document.body.appendChild(el);
  return el;
}

/** Renders `spec` and waits for the first final state. */
async function draw(spec: unknown) {
  const el = sizedElement();
  const states: RenderState[] = [];
  const handle = render(el, spec, { onState: (state) => states.push(state) });
  await waitFor(() => expect(el.getAttribute('data-viz-state')).not.toBe('rendering'));
  return { el, states, handle };
}

let consoleError: jest.SpyInstance;
beforeEach(() => {
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
  document.body.innerHTML = '';
});

describe('the state of a draw', () => {
  // contract-rule: fixtures.10
  // contract-rule: state.3
  // contract-rule: state.4
  it.each([
    'error-invalid-spec',
    'error-unsupported-spec-version',
    'error-unsupported-panel-type',
    'error-all-queries-failed',
    'no-data',
    'partial-error',
  ])('%s gives the state of its state.json', async (set) => {
    const expected = fixtureState(set);
    const { el, states } = await draw(fixtureSpec(set));
    await waitFor(() => expect(states.at(-1)).toEqual(expected));
    expect(states).toHaveLength(1);
    expect(el.getAttribute('data-viz-state')).toBe(expected.state);
    expect(el.getAttribute('data-viz-error')).toBe(expected.error?.code ?? null);
  });

  // contract-rule: delivery.3
  it('shows unsupported-spec-version for a specVersion that is not in specVersions', async () => {
    const spec = fixtureSpec('error-unsupported-spec-version') as { specVersion: number };
    expect(specVersions).not.toContain(spec.specVersion);
    const { el } = await draw(spec);
    expect(el.getAttribute('data-viz-error')).toBe('unsupported-spec-version');
  });

  it('shows the error message in place of the chart, one line for each failed query', async () => {
    await draw(fixtureSpec('error-all-queries-failed'));
    const alert = screen.getByRole('alert');
    expect(alert.children).toHaveLength(2);
    expect(alert.textContent).toContain('Query B failed: context deadline exceeded');
  });

  it('shows No data for frames with no rows', async () => {
    await draw(fixtureSpec('no-data'));
    expect(screen.getByText('No data')).toBeInTheDocument();
  });

  // contract-rule: state.5
  it('gives panel-error when the panel shows its own error view, with the notices', async () => {
    const spec = fixtureSpec('smoke-timeseries');
    (spec.panel as Record<string, unknown>).fieldConfig = { defaults: { unit: 'foo' } };
    (spec.data as { results: unknown }).results = {
      A: {
        status: 200,
        frames: [
          {
            schema: {
              fields: [
                { name: 'time', type: FieldType.time },
                { name: 'v', type: FieldType.number },
                { name: 'v', type: FieldType.number },
              ],
            },
            data: {
              values: [
                [1, 2],
                [1, 2],
                [3, 4],
              ],
            },
          },
        ],
      },
    };
    const { states } = await draw(spec);
    const message = 'Two fields have the name v. Rename one with Organize fields.';
    expect(states.at(-1)).toEqual({
      state: 'error',
      error: { code: 'panel-error', message },
      notices: [
        { code: 'unit-unknown', message: 'Unit foo is not a Grafana unit. The values show with foo as a suffix.' },
      ],
    });
    expect(screen.getByRole('alert').textContent).toBe(message);
  });

  // contract-rule: state.12
  it('does not call onState again for a second draw with the same state', async () => {
    const { el, states } = await draw(fixtureSpec('smoke-timeseries'));
    expect(states).toEqual([{ state: 'ready', notices: [] }]);
    const chart = getInstanceByDom(el.querySelector('[_echarts_instance_]') as HTMLElement)!;
    let finished = 0;
    chart.on('finished', () => {
      finished++;
    });
    act(() => chart.resize({ width: 500, height: 250 }));
    await waitFor(() => expect(finished).toBeGreaterThan(0));
    expect(states).toHaveLength(1);
  });

  // contract-rule: state.13
  it('keeps the state when onState throws, and writes the error to the console', async () => {
    const el = sizedElement();
    const thrown = new Error('app bug');
    render(el, fixtureSpec('smoke-timeseries'), {
      onState: () => {
        throw thrown;
      },
    });
    await waitFor(() => expect(el.getAttribute('data-viz-state')).toBe('ready'));
    expect(consoleError).toHaveBeenCalledWith('grafana-viz:', thrown);
  });

  // contract-rule: renderer.5
  it('removes the attributes on destroy', async () => {
    const { el, handle } = await draw(fixtureSpec('smoke-timeseries'));
    act(() => handle.destroy());
    expect(el.hasAttribute('data-viz-state')).toBe(false);
  });
});

type SpecField = { name: string; type: FieldType; values: unknown[] };

/** The spec of the smoke set `set` with one frame for each list of fields. A field has the rows of its `values`. */
const framesSpec = (set: string, ...frames: SpecField[][]) => {
  const spec = fixtureSpec(set);
  (spec.data as { results: unknown }).results = {
    A: {
      status: 200,
      frames: frames.map((fields) => ({
        schema: { fields: fields.map(({ name, type }) => ({ name, type })) },
        data: { values: fields.map(({ values }) => values) },
      })),
    },
  };
  return spec;
};

/** 53 number fields with one row each: 3 more than `maxSeries`. */
const manyNumberFields = Array.from({ length: 53 }, (_, i) => ({ name: `s${i}`, type: FieldType.number, values: [i] }));

/** The `series-truncated` state of `manyNumberFields`. */
const truncatedState: RenderState = {
  state: 'ready',
  notices: [{ code: 'series-truncated', message: '3 series are not shown. The first 50 series are drawn.' }],
};

describe('the state of a gauge draw', () => {
  // contract-rule: state.5
  it('gives panel-error with the fix steps when the frames have rows and no number field', async () => {
    const { states } = await draw(framesSpec('smoke-gauge', [{ name: 'host', type: FieldType.string, values: ['a'] }]));
    const message = 'Cannot visualize data. Add a number field. Each number field is one gauge.';
    expect(states.at(-1)).toEqual({ state: 'error', error: { code: 'panel-error', message }, notices: [] });
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  /** The center and the radius of each gauge series that the chart in `el` draws. */
  const gaugeGeometry = (el: HTMLElement) => {
    const chart = getInstanceByDom(el.querySelector('[_echarts_instance_]') as HTMLElement)!;
    const series = chart.getOption().series as Array<{ center: number[]; radius: number }>;
    return series.map(({ center, radius }) => [...center, radius]);
  };

  // `ready` alone shows only that the draw did not throw (`state.5`). The geometry shows that the gauges draw.
  it('draws the gauges of the default options when an option has a value of the wrong type', async () => {
    const spec = fixtureSpec('smoke-gauge');
    (spec.panel as Record<string, unknown>).options = {
      shape: 'square',
      barWidthFactor: 'wide',
      textMode: 7,
      showThresholdMarkers: 'yes',
      reduceOptions: 'last',
    };
    const wrong = await draw(spec);
    expect(wrong.states.at(-1)).toEqual({ state: 'ready', notices: [] });
    const geometry = gaugeGeometry(wrong.el);
    expect(geometry.length).toBeGreaterThan(0);
    expect(geometry.flat().every(Number.isFinite)).toBe(true);

    const defaults = await draw(fixtureSpec('smoke-gauge'));
    expect(geometry).toEqual(gaugeGeometry(defaults.el));
  });

  // contract-rule: state.19
  it('gives series-truncated for more number fields than maxSeries', async () => {
    const { states } = await draw(framesSpec('smoke-gauge', manyNumberFields));
    expect(states.at(-1)).toEqual(truncatedState);
  });

  // The cut counts number fields, not gauges. With all values, each row is one gauge, and `limit` sets their number.
  it('does not cut the rows of one number field: 60 gauges with all values and a limit of 60', async () => {
    const spec = framesSpec('smoke-gauge', [
      { name: 'load', type: FieldType.number, values: Array.from({ length: 60 }, (_, i) => i) },
    ]);
    (spec.panel as Record<string, unknown>).options = { reduceOptions: { values: true, calcs: [], limit: 60 } };
    const { el, states } = await draw(spec);
    expect(states.at(-1)).toEqual({ state: 'ready', notices: [] });
    // Each gauge is two series: the threshold band and the value bar.
    expect(gaugeGeometry(el)).toHaveLength(120);
  });
});

describe('the state of a stat draw', () => {
  /** The texts that the chart in `el` draws. */
  const statTexts = (el: HTMLElement) =>
    [...el.querySelectorAll('canvas')].flatMap((canvas) => drawnTexts(canvas.getContext('2d')!.__getEvents()));

  // `ready` alone shows only that the draw did not throw (`state.5`). The texts show that the cells draw.
  it('draws the last value and the name of each number field', async () => {
    const { el, states } = await draw(fixtureSpec('smoke-stat'));
    expect(states.at(-1)).toEqual({ state: 'ready', notices: [] });
    expect(statTexts(el)).toEqual(expect.arrayContaining(['requests', '1242', 'errors', '7']));
  });

  // contract-rule: state.5
  it('gives panel-error with the fix steps when the frames have rows and no number field', async () => {
    const { states } = await draw(framesSpec('smoke-stat', [{ name: 'host', type: FieldType.string, values: ['a'] }]));
    const message =
      'Cannot visualize data. Add a number field. To show text fields, set Value options > Fields to All Fields.';
    expect(states.at(-1)).toEqual({ state: 'error', error: { code: 'panel-error', message }, notices: [] });
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('draws the value of each number field when an option has a value of the wrong type', async () => {
    const spec = fixtureSpec('smoke-stat');
    (spec.panel as Record<string, unknown>).options = {
      orientation: 7,
      textMode: 'big',
      colorMode: 7,
      graphMode: 'yes',
      justifyMode: 7,
      wideLayout: 'yes',
      showPercentChange: 'yes',
      text: 'large',
      reduceOptions: 'last',
    };
    const { el, states } = await draw(spec);
    expect(states.at(-1)).toEqual({ state: 'ready', notices: [] });
    expect(statTexts(el)).toEqual(expect.arrayContaining(['1242', '7']));
  });

  // contract-rule: state.19
  it('gives series-truncated for more number fields than maxSeries', async () => {
    const { states } = await draw(framesSpec('smoke-stat', manyNumberFields));
    expect(states.at(-1)).toEqual(truncatedState);
  });

  // The cut counts number fields, not cells. With all values, each row is one cell, and `limit` sets their number.
  it('does not cut the rows of one number field: 60 cells with all values and a limit of 60', async () => {
    const values = Array.from({ length: 60 }, (_, i) => 100 + i);
    const spec = framesSpec('smoke-stat', [{ name: 'load', type: FieldType.number, values }]);
    (spec.panel as Record<string, unknown>).options = { reduceOptions: { values: true, calcs: [], limit: 60 } };
    const { el, states } = await draw(spec);
    expect(states.at(-1)).toEqual({ state: 'ready', notices: [] });
    expect(statTexts(el)).toEqual(expect.arrayContaining(values.map(String)));
  });

  // A text field is not a series. With all fields (`reduceOptions.fields`), each text field is one cell also.
  it('does not cut the text fields: 60 cells with all fields', async () => {
    const hosts = Array.from({ length: 60 }, (_, i) => `host-${i}`);
    const spec = framesSpec(
      'smoke-stat',
      hosts.map((host, i) => ({ name: `s${i}`, type: FieldType.string, values: [host] }))
    );
    (spec.panel as Record<string, unknown>).options = { reduceOptions: { calcs: ['lastNotNull'], fields: '/.*/' } };
    const { el, states } = await draw(spec);
    expect(states.at(-1)).toEqual({ state: 'ready', notices: [] });
    expect(statTexts(el)).toEqual(expect.arrayContaining(hosts));
  });

  // contract-rule: state.19
  it('keeps the text field of a frame that loses its number field to the cut', async () => {
    const spec = framesSpec('smoke-stat', manyNumberFields.slice(0, 50), [
      { name: 'time', type: FieldType.time, values: [1790353477294] },
      { name: 'load', type: FieldType.number, values: [777] },
      { name: 'host', type: FieldType.string, values: ['host-a'] },
    ]);
    (spec.panel as Record<string, unknown>).options = { reduceOptions: { calcs: ['lastNotNull'], fields: '/.*/' } };
    const { el, states } = await draw(spec);
    expect(states.at(-1)).toEqual({
      state: 'ready',
      notices: [{ code: 'series-truncated', message: '1 series are not shown. The first 50 series are drawn.' }],
    });
    const texts = statTexts(el);
    expect(texts).toContain('host-a');
    expect(texts).not.toContain('777');
  });
});
