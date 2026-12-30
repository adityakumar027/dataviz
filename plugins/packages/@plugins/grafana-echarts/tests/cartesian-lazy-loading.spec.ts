import { expect, test } from '@grafana/plugin-e2e';
import { type Page } from '@playwright/test';
import { huePixels } from './canvasPixels';

function requestedFamilies(page: Page) {
  const families = new Set<string>();
  page.on('request', (request) => {
    const match = new URL(request.url()).pathname.match(/\/grafana-echarts-app\/family-([^/]+)\.js$/);
    if (match) {
      families.add(match[1]);
    }
  });
  return families;
}

test('a heatmap dashboard loads only the heatmap family', async ({
  page,
  gotoDashboardPage,
  readProvisionedDashboard,
}) => {
  const families = requestedFamilies(page);
  const dashboard = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'heatmap-matrix.json' }));
  const panel = dashboard.getPanelByTitle('Matrix heatmap (right color scale)');
  await expect.poll(() => huePixels(panel.locator)).toBeGreaterThan(5000);
  expect([...families]).toEqual(['heatmap']);
});

test('grid panels draw when Stream registers first', async ({ page, gotoDashboardPage, readProvisionedDashboard }) => {
  await page.setViewportSize({ width: 1280, height: 2600 });
  const families = requestedFamilies(page);
  // Let the grid entries fetch shared chunks, but defer registration until Stream draws.
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/grafana-echarts-app\/family-(cartesian|heatmap|timeline)\.js(\?|$)/, async (route) => {
    await ready;
    await route.continue();
  });
  const dashboard = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  try {
    const stream = dashboard.getPanelByTitle('echarts: Stream (river)');
    await expect.poll(() => huePixels(stream.locator)).toBeGreaterThan(0);
  } finally {
    release();
  }

  for (const title of [
    'line (Single)',
    'bars (All)',
    'Heatmap (Single)',
    'Heatmap (All)',
    'State timeline (Single)',
    'Status history (Single)',
    'Stream (bubble)',
  ]) {
    const panel = dashboard.getPanelByTitle(`echarts: ${title}`);
    await expect(panel.locator.locator('canvas').first()).toBeVisible();
  }
  expect([...families].sort()).toEqual(['cartesian', 'heatmap', 'stream', 'timeline']);
});
