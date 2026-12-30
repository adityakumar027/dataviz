import { type StandardEditorProps } from '@grafana/data';
import { Input } from '@grafana/ui';
import { type HeatmapColorScaleWidth } from 'lib/echarts/options/types';
import React, { type ChangeEvent } from 'react';

export function ColorScaleWidthEditor({
  id,
  value,
  onChange,
}: StandardEditorProps<HeatmapColorScaleWidth | undefined>) {
  return (
    <Input
      id={id}
      value={value ?? ''}
      placeholder="Auto, px, or % (e.g. 220 or 35%)"
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        const text = event.currentTarget.value.trim();
        const numeric = Number(text);
        onChange(text === '' ? undefined : Number.isNaN(numeric) ? text : numeric);
      }}
      onInputCapture={(event) => event.stopPropagation()}
    />
  );
}
