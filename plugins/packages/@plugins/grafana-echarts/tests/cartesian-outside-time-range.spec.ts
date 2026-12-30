import { expect, test } from '@grafana/plugin-e2e';
import { huePixels } from './canvasPixels';

const DASHBOARD = 'data-outside-time-range.json';

const PANELS = [
  { name: 'line', id: '2', to: '2024-01-01T04:00:00.000Z', minDataPixels: 1000 },
  { name: 'candlestick with a second query', id: '4', to: '2024-01-01T04:00:00.000Z', minDataPixels: 1000 },
  { name: 'heatmap', id: '6', to: '2024-01-01T04:30:00.000Z', minDataPixels: 5000 },
];

const urlRange = (url: string) => {
  const params = new URL(url).searchParams;
  return { from: params.get('from'), to: params.get('to') };
};

for (const { name, id, to, minDataPixels } of PANELS) {
  test(`${name}: the button of the message sets the time range to the data`, async ({
    gotoPanelEditPage,
    readProvisionedDashboard,
    page,
  }) => {
    const dashboard = await readProvisionedDashboard({ fileName: DASHBOARD });
    const panelEditPage = await gotoPanelEditPage({ dashboard, id });
    const panel = panelEditPage.panel.locator;
    const message = panel.getByText('Data outside time range');
    await expect(message).toBeVisible();
    expect(await huePixels(panel)).toBeLessThan(minDataPixels);

    await panel.getByRole('button', { name: 'Zoom to data' }).click();

    await expect(message).toBeHidden();
    await expect.poll(() => urlRange(page.url())).toEqual({ from: '2024-01-01T00:00:00.000Z', to });
    await expect.poll(() => huePixels(panel)).toBeGreaterThan(minDataPixels);
  });
}
