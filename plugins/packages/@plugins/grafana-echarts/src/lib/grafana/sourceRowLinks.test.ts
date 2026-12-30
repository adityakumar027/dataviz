import { type DataFrame, FieldType, outerJoinDataFrames, toDataFrame } from '@grafana/data';
import { withSourceRowLinks } from './sourceRowLinks';

const frame = (name: string, x: number[]): DataFrame =>
  toDataFrame({
    fields: [
      { name: 'x', type: FieldType.number, values: x },
      { name, type: FieldType.string, values: x.map((_, row) => `${name}${row}`) },
    ],
  });

const linkedValues = (sources: DataFrame[]) => {
  for (const { fields } of sources) {
    const [, field] = fields;
    field.getLinks = ({ valueRowIndex }) => [
      { href: '', title: String(field.values[valueRowIndex!]), target: undefined, origin: field },
    ];
  }
  const joined = outerJoinDataFrames({ frames: sources, joinBy: ({ name }) => name === 'x' })!;
  const { fields } = withSourceRowLinks(joined, sources, ({ fields }) => fields[0]);
  return fields.slice(1).map((field) => ({
    values: field.values,
    links: field.values.map((value, row) => value && field.getLinks!({ valueRowIndex: row })[0].title),
  }));
};

describe('withSourceRowLinks', () => {
  it.each<[string, DataFrame[]]>([
    ['frames with different x values', [frame('a', [10, 30, 50]), frame('b', [20, 30, 40])]],
    ['frames in descending order', [frame('a', [50, 30, 10]), frame('b', [40, 30, 20])]],
    ['frames with the same x value in two rows', [frame('a', [10, 10, 30]), frame('b', [20, 30, 30])]],
    ['frames that share x values, two of them equal', [frame('a', [10, 10, 30]), frame('b', [10, 10, 30])]],
    ['one frame with the same x value in two rows', [frame('a', [30, 10, 10])]],
    ['one frame that the join does not change', [frame('a', [10, 20, 20, 30])]],
  ])('gives a link the source row of its joined value: %s', (_name, sources) => {
    for (const { values, links } of linkedValues(sources)) {
      expect(values.filter(Boolean).length).toBeGreaterThan(1);
      expect(links).toEqual(values);
    }
  });

  it('gives a link no row when the row is not in the source frame', () => {
    const source = frame('a', [10, 30]);
    const getLinks = jest.fn(() => []);
    source.fields[1].getLinks = getLinks;
    const [x, value] = source.fields;
    const joined = { ...source, fields: [{ ...x, values: [10, 20, 30] }, { ...value }] };
    const [, field] = withSourceRowLinks(joined, [source], ({ fields }) => fields[0]).fields;
    [0, 1, 2].forEach((valueRowIndex) => field.getLinks!({ valueRowIndex }));
    expect(getLinks.mock.calls).toEqual([[{ valueRowIndex: 0 }], [{ valueRowIndex: -1 }], [{ valueRowIndex: 1 }]]);
  });

  it('returns the same field when the join did not change it, and when it has no link supplier', () => {
    const source = frame('a', [10]);
    const [x, value] = source.fields;
    value.getLinks = () => [];
    const joined = { ...source, fields: [{ ...x }, value] };
    const { fields } = withSourceRowLinks(joined, [source], ({ fields }) => fields[0]);
    expect(fields[0]).toBe(joined.fields[0]);
    expect(fields[1]).toBe(value);
  });
});
