import { type StandardEditorProps } from '@grafana/data';
import { fireEvent, render, screen } from '@testing-library/react';
import { type HeatmapColorScaleWidth } from 'lib/echarts/options/types';
import React from 'react';
import { ColorScaleWidthEditor } from './ColorScaleWidthEditor';

function renderEditor(value?: HeatmapColorScaleWidth) {
  const onChange = jest.fn();
  const props = { id: 'width', value, onChange } as unknown as StandardEditorProps<HeatmapColorScaleWidth | undefined>;
  render(<ColorScaleWidthEditor {...props} />);
  return { onChange, input: screen.getByPlaceholderText('Auto, px, or % (e.g. 220 or 35%)') };
}

describe('ColorScaleWidthEditor', () => {
  it.each([
    [220, '220'],
    ['35%', '35%'],
    [undefined, ''],
  ])('shows the saved width %j', (value, text) => {
    expect(renderEditor(value).input).toHaveValue(text);
  });

  it.each([
    ['120', 120],
    [' 35% ', '35%'],
    ['200px', '200px'],
    ['', undefined],
    ['   ', undefined],
  ])('saves %j as %j, as the legend width of core', (text, saved) => {
    const { onChange, input } = renderEditor(220);
    fireEvent.change(input, { target: { value: text } });
    expect(onChange).toHaveBeenLastCalledWith(saved);
  });
});
