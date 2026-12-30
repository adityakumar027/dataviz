import { expect, test } from '@grafana/plugin-e2e';
import { colorScaleBar, huePixels, topmostExemplarMarker } from './canvasPixels';
import { tooltipDataLink } from './relationsFixtures';

// The Heatmap panel in a Grafana instance: only the claims that need the host. The built plugin loads, the frames
// of real data sources draw cells, a real pointer opens the Grafana tooltip, a drag changes the dashboard time
// range, the options pane redraws the chart, and a refresh keeps the range of the color scale. The Jest suites own
// the geometry of the cells, the axes and the color scale (`heatmap.canvas.test.tsx`), and the content of the
// tooltip (`lib/echarts/tooltip`).

const DENSE_CELLS = 'heatmap-core-parity-dense-cells.json';
// The first ECharts panel of the dashboard. Its frame is in the dashboard JSON and its time range is absolute.
const DENSE_CELLS_PANEL = '2';
// The data link that `DENSE_CELLS_PANEL` has in its field config.
const DATA_LINK = 'Sparse cells';
const DASHBOARD_RANGE_MS = 20 * 60 * 1000;

// The color scale has approximately 1 600 pixels with a hue. The panel with the fewest cells has
// approximately 10 000.
const MIN_CELL_PIXELS = 5000;

// One panel for each route of the data into the panel. The Jest suites test the options of each route.
const routes = [
  { name: 'dense cells', fileName: DENSE_CELLS, id: DENSE_CELLS_PANEL },
  { name: 'sparse cells', fileName: 'heatmap-core-parity-sparse-cells.json', id: '2' },
  { name: 'rows', fileName: 'heatmap-core-parity-legacy.json', id: '100' },
  // The transformer of the host calculates the cells, and each Grafana version supplies its own.
  { name: 'calculate from data', fileName: 'heatmap-core-parity-calculate.json', id: '100' },
  { name: 'matrix', fileName: 'heatmap-matrix.json', id: '1' },
];

/** The time range in the URL, in milliseconds. Grafana writes each bound as an ISO time or as epoch milliseconds. */
function urlRangeMs(url: string): number {
  const { searchParams } = new URL(url);
  const ms = (bound: string) => (/^\d+$/.test(bound) ? Number(bound) : Date.parse(bound));
  return ms(searchParams.get('to') ?? '') - ms(searchParams.get('from') ?? '');
}

for (const { name, fileName, id } of routes) {
  test(`${name}: the panel draws cells and shows no error`, async ({ gotoPanelEditPage, readProvisionedDashboard }) => {
    const dashboard = await readProvisionedDashboard({ fileName });
    // The edit page draws the panel at once. In the dashboard, a panel below the window does not draw.
    const { panel } = await gotoPanelEditPage({ dashboard, id });
    await expect.poll(() => huePixels(panel.locator)).toBeGreaterThan(MIN_CELL_PIXELS);
    await expect(panel.getErrorIcon()).toBeHidden();
  });
}

test.describe('dense cells', () => {
  test('a hover shows the time and the value of the cell, and a click pins the tooltip with the data link', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    selectors,
    page,
  }) => {
    const dashboard = await readProvisionedDashboard({ fileName: DENSE_CELLS });
    const panelEditPage = await gotoPanelEditPage({ dashboard, id: DENSE_CELLS_PANEL });
    const panel = panelEditPage.panel.locator;
    const tooltip = panelEditPage.getByGrafanaSelector(selectors.components.Panels.Visualization.Tooltip.Wrapper);
    await expect.poll(() => huePixels(panel)).toBeGreaterThan(MIN_CELL_PIXELS);

    // The plot has 4 columns and 5 rows of cells. This point is in the second column (00:05) and the middle
    // row (4 to 8), away from the cell borders. The count of that cell in the dashboard JSON is 10.
    const box = (await panel.locator('canvas').first().boundingBox())!;
    const cell = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.5 };
    await page.mouse.move(cell.x, cell.y, { steps: 3 });
    // The time and the count identify the cell: no other cell of the 00:05 column has the count 10. The header
    // is the end of the bucket (00:10), as in core. The test does not read the row labels, because the Jest
    // suites own them.
    const expectCell = async () => {
      await expect(tooltip).toContainText('00:10:00');
      await expect(tooltip.getByText('10', { exact: true })).toBeVisible();
    };
    await expectCell();
    // Grafana shows the data links only in a pinned tooltip.
    await expect(tooltip.getByText(DATA_LINK)).toBeHidden();

    await page.mouse.click(cell.x, cell.y);
    // Move the pointer outside the plot and the tooltip: a pinned tooltip must stay open. Moving the pointer
    // to (0, 0) is how cartesian-proximity-hover.spec.ts leaves the plot.
    await page.mouse.move(0, 0);
    await expect(tooltip.getByText(DATA_LINK)).toBeVisible();
    await expectCell();
  });

  test('a drag on the plot changes the time range of the dashboard', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    page,
  }) => {
    const dashboard = await readProvisionedDashboard({ fileName: DENSE_CELLS });
    const { panel } = await gotoPanelEditPage({ dashboard, id: DENSE_CELLS_PANEL });
    await expect.poll(() => huePixels(panel.locator)).toBeGreaterThan(MIN_CELL_PIXELS);

    const box = (await panel.locator.locator('canvas').first().boundingBox())!;
    const y = box.y + box.height * 0.5;
    await page.mouse.move(box.x + box.width * 0.3, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, y, { steps: 5 });
    await page.mouse.up();

    // The drag is 30% of the canvas width, so the new range is less than the range of the dashboard.
    await expect.poll(() => urlRangeMs(page.url())).toBeLessThan(DASHBOARD_RANGE_MS);
    expect(urlRangeMs(page.url())).toBeGreaterThan(0);
  });

  test('an option change in the panel editor redraws the chart', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
  }) => {
    const dashboard = await readProvisionedDashboard({ fileName: DENSE_CELLS });
    const panelEditPage = await gotoPanelEditPage({ dashboard, id: DENSE_CELLS_PANEL });
    const panel = panelEditPage.panel.locator;
    await expect.poll(() => huePixels(panel)).toBeGreaterThan(MIN_CELL_PIXELS);
    const withColorScale = await huePixels(panel);

    await panelEditPage.getCustomOptions('Heatmap legend').getRadioGroup('Placement').check('None');
    // Without the color scale, the cells use its space, so more pixels have a hue.
    await expect.poll(() => huePixels(panel)).toBeGreaterThan(withColorScale);
  });
});

test.describe('tooltip options', () => {
  test('the switches of the panel editor add the histogram and the color scale to the tooltip', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    selectors,
    page,
  }) => {
    const dashboard = await readProvisionedDashboard({ fileName: DENSE_CELLS });
    const panelEditPage = await gotoPanelEditPage({ dashboard, id: DENSE_CELLS_PANEL });
    const panel = panelEditPage.panel.locator;
    const tooltip = panelEditPage.getByGrafanaSelector(selectors.components.Panels.Visualization.Tooltip.Wrapper);
    const histogram = tooltip.getByTestId('tooltip-histogram');
    const colorScale = tooltip.getByTestId('tooltip-color-scale');
    const hover = async () => {
      await expect.poll(() => huePixels(panel)).toBeGreaterThan(MIN_CELL_PIXELS);
      const box = (await panel.locator('canvas').first().boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 3 });
      await expect(tooltip).toContainText('00:10:00');
    };
    await hover();
    await expect(histogram).toBeHidden();
    await expect(colorScale).toBeHidden();

    const options = panelEditPage.getCustomOptions('Tooltip');
    await options.getSwitch('Show histogram (Y axis)').check();
    await options.getSwitch('Show color scale').check();
    await hover();
    await expect(histogram).toBeVisible();
    await expect(colorScale).toBeVisible();
  });
});

test.describe('exemplars', () => {
  test('a hover on a marker shows the exemplar, and a click pins the tooltip with its trace link', async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    selectors,
    page,
  }) => {
    const dashboard = await readProvisionedDashboard({ fileName: 'heatmap-exemplars.json' });
    // The first ECharts panel: an exemplar in the bucket of its le label. Its frames are in the dashboard JSON.
    const panelEditPage = await gotoPanelEditPage({ dashboard, id: '2' });
    const tooltip = panelEditPage.getByGrafanaSelector(selectors.components.Panels.Visualization.Tooltip.Wrapper);
    // The top marker is the exemplar of the +Inf bucket, at 00:06:45 with the trace id a4b5c6.
    let marker: { x: number; y: number } | undefined;
    await expect.poll(async () => (marker = await topmostExemplarMarker(panelEditPage.panel.locator))).toBeDefined();
    await page.mouse.move(marker!.x, marker!.y, { steps: 3 });
    await expect(tooltip).toContainText('Exemplar');
    await expect(tooltip).toContainText('2024-01-01 00:06:45');
    await expect(tooltip).toContainText('a4b5c6');
    // As core, the footer has the data link also before a click.
    await expect(tooltip.getByText('Open trace')).toBeVisible();

    await page.mouse.click(marker!.x, marker!.y);
    await page.mouse.move(0, 0);
    await expect(tooltipDataLink(tooltip, 'Open trace')).toHaveAttribute('href', /traceId=a4b5c6$/);
  });
});

test('a refresh of the dashboard with new data keeps the value range of the color scale', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  selectors,
  page,
}) => {
  const dashboard = await readProvisionedDashboard({ fileName: 'heatmap-matrix.json' });
  const dashboardPage = await gotoDashboardPage(dashboard);
  const panel = dashboardPage.getPanelById('1').locator;
  await expect.poll(() => huePixels(panel)).toBeGreaterThan(MIN_CELL_PIXELS);
  const allCells = await huePixels(panel);

  // The low handle goes from 2 to approximately 13, so 4 of the 20 cells stay.
  const { x, top, bottom } = await colorScaleBar(panel);
  await page.mouse.move(x, bottom);
  await page.mouse.down();
  await page.mouse.move(x, bottom - (bottom - top) * 0.6, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await expect.poll(() => huePixels(panel)).toBeLessThan(allCells * 0.3);
  const cellsInRange = await huePixels(panel);

  // One more cell goes into the range. A cell has approximately 5% of the pixels.
  await page.route(`**${selectors.apis.DataSource.query}*`, (route) =>
    route.continue({ postData: route.request().postData()!.replace('API,12,19,3,5,2', 'API,12,19,3,5,18') })
  );
  await dashboardPage.refreshDashboard();
  await expect.poll(() => huePixels(panel)).toBeGreaterThan(cellsInRange + allCells * 0.03);
  expect(await huePixels(panel)).toBeLessThan(allCells * 0.3);
});

test('a drag over a Y range keeps the time range of the dashboard, and a drag over a rectangle sets it', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboard = await readProvisionedDashboard({ fileName: 'heatmap-core-parity-selection-mode.json' });
  const dashboardPage = await gotoDashboardPage(dashboard);
  const drag = async (title: string, width: number) => {
    const panel = dashboardPage.getPanelByTitle(title).locator;
    await panel.scrollIntoViewIfNeeded();
    await expect.poll(() => huePixels(panel)).toBeGreaterThan(MIN_CELL_PIXELS);
    const box = (await panel.locator('canvas').first().boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * (0.3 + width), box.y + box.height * 0.6, { steps: 5 });
    await page.mouse.up();
  };

  await drag('echarts: selection mode y', 0.1);
  await drag('echarts: selection mode xy', 0.4);

  await expect.poll(() => urlRangeMs(page.url())).toBeLessThan(DASHBOARD_RANGE_MS);
  expect(urlRangeMs(page.url())).toBeGreaterThan(DASHBOARD_RANGE_MS * 0.4);
});
