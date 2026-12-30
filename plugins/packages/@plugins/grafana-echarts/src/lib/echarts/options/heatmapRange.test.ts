import { applyHeatmapRange, type HeatmapRange } from './heatmapRange';

describe('applyHeatmapRange', () => {
  // A core scheme has a hidden piecewise visualMap before the color scale.
  const optionOf = (scale: object = {}) => ({
    visualMap: [{ type: 'piecewise' }, { type: 'continuous', min: 1, max: 31, ...scale }],
  });

  it.each<[string, HeatmapRange]>([
    ['on the scale', [16, 20]],
    ['with one limit', [16, Infinity]],
    ['with one end out of the scale', [-5, 16]],
    ['that starts at the end of the scale', [31, 40]],
    ['that ends at the start of the scale', [-5, 1]],
  ])('sets a range %s on the color scale only', (_, range) => {
    const option = optionOf();
    applyHeatmapRange(option, range);
    expect(option).toEqual(optionOf({ range }));
  });

  it.each<[string, object, HeatmapRange]>([
    ['the range is above the scale', {}, [32, Infinity]],
    ['the range is below the scale', {}, [-Infinity, 0]],
    ['the scale is hidden', { show: false }, [16, 20]],
  ])('keeps the full scale when %s', (_, scale, range) => {
    const option = optionOf(scale);
    applyHeatmapRange(option, range);
    expect(option).toEqual(optionOf(scale));
  });

  it('does not change an option without a color scale', () => {
    const option = { series: [] };
    applyHeatmapRange(option, [16, 20]);
    expect(option).toEqual({ series: [] });
  });
});
