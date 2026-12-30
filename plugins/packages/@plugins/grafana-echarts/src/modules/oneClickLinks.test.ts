import { FieldConfigProperty } from '@grafana/data';
import 'test/standardRegistries';

jest.mock('@grafana/i18n', () => ({ initPluginTranslations: jest.fn(), t: (key: string) => key }));

describe('One click switch of the data links', () => {
  it.each(['state-timeline', 'status-history', 'heatmap'])('is in the editor of %s, as core', async (name) => {
    const { plugin } = await import(`./${name}/module`);
    expect(plugin.fieldConfigRegistry.get(FieldConfigProperty.Links).settings).toMatchObject({ showOneClick: true });
  });
});
