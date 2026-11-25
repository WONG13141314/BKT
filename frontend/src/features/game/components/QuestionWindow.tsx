import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Never blow a small sum up more than this; it would look like a poster. */
const MAX_SCALE = 1.5;
/** Room kept clear inside the window's frame, in CSS pixels. */
const PADDING = 20;

/**
 * The fixed "maths window" of a question card. The card keeps one size, like a
 * printed property card: a short sum is drawn larger to fill the window, and a
 * long division is drawn smaller to fit it, so the card never has to scroll.
 */
export function QuestionWindow({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const frame = outer.current;
    const content = inner.current;
    if (!frame || !content) return;
    const fit = () => {
      // Layout sizes ignore the transform, so these are the unscaled sizes.
      const width = content.offsetWidth;
      const height = content.offsetHeight;
      const roomX = frame.clientWidth - PADDING;
      const roomY = frame.clientHeight - PADDING;
      if (width <= 0 || height <= 0 || roomX <= 0 || roomY <= 0) return;
      const next = Math.min(MAX_SCALE, roomX / width, roomY / height);
      setScale((current) => (Math.abs(current - next) < 0.01 ? current : next));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="question-window" ref={outer}>
      <div className="question-window__fit" ref={inner} style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
