import { act, render, screen } from '@testing-library/react';
import { searchAnnotationTags } from 'lib/grafana/annotationTags';
import React, { useContext } from 'react';
import { AnnotationTagsContext } from './annotations/annotationTagsContext';
import { loadCartesian } from 'lib/echarts/families/loadCartesian';
import { loadHeatmap } from 'lib/echarts/families/loadHeatmap';
import { makeLazyPanel } from './LazyPanel';

// Stand in for the heavy Panel chunk; the tests are about when it first renders and what it gets.
let mockReceivedTagSearch: unknown;
jest.mock('lib/components/Panel', () => ({
  Panel: function MockPanel() {
    mockReceivedTagSearch = useContext(AnnotationTagsContext);
    return <div>panel</div>;
  },
}));

describe('makeLazyPanel', () => {
  it('starts registration and preload together and waits for registration before drawing', async () => {
    let finish!: () => void;
    const register = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const preload = jest.fn(async () => {});
    const LazyPanel = makeLazyPanel('heatmap', register, preload);
    expect(register).toHaveBeenCalledTimes(1);
    expect(preload).toHaveBeenCalledTimes(1);

    render(<LazyPanel {...({} as React.ComponentProps<typeof LazyPanel>)} />);
    await act(async () => undefined);
    expect(screen.queryByText('panel')).toBeNull();
    await act(async () => finish());
    expect(await screen.findByText('panel')).toBeInTheDocument();
  });

  it('waits for preload before the first render', async () => {
    let finish: () => void = () => undefined;
    const preload = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const LazyPanel = makeLazyPanel('heatmap', loadHeatmap, preload);

    render(<LazyPanel {...({} as React.ComponentProps<typeof LazyPanel>)} />);
    // Let the Panel chunk resolve; the preload is still pending.
    await act(async () => undefined);
    expect(preload).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('panel')).toBeNull();

    await act(async () => finish());
    expect(await screen.findByText('panel')).toBeInTheDocument();
  });

  it('renders a loaded panel in the first render, with no fallback', async () => {
    const preload = jest.fn(() => Promise.resolve());
    const LazyPanel = makeLazyPanel('heatmap', loadHeatmap, preload);
    // The Panel chunk and the preload resolve before the first render, as when the data arrives later.
    await act(async () => undefined);

    render(<LazyPanel {...({} as React.ComponentProps<typeof LazyPanel>)} />);
    expect(screen.getByText('panel')).toBeInTheDocument();
  });

  it('renders without a preload', async () => {
    const LazyPanel = makeLazyPanel('cartesian', loadCartesian);
    render(<LazyPanel {...({} as React.ComponentProps<typeof LazyPanel>)} />);
    expect(await screen.findByText('panel')).toBeInTheDocument();
  });

  it('gives the panel the tag search of the Grafana API', async () => {
    const LazyPanel = makeLazyPanel('cartesian', loadCartesian);
    render(<LazyPanel {...({} as React.ComponentProps<typeof LazyPanel>)} />);
    expect(await screen.findByText('panel')).toBeInTheDocument();
    expect(mockReceivedTagSearch).toBe(searchAnnotationTags);
  });
});
