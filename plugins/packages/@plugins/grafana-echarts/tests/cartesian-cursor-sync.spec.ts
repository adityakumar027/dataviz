import { type DashboardPage, expect, test } from '@grafana/plugin-e2e';
import { type Locator, type Page } from '@playwright/test';

// The shared crosshair between core panels and ECharts panels in a real Grafana (`cursor-sync.json`, Graph tooltip
// Shared tooltip). The receive rules of `lib/grafana/cursorSync` follow what core publishes: the `uplot` tag, the
// `u-over` element of uPlot, and the throttles of `EventBusPlugin`. The Jest suites fake these, so this spec fails
// when a Grafana release changes them and a crosshair stays after the pointer leaves.

const CORE = 'core: Time series (All)';
const CORE_HEATMAP = 'core: Heatmap (Single)';
const ECHARTS = 'echarts: line (Single)';
const HISTOGRAM = 'core: Histogram (no time axis)';
const CORE_NO_TOOLTIP = 'core: Time series (tooltip off)';
const CORE_STATUS_HISTORY = 'core: Status history (Single)';
const BUBBLE = 'echarts: Stream (bubble)';
const TIME_PANELS = [
  'echarts: State timeline (Single)',
  'echarts: Status history (Single)',
  'echarts: Stream (river)',
  BUBBLE,
];
const HEATMAP_COLUMNS = 18;
const ALL_PANELS_VIEWPORT = { width: 1280, height: 2600 };
// Longer than the throttle of core (100 ms), which publishes the last hover of a panel after its clear.
const AFTER_THROTTLE_MS = 300;

/** The vertical cursor of a core panel. uPlot adds the class `u-off` when the cursor is not on the plot. */
const coreCursor = (panel: Locator) => panel.locator('.u-cursor-x');
const syncLine = (panel: Locator) => panel.locator('[data-testid="cursor-sync-line"]');
const syncLineY = (panel: Locator) => panel.locator('[data-testid="cursor-sync-line-y"]');

type Box = { x: number; y: number; width: number; height: number };

const syncedPlotOf = async (panel: Locator): Promise<Box> => {
  const vertical = (await syncLine(panel).boundingBox())!;
  const horizontal = (await syncLineY(panel).boundingBox())!;
  return { x: horizontal.x, y: vertical.y, width: horizontal.width, height: vertical.height };
};

const lineHeightOffBy = async (panel: Locator, relY: number) => {
  const line = await syncLineY(panel).boundingBox();
  if (!line) {
    return Infinity;
  }
  const plot = await syncedPlotOf(panel);
  return Math.abs(line.y - (plot.y + relY * plot.height));
};

const moveStraightDown = async (page: Page, plot: Box, heights: number[], check: (relY: number) => Promise<void>) => {
  const x = plot.x + plot.width * 0.6;
  await page.mouse.move(x - 40, plot.y + plot.height * heights[0]);
  for (const relY of heights) {
    await page.mouse.move(x, plot.y + plot.height * relY, { steps: 10 });
    await check(relY);
  }
};

// The pointer goes to the middle of the plot and moves on for some frames, as a user moves it. After a hover of a
// core panel, the first time from the bus hides the cursor of the core panels until a later move: see "Notes / gaps"
// in `src/modules/cartesian/parity/timeseries.md`. Returns the x of the pointer.
const hover = async (page: Page, target: Locator) => {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps: 5 });
  for (const dx of [2, 4, 6]) {
    await page.waitForTimeout(50);
    await page.mouse.move(x + dx, y);
  }
  return x + 6;
};

// A fast move to a place with no plot, as a user who leaves the panel.
const leave = (page: Page) => page.mouse.move(0, 0);

// A fast move across the plot and out of it, to another plot or to a place with no plot. Core throttles its hover and
// its clear apart (100 ms), so it publishes the last hover of the move after the clear.
const sweepOut = async (page: Page, plot: Locator, to?: Locator) => {
  const box = (await plot.boundingBox())!;
  const target = await to?.boundingBox();
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2, { steps: 10 });
  await (target ? page.mouse.move(target.x + target.width / 2, target.y + target.height / 2) : leave(page));
};

const panelsOf = async (dashboardPage: DashboardPage) => {
  const core = dashboardPage.getPanelByTitle(CORE).locator;
  const coreHeatmap = dashboardPage.getPanelByTitle(CORE_HEATMAP).locator;
  const echarts = dashboardPage.getPanelByTitle(ECHARTS).locator;
  await expect(core.locator('.u-over')).toBeVisible();
  await expect(coreHeatmap.locator('.u-over')).toBeVisible();
  await expect(echarts.locator('canvas').first()).toBeVisible();
  return { core, coreHeatmap, echarts };
};

const timePanelsOf = async (dashboardPage: DashboardPage) => {
  const panels = TIME_PANELS.map((title) => dashboardPage.getPanelByTitle(title).locator);
  for (const panel of panels) {
    await expect(panel.locator('canvas').first()).toBeVisible();
  }
  return panels;
};

test('a hover of a core panel draws the crosshair of the ECharts panel, and a leave removes it', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboard = await readProvisionedDashboard({ fileName: 'cursor-sync.json' });
  const { core, echarts } = await panelsOf(await gotoDashboardPage(dashboard));

  await hover(page, core.locator('.u-over'));
  await expect(syncLine(echarts)).toBeVisible();

  await sweepOut(page, core.locator('.u-over'));
  await expect(syncLine(echarts)).toBeHidden();
  await expect(syncLineY(echarts)).toBeHidden();
  // The line stays hidden after the last hover that core publishes after its clear.
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expect(syncLine(echarts)).toBeHidden();
  await expect(syncLineY(echarts)).toBeHidden();
});

test('the horizontal line of the ECharts panels is at the height of the pointer on a core panel, also for a move straight down', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core, echarts } = await panelsOf(dashboardPage);
  const heatmap = dashboardPage.getPanelByTitle('echarts: Heatmap (Single)').locator;

  await moveStraightDown(page, (await core.locator('.u-over').boundingBox())!, [0.3, 0.7], async (relY) => {
    for (const panel of [echarts, heatmap]) {
      await expect(syncLineY(panel)).toBeVisible();
      await expect.poll(() => lineHeightOffBy(panel, relY)).toBeLessThanOrEqual(1.5);
    }
  });
});

test('the horizontal line of an ECharts panel is at the height of the pointer on another ECharts panel', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core, echarts } = await panelsOf(dashboardPage);
  const heatmap = dashboardPage.getPanelByTitle('echarts: Heatmap (Single)').locator;
  await hover(page, core.locator('.u-over'));
  await expect(syncLineY(echarts)).toBeVisible();
  const plot = await syncedPlotOf(echarts);
  await leave(page);

  await moveStraightDown(page, plot, [0.3, 0.7], async (relY) => {
    await expect(syncLineY(heatmap)).toBeVisible();
    await expect.poll(() => lineHeightOffBy(heatmap, relY)).toBeLessThanOrEqual(1.5);
  });
});

const click = async (page: Page) => {
  await page.mouse.down();
  await page.mouse.up();
};

test('a click on a core panel with the tooltip off does not stop the horizontal line', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { echarts } = await panelsOf(dashboardPage);
  const plot = dashboardPage.getPanelByTitle(CORE_NO_TOOLTIP).locator.locator('.u-over');
  await expect(plot).toBeVisible();

  await moveStraightDown(page, (await plot.boundingBox())!, [0.3, 0.75], async (relY) => {
    await expect(syncLineY(echarts)).toBeVisible();
    await expect.poll(() => lineHeightOffBy(echarts, relY)).toBeLessThanOrEqual(1.5);
    await click(page);
  });
});

// `TooltipPlugin2` locks the cursor of core while its tooltip is pinned. `lib/grafana/cursorSync` finds that tooltip in
// the portal container, so this test fails when a Grafana release changes it.
test('a click that pins the tooltip of a core panel holds the horizontal line until the tooltip closes', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core, echarts } = await panelsOf(dashboardPage);
  const plot = (await core.locator('.u-over').boundingBox())!;
  await hover(page, core.locator('.u-over'));
  const point = (await core.locator('.u-cursor-pt').first().boundingBox())!;
  const x = point.x + point.width / 2;
  const y = point.y + point.height / 2;
  const pinnedRelY = (y - plot.y) / plot.height;
  await page.mouse.move(x, y);
  await expect.poll(() => lineHeightOffBy(echarts, pinnedRelY)).toBeLessThanOrEqual(1.5);

  await click(page);
  const close = page.locator('#grafana-portal-container').getByRole('button', { name: 'Close' });
  await expect(close).toBeVisible();
  await page.mouse.move(x, plot.y + plot.height * 0.9, { steps: 10 });
  expect(await lineHeightOffBy(echarts, pinnedRelY)).toBeLessThanOrEqual(1.5);

  await page.keyboard.press('Escape');
  await expect(close).toBeHidden();
  await page.mouse.move(x, plot.y + plot.height * 0.2, { steps: 10 });
  await expect(syncLineY(echarts)).toBeVisible();
  await expect.poll(() => lineHeightOffBy(echarts, 0.2)).toBeLessThanOrEqual(1.5);
});

// The Histogram has a uPlot plot, but publishes no hover and no clear.
test('a move from a core panel to a Histogram removes the crosshair of the ECharts panel', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1500 });
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core, echarts } = await panelsOf(dashboardPage);
  const histogram = dashboardPage.getPanelByTitle(HISTOGRAM).locator.locator('.u-over');
  await expect(histogram).toBeVisible();

  await hover(page, core.locator('.u-over'));
  await expect(syncLine(echarts)).toBeVisible();

  await sweepOut(page, core.locator('.u-over'), histogram);
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expect(syncLine(echarts)).toBeHidden();
});

const statusHistoryLanes = async (plot: Locator) => {
  const box = (await plot.boundingBox())!;
  return { first: box.y + box.height / 6, gap: box.y + box.height / 3, second: box.y + box.height / 2 };
};

const pinCoreTooltip = async (page: Page, plot: Locator) => {
  await hover(page, plot);
  await click(page);
  const close = page.locator('#grafana-portal-container').getByRole('button', { name: 'Close' });
  await expect(close).toBeVisible();
  return close;
};

const expectCrosshair = async (panel: Locator, options?: { visible: boolean }) => {
  for (const line of [syncLine(panel), syncLineY(panel)]) {
    await expect(line).toBeVisible(options);
  }
};

test('the crosshair of the ECharts panel stays while the pointer is in a gap of a core panel, and a leave removes it', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { echarts } = await panelsOf(dashboardPage);
  const plot = dashboardPage.getPanelByTitle(CORE_STATUS_HISTORY).locator.locator('.u-over');
  await expect(plot).toBeVisible();

  const x = await hover(page, plot);
  await expectCrosshair(echarts);
  await page.mouse.move(x, (await statusHistoryLanes(plot)).gap);
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expectCrosshair(echarts);

  await leave(page);
  await expectCrosshair(echarts, { visible: false });
});

test('the crosshair of the ECharts panel stays when a quick move over the gaps of a core panel stops on a cell', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { echarts } = await panelsOf(dashboardPage);
  const plot = dashboardPage.getPanelByTitle(CORE_STATUS_HISTORY).locator.locator('.u-over');
  await expect(plot).toBeVisible();

  const x = await hover(page, plot);
  await expectCrosshair(echarts);
  const { first, gap, second } = await statusHistoryLanes(plot);
  for (const y of [first, gap, second, gap, first]) {
    await page.mouse.move(x, y);
  }
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expectCrosshair(echarts);
});

test('the crosshair of the ECharts panel stays after Escape closes a pinned tooltip of a core panel, and a leave removes it', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1500 });
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { coreHeatmap, echarts } = await panelsOf(dashboardPage);

  const close = await pinCoreTooltip(page, coreHeatmap.locator('.u-over'));
  await expectCrosshair(echarts);
  await page.keyboard.press('Escape');
  await expect(close).toBeHidden();
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expectCrosshair(echarts);

  await leave(page);
  await expectCrosshair(echarts, { visible: false });
});

test('a leave right after Escape closes a pinned tooltip of a core panel removes the crosshair of the ECharts panel', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1500 });
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { coreHeatmap, echarts } = await panelsOf(dashboardPage);

  await pinCoreTooltip(page, coreHeatmap.locator('.u-over'));
  await expectCrosshair(echarts);
  await page.keyboard.press('Escape');
  await leave(page);
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expectCrosshair(echarts, { visible: false });
});

// Core publishes the second hover from its throttle (100 ms), so here it comes after the clear of Escape and before the
// leave. Core keeps its cursor locked for 100 ms after Escape, so the leave has no clear.
test('a leave right after Escape removes the crosshair of the ECharts panel when core publishes a hover between the two', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1500 });
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { coreHeatmap, echarts } = await panelsOf(dashboardPage);
  const box = (await coreHeatmap.locator('.u-over').boundingBox())!;
  const cell = { width: box.width / HEATMAP_COLUMNS, y: box.y + box.height / 2 };
  const lineX = () => syncLine(echarts).evaluate((line) => line.getBoundingClientRect().x);

  await page.mouse.move(box.x + 6.5 * cell.width, cell.y);
  const first = await lineX();
  await page.mouse.move(box.x + 8.5 * cell.width, cell.y);
  await click(page);
  await page.locator('#grafana-portal-container').getByRole('button', { name: 'Close' }).waitFor();
  await page.keyboard.press('Escape');
  await expect.poll(lineX, { intervals: [5] }).toBeGreaterThan(first);
  await leave(page);
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expectCrosshair(echarts, { visible: false });
});

test('a pinned tooltip of a core panel keeps the crosshair of the ECharts panel after a quick move over a gap and a leave', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core, echarts } = await panelsOf(dashboardPage);
  const plot = dashboardPage.getPanelByTitle(CORE_STATUS_HISTORY).locator.locator('.u-over');
  await expect(plot).toBeVisible();

  const x = await hover(page, plot);
  const { first, gap, second } = await statusHistoryLanes(plot);
  for (const y of [first, gap, second]) {
    await page.mouse.move(x, y);
  }
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await click(page);
  const close = page.locator('#grafana-portal-container').getByRole('button', { name: 'Close' });
  await expect(close).toBeVisible();
  await leave(page);
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expect(coreCursor(core)).not.toHaveClass(/u-off/);
  await expectCrosshair(echarts);

  await page.keyboard.press('Escape');
  await expectCrosshair(echarts, { visible: false });
});

test('a hover of the ECharts panel draws the cursor of the core panels, and a leave removes it', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboard = await readProvisionedDashboard({ fileName: 'cursor-sync.json' });
  const { core, coreHeatmap, echarts } = await panelsOf(await gotoDashboardPage(dashboard));
  // First a hover of the core panel. uPlot keeps that pointer event, so the core panel publishes again each time
  // that it gets from the bus, also the clear. That clear made the other core panels drop the clear of ECharts.
  await hover(page, core.locator('.u-over'));
  await leave(page);
  await expect(coreCursor(coreHeatmap)).toHaveClass(/u-off/);

  await hover(page, echarts.locator('canvas').first());
  await expect(coreCursor(core)).not.toHaveClass(/u-off/);
  await expect(coreCursor(coreHeatmap)).not.toHaveClass(/u-off/);

  await leave(page);
  await expect(coreCursor(core)).toHaveClass(/u-off/);
  await expect(coreCursor(coreHeatmap)).toHaveClass(/u-off/);
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  await expect(coreCursor(core)).toHaveClass(/u-off/);
  await expect(coreCursor(coreHeatmap)).toHaveClass(/u-off/);
});

test('the crosshair is at the x of the pointer in a panel with an aligned plot', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'axis-alignment.json' }));
  const long = dashboardPage.getPanelByTitle('Time series: long labels').locator;
  const short = dashboardPage.getPanelByTitle('Time series: short labels').locator;
  const canvasX = async (panel: Locator) => (await panel.locator('canvas').first().boundingBox())?.x ?? 0;
  // The panel with the short labels moves its chart, so the two plots start at the same x (`docs/plot-alignment.md`).
  await expect(long.locator('canvas').first()).toBeVisible();
  await expect.poll(async () => (await canvasX(short)) - (await canvasX(long))).toBeGreaterThan(10);

  const x = await hover(page, long.locator('canvas').first());
  await expect(syncLine(short)).toBeVisible();
  await expect.poll(async () => Math.abs(((await syncLine(short).boundingBox())?.x ?? 0) - x)).toBeLessThanOrEqual(1);
});

test('a hover of a core panel draws the crosshair of State timeline, Status history and Stream, and a leave removes it', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core } = await panelsOf(dashboardPage);
  const panels = await timePanelsOf(dashboardPage);

  await hover(page, core.locator('.u-over'));
  for (const panel of panels) {
    await expect(syncLine(panel)).toBeVisible();
    await expect(syncLineY(panel)).toHaveCount(0);
  }

  await sweepOut(page, core.locator('.u-over'));
  await page.waitForTimeout(AFTER_THROTTLE_MS);
  for (const panel of panels) {
    await expect(syncLine(panel)).toBeHidden();
  }
});

test('a hover of State timeline, Status history and Stream draws the cursor of a core panel, and a leave removes it', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core, echarts } = await panelsOf(dashboardPage);

  for (const panel of await timePanelsOf(dashboardPage)) {
    const canvas = panel.locator('canvas').first();
    await hover(page, canvas);
    await expect(coreCursor(core)).not.toHaveClass(/u-off/);
    await expect(syncLine(echarts)).toBeVisible();

    await sweepOut(page, canvas);
    await page.waitForTimeout(AFTER_THROTTLE_MS);
    await expect(coreCursor(core)).toHaveClass(/u-off/);
    await expect(syncLine(echarts)).toBeHidden();
  }
});

test('the shared tooltip lists the lanes of State timeline and Status history at the time of a core panel', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  await page.setViewportSize(ALL_PANELS_VIEWPORT);
  const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
  const { core } = await panelsOf(dashboardPage);
  await timePanelsOf(dashboardPage);

  await hover(page, core.locator('.u-over'));
  const lanes = page.locator('[data-echarts-tooltip]').filter({ hasText: 'api' });
  await expect(lanes).toHaveCount(2);
  await expect(lanes.filter({ hasText: /api\s*OK\s*db\s*OK$/ })).toBeVisible();
  await expect(lanes.filter({ hasText: /03:00:00\s*api\s*70\s*db\s*30$/ })).toBeVisible();
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('a tapped panel shows the crosshair of the panel tapped after it', async ({
    gotoDashboardPage,
    readProvisionedDashboard,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 1500 });
    const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
    const line = dashboardPage.getPanelByTitle(ECHARTS).locator;
    const bars = dashboardPage.getPanelByTitle('echarts: bars (All)').locator;
    const text = page.getByText('Hover a panel', { exact: false }).first();
    const lineCanvas = line.locator('canvas').first();
    const barsCanvas = bars.locator('canvas').first();
    await expect(lineCanvas).toBeVisible();
    await expect(barsCanvas).toBeVisible();

    const tap = async (target: Locator) => {
      const box = (await target.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    };

    const pinnedTooltip = page
      .locator('[data-echarts-tooltip]')
      .filter({ has: page.getByRole('button', { name: 'Close' }) });

    await tap(lineCanvas);
    await expect(pinnedTooltip).toBeVisible();
    await tap(text);
    await expect(pinnedTooltip).toBeHidden();
    await tap(barsCanvas);
    await expect(syncLine(line)).toBeVisible();
  });

  test('a tap on a Stream panel leaves no crosshair on the other panels', async ({
    gotoDashboardPage,
    readProvisionedDashboard,
    page,
  }) => {
    await page.setViewportSize(ALL_PANELS_VIEWPORT);
    const dashboardPage = await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'cursor-sync.json' }));
    const { echarts } = await panelsOf(dashboardPage);
    await timePanelsOf(dashboardPage);

    const plot = (await dashboardPage.getPanelByTitle(BUBBLE).locator.locator('canvas').first().boundingBox())!;
    await page.touchscreen.tap(plot.x + plot.width / 2, plot.y + plot.height * 0.3);
    await page.waitForTimeout(AFTER_THROTTLE_MS);
    await expect(syncLine(echarts)).toBeHidden();
  });
});
