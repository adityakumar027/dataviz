import * as d3ScaleChromatic from 'd3-scale-chromatic';
import { type HeatmapColorScheme, type HeatmapGradient, type HeatmapLayout } from 'lib/echarts/options/types';

export const heatmapColorSchemeDefault: HeatmapGradient = 'spectral';
/** Default heatmap layout: the continuous, interval-cell dataplane rendering. */
export const heatmapLayoutDefault: HeatmapLayout = 'binned';
/**
 * Color stops per scheme, low value -> high value. Kept as static gradients
 * (matching common scientific colormaps) so the layer reads consistently in
 * both themes; the visualMap interpolates between the stops.
 */
export const COLOR_SCHEMES: Record<HeatmapGradient, string[]> = {
  spectral: [
    '#5e4fa2',
    '#3288bd',
    '#66c2a5',
    '#abdda4',
    '#e6f598',
    '#fee08b',
    '#fdae61',
    '#f46d43',
    '#d53e4f',
    '#9e0142',
  ],
  blues: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b'],
  turbo: [
    '#30123b',
    '#4145ab',
    '#4675ed',
    '#39a2fc',
    '#1bcfd4',
    '#24eca6',
    '#61fc6c',
    '#a4fc3b',
    '#d1e834',
    '#f3c63a',
    '#fe9b2d',
    '#f36315',
    '#d93806',
    '#b11901',
    '#7a0402',
  ],
  magma: ['#000004', '#1c1044', '#4f127b', '#812581', '#b5367a', '#e55064', '#fb8761', '#fec287', '#fcfdbf'],
};
/** Resolve the gradient color stops for a scheme (falls back to the default). */
export function getHeatmapColors(scheme?: HeatmapColorScheme): string[] {
  return (scheme && !isCoreHeatmapScheme(scheme) && COLOR_SCHEMES[scheme]) || COLOR_SCHEMES[heatmapColorSchemeDefault];
}

/**
 * The schemes of core Heatmap, in the sequence of the core editor. The value is the theme in which core reverses
 * the d3 scheme (`colorSchemes` in the core file below).
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/heatmap/palettes.ts
 */
export const CORE_HEATMAP_SCHEMES = {
  // Diverging
  BrBG: 'always',
  PiYG: 'always',
  PRGn: 'always',
  PuOr: 'always',
  RdBu: 'always',
  RdGy: 'always',
  RdYlBu: 'always',
  RdYlGn: 'always',
  Spectral: 'always',
  // Sequential (single hue)
  Blues: 'dark',
  Greens: 'dark',
  Greys: 'dark',
  Oranges: 'dark',
  Purples: 'dark',
  Reds: 'dark',
  // Sequential (multi-hue)
  Turbo: 'light',
  Cividis: 'light',
  Viridis: 'light',
  Magma: 'light',
  Inferno: 'light',
  Plasma: 'light',
  Warm: 'light',
  Cool: 'light',
  Cubehelix: 'light',
  BuGn: 'dark',
  BuPu: 'dark',
  GnBu: 'dark',
  OrRd: 'dark',
  PuBuGn: 'dark',
  PuBu: 'dark',
  PuRd: 'dark',
  RdPu: 'dark',
  YlGnBu: 'dark',
  YlGn: 'dark',
  YlOrBr: 'dark',
  YlOrRd: 'dark',
  // Cyclical
  Rainbow: 'always',
  Sinebow: 'always',
} as const satisfies Record<string, 'always' | 'dark' | 'light'>;

export type CoreHeatmapScheme = keyof typeof CORE_HEATMAP_SCHEMES;

export const isCoreHeatmapScheme = (scheme: unknown): scheme is CoreHeatmapScheme =>
  typeof scheme === 'string' && Object.hasOwn(CORE_HEATMAP_SCHEMES, scheme);

/** The default of core `color.steps`. */
export const HEATMAP_COLOR_STEPS_DEFAULT = 64;

/** The default of core `exemplars.color`. */
export const HEATMAP_EXEMPLAR_COLOR_DEFAULT = 'rgba(255,0,255,0.7)';

/**
 * The colors of a core scheme, low value -> high value: `steps` samples of the d3 scheme, as `quantizeScheme`
 * of core makes them (see the core file above).
 * https://d3js.org/d3-scale-chromatic
 */
export function getCoreHeatmapColors(
  scheme: CoreHeatmapScheme,
  isDark: boolean,
  steps = HEATMAP_COLOR_STEPS_DEFAULT,
  reverse = false
): string[] {
  const interpolate =
    scheme === 'Cubehelix' ? d3ScaleChromatic.interpolateCubehelixDefault : d3ScaleChromatic[`interpolate${scheme}`];
  // The editor gives 2 to 128. A value from the panel JSON can be out of this range.
  const count = Math.min(128, Math.max(2, Math.round(steps)));
  const colors = Array.from({ length: count }, (_, i) => interpolate(i / (count - 1)));
  const invert = CORE_HEATMAP_SCHEMES[scheme];
  const themeReverse = invert === 'always' || invert === (isDark ? 'dark' : 'light');
  return themeReverse !== reverse ? colors.reverse() : colors;
}
/** Dimension index of the cell value within the encoded heatmap data tuple. */
export const HEATMAP_VALUE_DIM = 4;
/**
 * From this count of cells, the binned cell layer draws in large mode: one path for each color, and not one
 * element for each cell. It is the `progressiveThreshold` default of ECharts, so a heatmap below it draws
 * in one frame. See `getLargeBinnedHeatmapSeries`.
 */
export const HEATMAP_LARGE_THRESHOLD = 3000;
/** The name of the registered shape that draws the cells of one color. See `registerHeatmapCellsShape`. */
export { HEATMAP_CELLS_SHAPE } from 'lib/echarts/extensions/heatmapCellsShape';
/** Dimension index of the value within a matrix cell tuple `[xIndex, yIndex, value]`. */
export const MATRIX_VALUE_DIM = 2;
/** Reserved width (px) for the vertical visualMap color scale on the right. */
export const HEATMAP_VISUALMAP_WIDTH = 82;
/**
 * Reserved height (px) for the horizontal visualMap color scale on the bottom.
 * Sized to hold the x-axis labels AND the color bar in a dedicated band below
 * them, so the bar clears the labels instead of overlapping them.
 */
export const HEATMAP_VISUALMAP_HEIGHT = 60;
