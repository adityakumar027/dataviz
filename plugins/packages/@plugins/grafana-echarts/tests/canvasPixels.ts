import { type Locator } from '@playwright/test';

/**
 * The number of pixels with a hue in all canvas layers of the panel. The axes, the grid, the labels and the
 * messages are gray, so only the drawn data has a hue.
 */
export function huePixels(panel: Locator): Promise<number> {
  return panel.locator('canvas').evaluateAll((layers: HTMLCanvasElement[]) =>
    layers.reduce((count, layer) => {
      const { data } = layer.getContext('2d')!.getImageData(0, 0, layer.width, layer.height);
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        if (data[i + 3] > 0 && Math.max(r, g, b) - Math.min(r, g, b) > 40) {
          count++;
        }
      }
      return count;
    }, 0)
  );
}

/**
 * The center of the topmost exemplar marker in the canvas layers of the panel, in page coordinates, or `undefined`
 * when the panel draws none. A marker has the default exemplar color of core: magenta at 70% over a cell.
 */
export function topmostExemplarMarker(panel: Locator): Promise<{ x: number; y: number } | undefined> {
  return panel.locator('canvas').evaluateAll((layers: HTMLCanvasElement[]) => {
    let top: { x: number; y: number } | undefined;
    for (const layer of layers) {
      const { data, width, height } = layer.getContext('2d')!.getImageData(0, 0, layer.width, layer.height);
      const box = layer.getBoundingClientRect();
      const [sx, sy] = [box.width / width, box.height / height];
      const isMarker = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        return data[i + 3] > 100 && r > 170 && g < 120 && b > 170 && r - g > 90;
      };
      for (let y = 0; y < height && !top; y++) {
        for (let x = 0; x < width; x++) {
          if (isMarker(x, y)) {
            // The marker is a square: its center is half of its size right of and under its first pixel.
            let size = 0;
            while (x + size < width && isMarker(x + size, y)) {
              size++;
            }
            top = { x: box.left + (x + size / 2) * sx, y: box.top + (y + size / 2) * sy };
            break;
          }
        }
      }
    }
    return top;
  });
}

/**
 * The color scale at the right of a heatmap, in page coordinates: the last column with a hue in more than 50 pixels.
 * Text has some pixels with a hue too.
 */
export function colorScaleBar(panel: Locator): Promise<{ x: number; top: number; bottom: number }> {
  return panel.locator('canvas').evaluateAll((layers: HTMLCanvasElement[]) => {
    let bar = { x: 0, top: 0, bottom: 0 };
    for (const layer of layers) {
      const { data, width, height } = layer.getContext('2d')!.getImageData(0, 0, layer.width, layer.height);
      const box = layer.getBoundingClientRect();
      const scale = box.width / width;
      const hasHue = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        return data[i + 3] > 0 && Math.max(r, g, b) - Math.min(r, g, b) > 40;
      };
      for (let x = width - 1; x >= 0 && box.left + x * scale > bar.x; x--) {
        const rows = Array.from({ length: height }, (_, y) => y).filter((y) => hasHue(x, y));
        if (rows.length > 50) {
          bar = { x: box.left + x * scale, top: box.top + rows[0] * scale, bottom: box.top + rows.at(-1)! * scale };
        }
      }
    }
    return bar;
  });
}

export function inkInRow(canvas: Locator, row: number, rowHeight: number): Promise<number> {
  return canvas.evaluate(
    (layer: HTMLCanvasElement, { row, rowHeight }) => {
      const box = layer.getBoundingClientRect();
      const y = (row + 0.5) * rowHeight + (row < 0 ? box.height : 0);
      const { data } = layer
        .getContext('2d')!
        .getImageData(0, Math.floor((y * layer.width) / box.width), layer.width, 1);
      return data.filter((value, i) => i % 4 === 3 && value > 0).length;
    },
    { row, rowHeight }
  );
}
