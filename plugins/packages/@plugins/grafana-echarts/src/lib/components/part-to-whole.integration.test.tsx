import { FieldType, toDataFrame } from '@grafana/data';
import { renderTooltipPanel } from 'test/tooltipPointer';

it('draws the sum of the slices in the donut center', async () => {
  const chart = await renderTooltipPanel({
    frames: [
      toDataFrame({
        fields: [
          { name: 'Sales', type: FieldType.number, values: [13] },
          { name: 'Other', type: FieldType.number, values: [29] },
        ],
      }),
    ],
    seriesType: 'pie',
    family: 'part-to-whole',
    options: {
      editorMode: 'advanced',
      reduceOptions: { values: false, calcs: ['sum'] },
      pieType: 'donut',
      displayLabels: ['value'],
      labelPosition: 'center',
      centerValueReducer: 'sum',
    },
  });
  const labels = chart
    .getZr()
    .storage.getDisplayList(true)
    .filter((element) => 'text' in element.style && element.style.text === '42');
  expect(labels).toHaveLength(1);
});
