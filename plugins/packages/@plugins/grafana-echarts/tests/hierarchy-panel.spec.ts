import { type DashboardPage, expect, test as base } from '@grafana/plugin-e2e';
import { inkInRow } from './canvasPixels';
import { tooltipDataLink } from './relationsFixtures';

const TESTDATA_PANEL = '31';
const DIFF_PANEL = '33';
const ROOT_AT_BOTTOM_PANEL = '34';
const DEEP_PANEL = '36';
const DEEP_LEVELS = 2500;
const ROW_HEIGHT = 22;

const AGENT = 'test/pkg/agent.(*Target).start.func1';
const SERVE = 'net/http.(*conn).serve';
const SERVE_HTTP = 'net/http.serverHandler.ServeHTTP';
const GC_WORKER = 'runtime.gcBgMarkWorker';

async function openFlameGraph(dashboardPage: DashboardPage, panelId: string, rootRow = 0) {
  const { page, selectors } = dashboardPage.ctx;
  const panel = dashboardPage.getPanelById(panelId);
  const canvas = panel.locator.locator('canvas');
  const tooltip = dashboardPage.getByGrafanaSelector(selectors.components.Panels.Visualization.Tooltip.Wrapper);
  const rowInk = (row: number) => inkInRow(canvas, row, ROW_HEIGHT);
  const frameAt = async (row: number, part: number): Promise<[number, number]> => {
    const box = (await canvas.boundingBox())!;
    return [box.x + box.width * part, box.y + (row + 0.5) * ROW_HEIGHT + (row < 0 ? box.height : 0)];
  };

  await panel.scrollIntoView();
  await expect.poll(() => rowInk(rootRow)).toBeGreaterThan(0);

  return {
    panel,
    canvas,
    tooltip,
    rowInk,
    resetZoom: panel.locator.getByRole('button', { name: 'Reset zoom' }),
    click: async (row: number, part: number) => page.mouse.click(...(await frameAt(row, part))),
    expectFrame: (row: number, part: number, ...texts: string[]) =>
      expect(async () => {
        await page.mouse.move(0, 0);
        await page.mouse.move(...(await frameAt(row, part)));
        for (const text of texts) {
          await expect(tooltip.getByText(text, { exact: true })).toBeVisible({ timeout: 1000 });
        }
      }).toPass({ timeout: 10_000 }),
  };
}

const test = base.extend<{ hierarchyDashboard: DashboardPage }>({
  hierarchyDashboard: async ({ gotoDashboardPage, readProvisionedDashboard }, use) => {
    await use(await gotoDashboardPage(await readProvisionedDashboard({ fileName: 'hierarchy.json' })));
  },
});

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test.describe('flame graph', () => {
  test('draws a frame in the first row and in the last row of the profile', async ({ hierarchyDashboard }) => {
    const { panel, rowInk } = await openFlameGraph(hierarchyDashboard, DIFF_PANEL);

    expect(await rowInk(2)).toBeGreaterThan(0);
    expect(await rowInk(3)).toBe(0);
    await expect(panel.getErrorIcon()).toBeHidden();
  });

  test('a click on a frame zooms into it, and Reset zoom shows the full graph with the mouse and with the keyboard', async ({
    hierarchyDashboard,
    page,
  }) => {
    const { click, expectFrame, resetZoom } = await openFlameGraph(hierarchyDashboard, TESTDATA_PANEL);
    await expectFrame(1, 0.05, AGENT);
    await expect(resetZoom).toBeHidden();

    await click(1, 0.42);
    await expect(resetZoom).toBeVisible();
    await expectFrame(1, 0.05, SERVE);
    await resetZoom.click();
    await expect(resetZoom).toBeHidden();
    await expectFrame(1, 0.05, AGENT);

    await click(1, 0.8);
    await expect(resetZoom).toBeVisible();
    await expectFrame(1, 0.05, GC_WORKER);
    await resetZoom.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(resetZoom).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(resetZoom).toBeHidden();
    await expectFrame(1, 0.05, AGENT);
  });

  test('a click on the frame that fills the width pins the tooltip with the data link of that frame', async ({
    hierarchyDashboard,
    page,
  }) => {
    const { click, expectFrame, resetZoom, tooltip } = await openFlameGraph(hierarchyDashboard, TESTDATA_PANEL);
    const dataLink = tooltipDataLink(tooltip, `Open Grafana docs for ${SERVE}`);
    await click(1, 0.42);
    await expectFrame(2, 0.05, SERVE_HTTP);
    await expect(dataLink).toBeHidden();

    await click(1, 0.42);
    await page.mouse.move(0, 0);
    await expect(dataLink).toHaveAttribute('href', /\?function=net\/http\.%28%2Aconn%29\.serve$/);
    await expect(resetZoom).toBeVisible();
  });

  test('a profile deeper than the panel scrolls, its scrollbar does not cover the chart, and a scroll closes the tooltip', async ({
    hierarchyDashboard,
    page,
  }) => {
    const { canvas, expectFrame, panel, tooltip } = await openFlameGraph(hierarchyDashboard, TESTDATA_PANEL);
    const chartTop = async () => (await canvas.boundingBox())!.y - (await panel.locator.boundingBox())!.y;
    const start = await chartTop();

    await expectFrame(0, 0.99, 'total');
    await expectFrame(1, 0.42, SERVE);
    await page.mouse.wheel(0, 4 * ROW_HEIGHT);
    await expect.poll(chartTop).toBeCloseTo(start - 4 * ROW_HEIGHT);
    await expect(tooltip).toBeHidden();
  });

  test('a refresh of the dashboard with new data keeps the zoom', async ({ hierarchyDashboard, page, selectors }) => {
    const { click, expectFrame, resetZoom } = await openFlameGraph(hierarchyDashboard, DIFF_PANEL);
    await click(1, 0.8);
    await expectFrame(1, 0.05, 'main.handler', '500 ms (50%)');

    await page.route(`**${selectors.apis.DataSource.query}*`, (route) =>
      route.continue({ postData: route.request().postData()!.replace('main.handler,500', 'main.handler,900') })
    );
    await hierarchyDashboard.refreshDashboard();
    await expectFrame(1, 0.05, 'main.handler', '900 ms (90%)');
    await expect(resetZoom).toBeVisible();
  });

  test('the tooltip of a diff profile shows the baseline, the comparison and the change', async ({
    hierarchyDashboard,
  }) => {
    const { expectFrame, tooltip } = await openFlameGraph(hierarchyDashboard, DIFF_PANEL);

    await expectFrame(1, 0.15, SERVE);
    await expect(tooltip).toContainText(/Baseline\s*400\sms \(40%\)\s*Comparison\s*200\sms \(20%\)\s*Change\s*-50%/);
  });

  test('with the root at the bottom, a profile deeper than the panel opens at its root, and a click focuses a frame', async ({
    hierarchyDashboard,
  }) => {
    const { canvas, click, expectFrame, panel, resetZoom } = await openFlameGraph(
      hierarchyDashboard,
      ROOT_AT_BOTTOM_PANEL,
      -1
    );
    const [chartBox, panelBox] = [await canvas.boundingBox(), await panel.locator.boundingBox()];
    expect(chartBox!.height).toBeGreaterThan(panelBox!.height);
    await expectFrame(-1, 0.5, 'total');

    await click(-2, 0.1);
    await expect(resetZoom).toBeVisible();
    await expectFrame(-2, 0.95, AGENT);
    await click(-1, 0.5);
    await expect(resetZoom).toBeHidden();
  });

  test('the Direction option turns a scrolled chart over and shows its root', async ({ hierarchyDashboard, page }) => {
    const panelEditPage = await hierarchyDashboard.gotoPanelEditPage(TESTDATA_PANEL);
    const { canvas, expectFrame } = await openFlameGraph(hierarchyDashboard, TESTDATA_PANEL);
    const chartTop = async () => (await canvas.boundingBox())!.y;
    const start = await chartTop();
    await expectFrame(0, 0.5, 'total');
    await page.mouse.wheel(0, 400);
    await expect.poll(chartTop).toBeLessThan(start);

    await panelEditPage.getCustomOptions('Hierarchy').getRadioGroup('Direction').check('Root at bottom');
    await expectFrame(-1, 0.5, 'total');
  });

  test.describe('on a screen with a pixel ratio of 2', () => {
    test.use({ deviceScaleFactor: 2 });

    test(`a profile with ${DEEP_LEVELS} levels draws to its last row`, async ({ hierarchyDashboard, page }) => {
      const { expectFrame, panel, rowInk } = await openFlameGraph(hierarchyDashboard, DEEP_PANEL);
      await expectFrame(0, 0.5, 'f1');
      await page.mouse.wheel(0, DEEP_LEVELS * ROW_HEIGHT);
      await expectFrame(-1, 0.5, `f${DEEP_LEVELS}`);
      expect(await rowInk(-1)).toBeGreaterThan(0);
      await expect(panel.getErrorIcon()).toBeHidden();
    });
  });
});
