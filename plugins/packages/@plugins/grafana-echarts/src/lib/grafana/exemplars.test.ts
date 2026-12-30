import { type DataFrame, DataTopic, FieldType, type InterpolateFunction, toDataFrame } from '@grafana/data';
import { hasExemplars, readExemplarFrame, readExemplarFrames } from 'lib/grafana/exemplars';

const exemplarFrame = (name = 'exemplar', time = FieldType.time) =>
  toDataFrame({
    name,
    meta: { dataTopic: DataTopic.Annotations, custom: { resultType: 'exemplar' } },
    fields: [
      { name: 'Time', type: time, values: [1000, 2000] },
      { name: 'Value', type: FieldType.number, values: [0.4, 2] },
      {
        name: 'traceID',
        type: FieldType.string,
        values: ['a1', 'b2'],
        config: { links: [{ title: 'Trace in $env', url: 'https://traces.example/${__value.raw}' }] },
      },
    ],
  });

const noVariables = (value: string) => value;

describe('readExemplarFrame', () => {
  it('reads the first frame named exemplar, as core Heatmap', () => {
    const annotation = toDataFrame({ fields: [{ name: 'time', type: FieldType.time, values: [1000] }] });
    const second = toDataFrame({
      name: 'exemplar',
      fields: [
        { name: 'Time', type: FieldType.time, values: [5000] },
        { name: 'Value', type: FieldType.number, values: [7] },
      ],
    });
    const frame = readExemplarFrame([annotation, exemplarFrame(), second], noVariables);
    expect(frame?.fields.map((field) => field.values)).toEqual([
      [1000, 2000],
      [0.4, 2],
      ['a1', 'b2'],
    ]);
  });

  it.each([
    ['no annotations', undefined],
    ['no frame named exemplar', [exemplarFrame('Deploys')]],
    ['an exemplar frame with no rows', [toDataFrame({ name: 'exemplar', fields: [] })]],
    ['an exemplar frame with no time first', [exemplarFrame('exemplar', FieldType.number)]],
  ])('reads no frame for %s', (_case, annotations?: DataFrame[]) => {
    expect(readExemplarFrame(annotations, noVariables)).toBeUndefined();
  });

  it('gives each field its data links, with the variables of the panel', () => {
    // As `templateSrv.replace` of Grafana: a dashboard variable, and `__value` from the data context of the link.
    const replaceVariables: InterpolateFunction = (value, scopedVars) => {
      const { field, rowIndex } = scopedVars?.__dataContext?.value ?? {};
      const raw: unknown = rowIndex === undefined ? undefined : field?.values[rowIndex];
      return value.replace('$env', 'prod').replace('${__value.raw}', String(raw));
    };
    const frame = readExemplarFrame([exemplarFrame()], replaceVariables);
    const links = frame?.fields[2].getLinks?.({ valueRowIndex: 1 });
    expect(links?.map(({ title, href }) => ({ title, href }))).toEqual([
      { title: 'Trace in prod', href: 'https://traces.example/b2' },
    ]);
    expect(frame?.fields[1].getLinks?.({ valueRowIndex: 1 })).toEqual([]);
  });

  it('does not change the frame of the annotations', () => {
    const source = exemplarFrame();
    readExemplarFrame([source], noVariables);
    expect(source.fields.map((field) => field.getLinks)).toEqual([undefined, undefined, undefined]);
  });
});

describe('readExemplarFrames', () => {
  it('reads each exemplar frame that has exemplars, as core Time series', () => {
    const empty = toDataFrame({ name: 'exemplar', fields: [] });
    const frames = readExemplarFrames([exemplarFrame(), empty, exemplarFrame('Deploys'), exemplarFrame()], noVariables);
    expect(frames).toHaveLength(2);
    expect(frames[1].fields[2].getLinks?.({ valueRowIndex: 0 })).toHaveLength(1);
    expect(readExemplarFrames(undefined, noVariables)).toEqual([]);
  });
});

describe('hasExemplars', () => {
  it('finds a frame with the exemplar result type, as the core editor', () => {
    expect(hasExemplars([exemplarFrame('A')])).toBe(true);
    expect(hasExemplars([toDataFrame({ name: 'exemplar', fields: [] })])).toBe(false);
    expect(hasExemplars([])).toBe(false);
    expect(hasExemplars(undefined)).toBe(false);
  });
});
