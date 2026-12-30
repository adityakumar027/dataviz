import { expect, test } from '@grafana/plugin-e2e';
import { type Locator, type Page } from '@playwright/test';

const DASHBOARD = 'cartesian/cartesian-scatter-tooltip.json';

type Hue = 'green' | 'yellow';

function topPoint(canvas: Locator, hue: Hue): Promise<{ x: number; y: number } | null> {
  return canvas.evaluate((el: HTMLCanvasElement, wanted: Hue) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
    const isHue = (x: number, y: number) => {
      const i = (y * el.width + x) * 4;
      const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
      return a > 128 && (wanted === 'green' ? g - Math.max(r, b) > 40 : r > 180 && g > 150 && b < 100);
    };
    for (let y = 0; y < el.height; y++) {
      for (let x = 0; x < el.width; x++) {
        if (isHue(x, y)) {
          let [sumX, sumY, count] = [0, 0, 0];
          for (let dy = 0; dy < 24 && y + dy < el.height; dy++) {
            for (let dx = -24; dx <= 24; dx++) {
              if (x + dx >= 0 && x + dx < el.width && isHue(x + dx, y + dy)) {
                [sumX, sumY, count] = [sumX + x + dx, sumY + y + dy, count + 1];
              }
            }
          }
          const box = el.getBoundingClientRect();
          const scale = box.width / el.width;
          return { x: box.x + (sumX / count) * scale, y: box.y + (sumY / count) * scale };
        }
      }
    }
    return null;
  }, hue);
}

const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

type Fixtures = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'gotoPanelEditPage' | 'readProvisionedDashboard' | 'selectors' | 'page'
>;

const text = async (tooltip: Locator) => (await tooltip.first().innerText()).replace(/\s+/g, ' ').trim();

test.describe('tooltip of a scatter point on a number x axis', () => {
  const open = async ({ gotoPanelEditPage, readProvisionedDashboard, selectors, page }: Fixtures, id: string) => {
    const dashboard = await readProvisionedDashboard({ fileName: DASHBOARD });
    const panelEditPage = await gotoPanelEditPage({ dashboard, id });
    const canvas = panelEditPage.panel.locator.locator('canvas').first();
    const tooltip = panelEditPage.getByGrafanaSelector(selectors.components.Panels.Visualization.Tooltip.Wrapper);
    await canvas.waitFor();
    const hover = async (hue: Hue, expected: string) => {
      let point = { x: 0, y: 0 };
      await expect(async () => {
        await page.mouse.move(0, 0);
        await nextFrame(page);
        const found = await topPoint(canvas, hue);
        expect(found).not.toBeNull();
        point = found!;
        await page.mouse.move(point.x, point.y, { steps: 3 });
        await nextFrame(page);
        expect(await text(tooltip)).toBe(expected);
      }).toPass();
      return point;
    };
    return { tooltip, hover };
  };

  test('shows X, Y and the other fields of the row, and a click opens the one-click link of the Y field', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    selectors,
    page,
  }) => {
    const fixtures = { gotoPanelEditPage, readProvisionedDashboard, selectors, page };
    const { tooltip, hover } = await open(fixtures, '2');
    const point = await hover(
      'green',
      'size duration 10.0 ms size 30 host web-3 cost $2.10 Click to open Search dashboards for size 30'
    );

    const popup = page.waitForEvent('popup');
    await page.mouse.click(point.x, point.y);
    const opened = await popup;
    await opened.waitForURL(/\/dashboards\?query=size-30/);
    await opened.close();
    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
  });

  test('pins a point with the data links of its Y field only', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    selectors,
    page,
  }) => {
    const fixtures = { gotoPanelEditPage, readProvisionedDashboard, selectors, page };
    const { tooltip, hover } = await open(fixtures, '2');
    const point = await hover('yellow', 'count duration 10.0 ms count 22 host web-3 cost $2.10');

    await page.mouse.click(point.x, point.y);
    await page.mouse.move(0, 0);
    await expect(tooltip.getByText('Search dashboards for count 22')).toBeVisible();
    await expect(tooltip.getByText('Search dashboards for web-3')).toBeHidden();
  });

  test('leaves out each field with Hide in tooltip', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    selectors,
    page,
  }) => {
    const fixtures = { gotoPanelEditPage, readProvisionedDashboard, selectors, page };
    const { hover } = await open(fixtures, '4');
    await hover('green', 'size size 30 cost $2.10');
    await hover('yellow', 'count cost $2.10');
  });

  test('draws a saved All mode as Single', async ({ gotoPanelEditPage, readProvisionedDashboard, selectors, page }) => {
    const fixtures = { gotoPanelEditPage, readProvisionedDashboard, selectors, page };
    const { hover } = await open(fixtures, '6');
    await hover('green', 'size duration 10.0 ms size 30 host web-3 cost $2.10');
  });
});
