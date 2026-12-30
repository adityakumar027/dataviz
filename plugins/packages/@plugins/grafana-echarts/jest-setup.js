// Jest setup provided by Grafana scaffolding
require('@testing-library/jest-dom');
const { TextEncoder, TextDecoder } = require('util');

Object.assign(global, { TextDecoder, TextEncoder });

// jsdom has no `structuredClone`. The browser and Node have it, so the test gives the one of Node.
// https://developer.mozilla.org/en-US/docs/Web/API/Window/structuredClone
// The module is loaded one time: a `require` in each call is slow in jest.
const v8 = require('v8');
global.structuredClone ??= (value) => v8.deserialize(v8.serialize(value));

// webpack's DefinePlugin sets `__PLUGIN_ID__` in each build (webpack.config.ts). Each panel `module.tsx` reads it
// when it loads. A test can set its own value.
global.__PLUGIN_ID__ = 'grafana-echarts-app';
// `webpack.renderer.config.ts` sets `__RENDERER_VERSION__` to the version of `src/renderer/version.txt`. The Renderer
// `version` reads it.
global.__RENDERER_VERSION__ = require('fs')
  .readFileSync(require('path').join(__dirname, 'src/renderer/version.txt'), 'utf8')
  .trim();

// https://jestjs.io/docs/manual-mocks#mocking-methods-which-are-not-implemented-in-jsdom
Object.defineProperty(global, 'matchMedia', {
  writable: true,
  value: (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: jest.fn(), // deprecated
    removeListener: jest.fn(), // deprecated
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }),
});

// jsdom has no layout engine, so `clientWidth`/`clientHeight` are always 0. ECharts'
// `init()` reads only those two props to size the container and, when they're 0, both
// warns ("Can't get DOM width or height...") and performs its first paint at 0x0.
// Derive them from the element's inline pixel size (the Panel sets `style.width/height`
// on its chart container) so charts initialize at the intended size. zrender's own
// getSize() already falls back to `style.width`, so this keeps the two paths consistent.
// https://github.com/apache/echarts/blob/master/src/core/echarts.ts (init size check)
for (const dimension of ['Width', 'Height']) {
  Object.defineProperty(HTMLElement.prototype, `client${dimension}`, {
    configurable: true,
    get() {
      return parseInt(this.style[dimension.toLowerCase()], 10) || 0;
    },
  });
}

// jsdom ships no ResizeObserver, so `@grafana/ui`'s `VizLayout` (via react-use's
// `useMeasure`) measures its legend as 0x0 and then refuses to render its
// measure-gated children (the chart) at all. Provide a minimal synchronous
// ResizeObserver that reports the element's inline-style-derived client size
// (see the clientWidth/Height shim above), falling back to a small non-zero box
// so the legend measures a sensible size and the chart mounts.
// https://developer.mozilla.org/en-US/docs/Web/API/ResizeObserver
const FALLBACK_MEASURE_WIDTH = 240;
const FALLBACK_MEASURE_HEIGHT = 40;

global.ResizeObserver = class ResizeObserver {
  constructor(callback) {
    this.callback = callback;
  }

  observe(element) {
    const width = element.clientWidth || FALLBACK_MEASURE_WIDTH;
    const height = element.clientHeight || FALLBACK_MEASURE_HEIGHT;
    this.callback([
      {
        target: element,
        contentRect: { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height },
        // The grid of `@grafana/table` reads this one, not `contentRect`.
        contentBoxSize: [{ inlineSize: width, blockSize: height }],
      },
    ]);
  }

  unobserve() {}
  disconnect() {}
};

// jest-canvas-mock installs a recording 2D canvas context (exposing `__getEvents`),
// replacing jsdom's unimplemented getContext. This lets ECharts actually draw in
// tests so canvas snapshot matchers can compare the emitted draw calls.
// https://github.com/hustcc/jest-canvas-mock
require('jest-canvas-mock');

// zrender paints an incremental layer (each cell of a matrix heatmap, and each element of a progressive
// series) in slices of 15 ms on `platformApi.getTime()`, and paints the remaining elements
// on the next animation frame. A slow CI runner can end a slice before the last element.
// Then the capture misses elements, and that frame can run after the test disposes the
// chart: `Cannot read properties of null (reading 'layerStack')` (#51). A clock that stays
// at 0 puts each paint in one slice. ECharts runs progressive tasks on the same clock, and
// they also finish in one frame. Animations and timers use a different clock.
// https://echarts.apache.org/en/api.html#echarts.setPlatformAPI
// https://github.com/ecomfe/zrender/blob/master/src/canvas/Painter.ts (_paintPerCursorInRect)
// https://github.com/apache/echarts/blob/master/src/core/echarts.ts (progressive `remainTime`)
const zrenderPlatform = require.resolve('zrender/lib/core/platform.js', {
  paths: [require('path').dirname(require.resolve('echarts/package.json'))],
});
require(zrenderPlatform).setPlatformAPI({ getTime: () => 0 });

// Register the `toMatchCanvasSnapshot` matcher for canvas style-regression tests.
// https://github.com/grafana/jest-canvas-mock-compare
const { matchers } = require('jest-canvas-mock-compare');
expect.extend(matchers);

// Store recorded draw calls one JSON object per line. See src/test/canvasSerializer.ts
// for the format and why it has to stay valid JSON.
// https://jestjs.io/docs/expect#expectaddsnapshotserializerserializer
const { canvasEventSerializer } = require('./src/test/canvasSerializer');
expect.addSnapshotSerializer(canvasEventSerializer);

// jest-canvas-mock answers every `measureText` with `width = text.length` — one pixel per
// character, whatever the font. zrender measures *everything* through that call, including
// its line height: `getLineHeight()` is the width of `'国'`, so in jsdom a line is 1px tall
// and every multi-line label (a relations node drawn as `name\nvalue`) stacks its lines on
// top of each other instead of 12px apart. Label widths are off by ~6x in the same way, so
// `overflow: 'truncate'`, `hideOverlap`, sankey/chord label gutters and any geometry laid
// out around a text box all behave unlike the browser.
//
// Re-measure with the ratio table zrender itself uses when it renders without a canvas
// (server-side): per-character fractions of the em, measured from a real browser's
// sans-serif, with 1em for anything outside ASCII — which puts `'国'` (and so the line
// height) back at the font size. Deterministic, font-size aware, and close enough to a
// browser that a canvas baseline reads like the picture the panel actually paints.
// https://github.com/ecomfe/zrender/blob/master/src/core/platform.ts (DEFAULT_TEXT_WIDTH_MAP)
const ZRENDER_WIDTH_MAP =
  "007LLmW'55;N0500LLLLLLLLLL00NNNLzWW\\\\WQb\\0FWLg\\bWb\\WQ\\WrWWQ000CL5LLFLL0LL**F*gLLLL5F0LF\\FFF5.5N";
const ZRENDER_WIDTH_MAP_OFFSET = 20;
const ZRENDER_WIDTH_MAP_SCALE = 100;
const DEFAULT_FONT_SIZE = 12;

// char -> width as a fraction of the em, for the printable ASCII range the table covers.
const CHAR_EM_WIDTHS = Object.fromEntries(
  Array.from(ZRENDER_WIDTH_MAP, (char, index) => [
    String.fromCharCode(index + 32),
    (char.charCodeAt(0) - ZRENDER_WIDTH_MAP_OFFSET) / ZRENDER_WIDTH_MAP_SCALE,
  ])
);

const fontSizeOf = (font) => {
  const match = /((?:\d+)?\.?\d*)px/.exec(font || '');
  return (match && Number(match[1])) || DEFAULT_FONT_SIZE;
};

const measuredWidth = (text, font) => {
  const fontSize = fontSizeOf(font);
  // Same shortcut zrender takes: a monospace face is one em per character.
  if ((font || '').indexOf('mono') >= 0) {
    return fontSize * text.length;
  }
  let width = 0;
  for (const char of text) {
    const em = CHAR_EM_WIDTHS[char];
    width += em == null ? fontSize : em * fontSize;
  }
  return width;
};

// Only `width` is corrected; the rest of `TextMetrics` (ascents, baselines) stays 0 as
// jest-canvas-mock leaves it, because nothing in the chart stack reads it.
const recordMeasureText = window.CanvasRenderingContext2D.prototype.measureText;
window.CanvasRenderingContext2D.prototype.measureText = function measureText(...args) {
  const metrics = recordMeasureText.apply(this, args);
  metrics.width = measuredWidth(String(args[0] ?? ''), this.font);
  return metrics;
};

// The same mock records a `quadraticCurveTo` onto the event stream but — alone among the
// path-building calls (`moveTo`, `lineTo`, `bezierCurveTo`, `arc`, `arcTo`, `ellipse`,
// `rect`, `closePath`) — not onto the path it hands to the next `stroke`/`fill`/`clip`.
// The *assertions* never noticed, because they read the event stream; the **picture**
// does. `jest-canvas-mock-compare`'s viewer replays `stroke.props.path`, so a curve
// reached it as a bare `[beginPath, moveTo]` and drew nothing at all: a relations graph
// with any curveness rendered its nodes and its arrowheads with no lines between them.
// Push the recorded event onto the path as every sibling call does. `Path2D` borrows
// these methods off this prototype at construction, so it is repaired by the same patch.
// https://github.com/hustcc/jest-canvas-mock/blob/master/src/classes/CanvasRenderingContext2D.js
const recordQuadraticCurveTo = window.CanvasRenderingContext2D.prototype.quadraticCurveTo;
window.CanvasRenderingContext2D.prototype.quadraticCurveTo = function quadraticCurveTo(...args) {
  const recorded = this._events.length;
  recordQuadraticCurveTo.apply(this, args);
  // A non-finite argument makes the original return without recording anything at all.
  if (this._events.length > recorded) {
    this._path.push(this._events[this._events.length - 1]);
  }
};

// ECharts logs missing registrations and can still render a partial chart.
// The time brush requests the optional toolbox even when the panel has none.
const reportError = console.error;
const missingModules = new Set();
console.error = (...args) => {
  const message = String(args[0]);
  if (message.includes('is used but not imported') && !message.includes('Component toolbox is used')) {
    missingModules.add(message);
  }
  reportError(...args);
};
afterEach(() => {
  if (missingModules.size) {
    const message = [...missingModules].join('\n');
    missingModules.clear();
    throw new Error(message);
  }
});
