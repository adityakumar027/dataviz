import { type DashboardPage, expect, test } from '@grafana/plugin-e2e';
import { type Locator, type Page } from '@playwright/test';

const DASHBOARD = { fileName: 'series-hover.json' };
const ALL_PANELS_VIEWPORT = { width: 1280, height: 1300 };
const AFTER_LATE_CLEARS_MS = 300;

const canvasOf = (panel: Locator) => panel.locator('canvas').first();
type PictureCanvas = HTMLCanvasElement & { idle?: Uint8ClampedArray };

const rememberPixels = (panel: Locator) =>
  canvasOf(panel).evaluate((canvas: PictureCanvas) => {
    canvas.idle = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  });
const changedPixels = (panel: Locator) =>
  canvasOf(panel).evaluate((canvas: PictureCanvas) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const { idle } = canvas;
    if (idle?.length !== data.length) {
      throw new Error('The canvas has a new size, so there is no picture to compare with');
    }
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ([0, 1, 2, 3].some((channel) => Math.abs(data[i + channel] - idle[i + channel]) > 48)) {
        count++;
      }
    }
    return count;
  });
const LINE_END_NOISE_PX = 20;
const VISIBLE_EMPHASIS_PX = 100;
const coreCursor = (panel: Locator) => panel.locator('.u-cursor-x');
const legendRow = (panel: Locator, name: string) =>
  panel.getByTestId(`data-testid VizLegend series ${name}`).getByText(name, { exact: true });

const topmostMarkOfApi = (panel: Locator) =>
  canvasOf(panel).evaluate((canvas: HTMLCanvasElement) => {
    const [red, green, blue] = [242, 204, 12];
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const box = canvas.getBoundingClientRect();
    for (let x = Math.round(canvas.width * 0.5); x < canvas.width * 0.6; x++) {
      for (let y = 0; y < canvas.height; y++) {
        const i = (y * canvas.width + x) * 4;
        const off = Math.abs(data[i] - red) + Math.abs(data[i + 1] - green) + Math.abs(data[i + 2] - blue);
        if (data[i + 3] > 200 && off < 60) {
          return { x: box.left + (x / canvas.width) * box.width, y: box.top + (y / canvas.height) * box.height };
        }
      }
    }
    return null;
  });

const panelsOf = async (dashboardPage: DashboardPage) => {
  const panel = (title: string) => dashboardPage.getPanelByTitle(title).locator;
  const requests = panel('Requests');
  const errors = panel('Errors');
  const latency = panel('Latency (360 points for each line)');
  const services = panel('Services');
  const core = panel('core: Requests');
  for (const echarts of [requests, errors, latency, services]) {
    await expect(canvasOf(echarts)).toBeVisible();
  }
  await expect(core.locator('.u-over')).toBeVisible();
  await expect.poll(() => topmostMarkOfApi(requests)).not.toBeNull();
  return { requests, errors, latency, services, core };
};

const turnSharingOff = async (page: Page, aligned: Locator) => {
  const widthOf = () => canvasOf(aligned).evaluate((canvas: HTMLCanvasElement) => canvas.width);
  const before = await widthOf();
  await page.keyboard.press('ControlOrMeta+o');
  await page.keyboard.press('ControlOrMeta+o');
  await expect.poll(widthOf).toBeGreaterThan(before);
};

const hoverApi = async (page: Page, panel: Locator) => {
  const mark = (await topmostMarkOfApi(panel))!;
  await page.mouse.move(mark.x, mark.y, { steps: 5 });
  return mark;
};

test('a hover on a line emphasises the series and the node of that name in the other panels, until the pointer leaves the line', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const { requests, errors, latency, services, core } = await panelsOf(
    await gotoDashboardPage(await readProvisionedDashboard(DASHBOARD))
  );
  const others = [errors, latency, services];
  await Promise.all(others.map(rememberPixels));

  const mark = await hoverApi(page, requests);
  for (const panel of others) {
    await expect.poll(() => changedPixels(panel)).toBeGreaterThan(VISIBLE_EMPHASIS_PX);
  }
  await expect(coreCursor(core)).not.toHaveClass(/u-off/);

  await page.mouse.move(mark.x, mark.y + 25);
  for (const panel of others) {
    await expect.poll(() => changedPixels(panel)).toBeLessThan(LINE_END_NOISE_PX);
  }
  await page.waitForTimeout(AFTER_LATE_CLEARS_MS);
  await expect(coreCursor(core)).not.toHaveClass(/u-off/);

  await page.mouse.move(0, 0);
  await expect(coreCursor(core)).toHaveClass(/u-off/);
});

test('a hover emphasises nothing in the other panels with the Default setting', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const { requests, errors, latency, services, core } = await panelsOf(
    await gotoDashboardPage(await readProvisionedDashboard(DASHBOARD))
  );
  const others = [errors, latency, services];
  await turnSharingOff(page, latency);
  await Promise.all(others.map(rememberPixels));

  await hoverApi(page, requests);
  await page.waitForTimeout(AFTER_LATE_CLEARS_MS);
  await expect(coreCursor(core)).toHaveClass(/u-off/);
  for (const panel of others) {
    expect(await changedPixels(panel)).toBeLessThan(LINE_END_NOISE_PX);
  }

  await legendRow(core, 'api').hover();
  await page.waitForTimeout(AFTER_LATE_CLEARS_MS);
  for (const panel of others) {
    expect(await changedPixels(panel)).toBeLessThan(LINE_END_NOISE_PX);
  }
});

test('a hover on a legend row emphasises the series of its own panel with the Default setting', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const { errors, latency, services } = await panelsOf(
    await gotoDashboardPage(await readProvisionedDashboard(DASHBOARD))
  );
  await turnSharingOff(page, latency);

  for (const panel of [errors, latency, services]) {
    await rememberPixels(panel);
    await legendRow(panel, 'api').hover();
    await expect.poll(() => changedPixels(panel)).toBeGreaterThan(VISIBLE_EMPHASIS_PX);
    await page.mouse.move(0, 0);
    await expect.poll(() => changedPixels(panel)).toBeLessThan(LINE_END_NOISE_PX);
  }
});
