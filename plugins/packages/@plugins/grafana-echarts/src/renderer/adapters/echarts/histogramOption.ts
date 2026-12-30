import { seriesTypePath } from 'editor/constants';

/**
 * Change the `histogram` switch of a viz spec to the series type: `histogram: true` becomes
 * `seriesType: "histogram"`, and the `histogram` key is removed. Options with no `histogram` key do not change.
 * The `histogram` row of the contract 1.41.0 has the switch, and the Source writes the options of the row into
 * each `histogram` chart (`tool.41`). The cartesian panel has no migration: the panel plugin is not released,
 * and a save writes the core panel (`save.59`).
 */
export function migrateHistogramOption<T extends object>(options: T): T {
  if (!('histogram' in options)) {
    return options;
  }
  const result = { ...options, ...(options.histogram === true && { [seriesTypePath]: 'histogram' }) };
  delete result.histogram;
  return result;
}
