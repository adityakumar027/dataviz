import { type ScatterSeriesOption } from 'echarts';
import { type MarkerLayerStyle } from 'lib/grafana/geo/dimensions';

/**
 * The name of each data item as a label with the core text options, as core `textLabel`.
 * https://echarts.apache.org/en/option.html#series-scatter.label
 */
export function buildTextLabel(style: NonNullable<MarkerLayerStyle['text']>): ScatterSeriesOption['label'] {
  const { fontSize, fontFamily, textAlign, textBaseline, offsetX, offsetY } = style;
  return {
    show: true,
    // Not the template `{b}`: ECharts changes `$$` and `$&` in the name when it fills a template.
    formatter: ({ name }) => name,
    position: [offsetX, offsetY],
    align: textAlign,
    verticalAlign: textBaseline,
    fontSize,
    fontFamily,
    fontWeight: 'normal',
    // Without it, the label has the ECharts scatter default opacity of 0.8.
    opacity: 1,
  };
}
