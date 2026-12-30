import React from 'react';
import type { makeLazyPanel as makeGrafanaPanel } from 'lib/components/LazyPanel';

// Adapters read plugin metadata but render EChartsPanel directly. Loading that
// metadata must not start every Grafana panel preload.
const MetadataPanel = () => <></>;
export const makeLazyPanel: typeof makeGrafanaPanel = () => MetadataPanel;
