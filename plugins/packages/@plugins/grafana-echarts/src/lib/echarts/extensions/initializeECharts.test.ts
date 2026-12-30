import { LineChart } from 'echarts/charts';
import * as core from 'echarts/core';
import { LabelLayout } from 'echarts/features';
import { type EChartsExtension, initializeECharts } from './initializeECharts';

const ordered: EChartsExtension = {
  id: 'ordered',
  revision: 1,
  beforeUse: (runtime) => runtime.registerUpdateLifecycle('series:layoutlabels', () => undefined),
  afterUse: (runtime) => runtime.registerUpdateLifecycle('series:layoutlabels', () => undefined),
};

function makeRuntime() {
  const calls: string[] = [];
  const runtime = {
    graphic: core.graphic,
    helper: core.helper,
    registerUpdateLifecycle: jest.fn((stage: string) => {
      calls.push(stage);
    }),
    use: jest.fn(() => {
      calls.push('use');
    }),
  };
  return { runtime, calls };
}

describe('initializeECharts', () => {
  it('accepts additional modules and skips matching hooks across separate bundles', () => {
    const { runtime, calls } = makeRuntime();
    const { register } = initializeECharts(runtime, [LabelLayout], [ordered, ordered]);
    jest.isolateModules(() => {
      const other = jest.requireActual<{ initializeECharts: typeof initializeECharts }>('./initializeECharts');
      expect(other.initializeECharts).not.toBe(initializeECharts);
      other.initializeECharts({ ...runtime }, [LineChart], [{ ...ordered }]);
      register({ ...ordered });
    });
    expect(runtime.use).toHaveBeenLastCalledWith([LineChart]);
    expect(calls).toEqual(['series:layoutlabels', 'use', 'series:layoutlabels', 'use']);
  });

  it('registers a lazy extension once without reinstalling native modules', () => {
    const { runtime } = makeRuntime();
    const { register } = initializeECharts(runtime, []);
    const lazy = { id: 'lazy', revision: 1, afterUse: jest.fn() };
    expect(lazy.afterUse).not.toHaveBeenCalled();
    register(lazy);
    register({ ...lazy });
    expect(lazy.afterUse).toHaveBeenCalledTimes(1);
    expect(runtime.use).toHaveBeenCalledTimes(1);
  });

  it('rejects late beforeUse hooks through both entry points', () => {
    const { runtime, calls } = makeRuntime();
    const { register } = initializeECharts(runtime, [LabelLayout]);
    expect(() => register(ordered)).toThrow('before the first use');
    expect(() => initializeECharts(runtime, [], [ordered])).toThrow('before the first use');
    expect(calls).toEqual(['use']);
  });

  it('checks revisions before running any hooks in a batch', () => {
    const { runtime, calls } = makeRuntime();
    const incompatible = { ...ordered, revision: 2 };
    expect(() => initializeECharts(runtime, [], [ordered, incompatible])).toThrow('Incompatible');
    expect(calls).toEqual([]);
    const { register } = initializeECharts(runtime, [LabelLayout], [ordered]);
    expect(() => register(incompatible)).toThrow('Incompatible');
  });

  it('rejects recursive installation and remembers failed extensions independently', () => {
    const { runtime } = makeRuntime();
    const { register } = initializeECharts(runtime, []);
    const lazy = { id: 'lazy', revision: 1, afterUse: jest.fn() };
    const recursive: EChartsExtension = { id: 'recursive', revision: 1, afterUse: () => register(recursive) };
    expect(() => register(recursive)).toThrow('initializing');
    expect(() => register(recursive)).toThrow('failed');
    register(lazy);
    expect(lazy.afterUse).toHaveBeenCalledTimes(1);
  });

  it('keeps an interrupted early hook reserved after a previous late hook fails', () => {
    const { runtime } = makeRuntime();
    const broken = {
      id: 'broken',
      revision: 1,
      afterUse: () => {
        throw new Error('hook failure');
      },
    };
    expect(() => initializeECharts(runtime, [], [broken, ordered])).toThrow('hook failure');
    expect(() => initializeECharts(runtime, [], [ordered])).toThrow('failed');
    expect(() => initializeECharts(runtime, [], [{ id: ordered.id, revision: 2 }])).toThrow('Incompatible');
    expect(runtime.registerUpdateLifecycle).toHaveBeenCalledTimes(1);
  });

  it('stops before installing modules if an early hook fails', () => {
    const { runtime } = makeRuntime();
    const broken = {
      id: 'broken',
      revision: 1,
      beforeUse: () => {
        throw new Error('hook failure');
      },
    };
    expect(() => initializeECharts(runtime, [LabelLayout], [broken])).toThrow('hook failure');
    expect(runtime.use).not.toHaveBeenCalled();
    expect(() => initializeECharts(runtime, [])).toThrow('failed');
  });

  it('refuses another attempt after a partial native installation', () => {
    const { runtime } = makeRuntime();
    runtime.use.mockImplementation(() => {
      throw new Error('native failure');
    });
    expect(() => initializeECharts(runtime, [LabelLayout], [ordered])).toThrow('native failure');
    expect(() => initializeECharts(runtime, [])).toThrow('failed');
    expect(runtime.registerUpdateLifecycle).toHaveBeenCalledTimes(1);
  });

  it('rejects a previous initializer protocol before registration', () => {
    const { runtime } = makeRuntime();
    Object.defineProperty(runtime.use, Symbol.for('@grafana/echarts-initializer'), {
      value: { revision: 1, ready: true },
    });
    expect(() => initializeECharts(runtime, [])).toThrow('Incompatible');
    expect(runtime.use).not.toHaveBeenCalled();
  });
});
