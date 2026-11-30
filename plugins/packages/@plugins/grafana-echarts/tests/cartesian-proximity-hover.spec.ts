import { expect, test } from '@grafana/plugin-e2e';

// The proximity hover of a time axis (`lib/echarts/tooltip/proximity`) in tooltip mode Single: the tooltip shows
// the series that draws nearest to the cursor. Each panel has the fields `a` and `b` in one stack or on one axis.
// The cursor moves down one column of the plot, and the test reads the series of each tooltip in that order.

// The step is less than the focus band (30 px), so the cursor does not go past a line with no tooltip.
const STEP_PX = 12;

const FIELD_VALUES: Record<string, number[]> = {
  a: [10, 15, 18, 20, 22, 24, 25],
  b: [5, 6, 7, 8, 9],
};

const cases = [
  // `b` draws at the top of the stack, above `a`.
  { id: '1', title: 'Stacked lines', order: ['b', 'a'] },
  { id: '3', title: '100% stack', order: ['b', 'a'] },
  // No timestamp has the two fields. At a timestamp of `b`, `a` adds 0, so the points of `b` draw below `a`.
  { id: '9', title: 'Two stacked queries, unequal timestamps', order: ['a', 'b'] },
  // `b` draws below zero.
  { id: '5', title: 'Negative Y', order: ['a', 'b'] },
];

for (const { id, title, order } of cases) {
  test(`${title}: the tooltip shows the series that draws at the cursor`, async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    selectors,
    page,
  }) => {
    // The relations stack of CI (`pnpm run server:e2e`) does not have the cartesian panel.
    const plugin = await page.request.get('/api/plugins/grafana-echartscartesian-panel/settings');
    test.skip(!plugin.ok(), 'The cartesian panel is not in this Grafana stack.');

    const dashboard = await readProvisionedDashboard({ fileName: 'cartesian/cartesian-proximity-hover.json' });
    // The edit page draws the panel at once. In the dashboard, a panel below the window does not draw.
    const panelEditPage = await gotoPanelEditPage({ dashboard, id });
    const canvas = panelEditPage.panel.locator.locator('canvas').first();
    const tooltip = panelEditPage.getByGrafanaSelector(selectors.components.Panels.Visualization.Tooltip.Wrapper);
    await canvas.waitFor();

    // The chart draws its lines after the canvas is in the page, so the scan runs again until it sees the lines.
    await expect(async () => {
      const box = (await canvas.boundingBox())!;
      const x = box.x + box.width * 0.15;
      const seen: string[] = [];
      for (let y = box.y; y < box.y + box.height; y += STEP_PX) {
        await page.mouse.move(x, y);
        // The tooltip state updates in the frame after the mouse event.
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        const text = (await tooltip.count()) > 0 ? await tooltip.first().innerText() : '';
        // The last two lines of the tooltip are the series label and the value.
        const [name, value] = text.split('\n').slice(-2);
        if (name in FIELD_VALUES && seen.at(-1) !== name) {
          // The tooltip shows the field value, not the drawn value.
          expect(FIELD_VALUES[name]).toContain(Number(value));
          seen.push(name);
        }
      }
      expect(seen).toEqual(order);
    }).toPass();
  });
}
