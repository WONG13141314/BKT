import { afterEach, describe, expect, it, vi } from 'vitest';

/** A stand-in 3D context that reports the given renderer name. */
function fakeContext(renderer: string) {
  return {
    RENDERER: 1,
    getExtension: (name: string) => (name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 2 } : null),
    getParameter: (key: number) => (key === 2 ? renderer : 'WebKit WebGL'),
  };
}

/** Loads a fresh copy of the module (it remembers its answer) with the browser faked. */
async function supportWith(contexts: { fast: string | null; any: string | null }) {
  vi.resetModules();
  localStorage.removeItem('mm.graphics');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((_: string, options?: WebGLContextAttributes) => {
    const renderer = options?.failIfMajorPerformanceCaveat ? contexts.fast : contexts.any;
    return renderer === null ? null : fakeContext(renderer);
  }) as never);
  const { graphicsSupport } = await import('./BoardRendering');
  return graphicsSupport();
}

describe('graphicsSupport', () => {
  afterEach(() => vi.restoreAllMocks());

  it('uses the 3D table on a real graphics chip', async () => {
    const chip = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
    expect(await supportWith({ fast: chip, any: chip })).toBe('hardware');
  });

  it('uses the flat board when the browser says 3D would be slow', async () => {
    expect(await supportWith({ fast: null, any: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)' })).toBe('software');
  });

  it('uses the flat board when 3D is drawn in software without the browser saying so', async () => {
    for (const renderer of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ]) {
      expect(await supportWith({ fast: renderer, any: renderer })).toBe('software');
    }
  });

  it('reports no 3D at all when the browser has none', async () => {
    expect(await supportWith({ fast: null, any: null })).toBe('none');
  });
});
