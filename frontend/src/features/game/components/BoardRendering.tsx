import { Component, useEffect, useState, type ReactNode } from 'react';

/**
 * How this browser can draw 3D: on the graphics chip (`hardware`), only in
 * software on the processor (`software`, e.g. with graphics acceleration
 * turned off, far too slow for the full table), or not at all (`none`).
 */
export type GraphicsSupport = 'hardware' | 'software' | 'none';

let support: GraphicsSupport | null = null;

/**
 * Names of renderers that draw on the processor. Some browsers use one without
 * reporting a performance caveat; measured, the full table then runs at about
 * 3 frames a second, where the flat board holds 60.
 */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/** Probed once per page; the probe's contexts are released straight away. */
export function graphicsSupport(): GraphicsSupport {
  if (support) return support;
  // For checking the flat board on a computer that has 3D: in the browser
  // console, localStorage.setItem('mm.graphics', 'software') or 'none', then
  // reload. Remove the key to go back to normal.
  try {
    const forced = localStorage.getItem('mm.graphics');
    if (forced === 'software' || forced === 'none') return (support = forced);
  } catch { /* Storage unavailable: probe as usual. */ }
  /** The renderer's name ('' if it is not given), or null with no 3D at all. */
  const probe = (options?: WebGLContextAttributes): string | null => {
    try {
      const context = document.createElement('canvas').getContext('webgl2', options);
      if (!context) return null;
      const info = context.getExtension('WEBGL_debug_renderer_info');
      const name = `${info ? context.getParameter(info.UNMASKED_RENDERER_WEBGL) : ''} ${context.getParameter(context.RENDERER) ?? ''}`;
      context.getExtension('WEBGL_lose_context')?.loseContext();
      return name;
    } catch {
      return null;
    }
  };
  // Browsers refuse this flag when they would draw in software.
  const fast = probe({ failIfMajorPerformanceCaveat: true });
  if (fast !== null) support = SOFTWARE_RENDERER.test(fast) ? 'software' : 'hardware';
  else support = probe() !== null ? 'software' : 'none';
  return support;
}

export class BoardSceneBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Show the basic fallback only if a lazy 3D scene is still loading after `delayMs`. */
export function DelayedFallback({ delayMs, placeholder = null, children }: { delayMs: number; placeholder?: ReactNode; children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);
  return <>{visible ? children : placeholder}</>;
}

/** Rendered inside a 3D canvas: reports once its scene has drawn a frame. */
export function SceneReady({ onReady }: { onReady?: () => void }) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => onReady?.());
    return () => cancelAnimationFrame(frame);
  }, [onReady]);
  return null;
}

const PIP_POSITIONS: Record<number, number[]> = {
  1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8],
};

export function BasicDice({ values, rolling }: { values: [number, number]; rolling: boolean }) {
  const activeValues = values.filter((value) => value >= 1 && value <= 6);
  return (
    <div className={`basic-dice${rolling ? ' basic-dice--rolling' : ''}`} aria-label={`Dice showing ${activeValues.join(' and ')}`}>
      {activeValues.map((value, index) => (
        <span key={index} className="basic-die" aria-hidden="true">
          {Array.from({ length: 9 }, (_, pip) => <i key={pip} className={PIP_POSITIONS[value].includes(pip) ? 'basic-die-pip' : ''} />)}
        </span>
      ))}
    </div>
  );
}
