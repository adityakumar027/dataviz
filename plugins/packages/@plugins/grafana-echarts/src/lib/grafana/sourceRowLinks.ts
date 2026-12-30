import { type DataFrame, type Field } from '@grafana/data';

/**
 * The row of `sourceX` that the joined row `row` comes from. Equal x values count from the end, because a join of
 * frames with different x values keeps only the last of them. `-1`: the source has no such row, for example a row of
 * another frame or a row that Disconnect values added.
 */
function findSourceRow(sourceX: unknown[], x: unknown[], row: number): number {
  let joinedRow = x.length;
  let sourceRow = sourceX.length;
  do {
    joinedRow = x.lastIndexOf(x[row], joinedRow - 1);
    sourceRow = sourceX.lastIndexOf(x[row], sourceRow - 1);
  } while (joinedRow > row && sourceRow > 0);
  return sourceRow;
}

export function withSourceRowLinks(
  joined: DataFrame,
  sources: DataFrame[],
  findX: (frame: DataFrame) => Field | undefined
): DataFrame {
  const x = findX(joined)?.values ?? [];
  const sourceFields = new Set(sources.flatMap(({ fields }) => fields));
  return {
    ...joined,
    fields: joined.fields.map((field) => {
      const { getLinks } = field;
      if (!getLinks || sourceFields.has(field)) {
        return field;
      }
      return {
        ...field,
        getLinks: (config) => {
          const source = sources.find(({ fields }) => fields.some((item) => item.getLinks === getLinks));
          const sourceX = (source && findX(source)?.values) ?? [];
          return getLinks({ ...config, valueRowIndex: findSourceRow(sourceX, x, config.valueRowIndex!) });
        },
      };
    }),
  };
}
