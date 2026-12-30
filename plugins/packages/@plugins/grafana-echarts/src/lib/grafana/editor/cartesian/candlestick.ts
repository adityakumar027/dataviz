import { FieldType, type PanelOptionsEditorBuilder } from '@grafana/data';
import { candlestickDefaultNames } from 'editor/cartesian';
import { seriesTypePath } from 'editor/constants';
import { type PanelOptions } from 'types';

/** The field pickers, with the names and the descriptions of core `getCandlestickFieldsInfo`. */
const pickers = [
  { key: 'open', name: 'Open', description: 'Value at the start of the period' },
  { key: 'high', name: 'High', description: 'Maximum value within the period' },
  { key: 'low', name: 'Low', description: 'Minimum value within the period' },
  { key: 'close', name: 'Close', description: 'Value at the end of the period' },
  { key: 'volume', name: 'Volume', description: 'Sample count within the period. The panel does not draw it yet.' },
] as const;

/**
 * Register the field pickers of a candlestick, with the paths of core Candlestick (`fields.open` and so on). Read
 * by `findCandlestickFields`. Candlestick is a panel series type only, so the `showIf` reads the panel option.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/candlestick/module.tsx
 */
export function addCartesianCandlestickOptions(builder: PanelOptionsEditorBuilder<PanelOptions>) {
  for (const { key, name, description } of pickers) {
    builder.addFieldNamePicker({
      path: `fields.${key}`,
      name,
      description,
      category: ['Candlestick'],
      settings: {
        filter: (field) => field.type === FieldType.number,
        placeholderText: `Auto (${candlestickDefaultNames[key].join(', ')})`,
      },
      showIf: (options) => options[seriesTypePath] === 'candlestick',
    });
  }
}
