import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Renderer invariant: fixed slide coordinates; viewport changes only scale.
export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;

/** Same logical layout in every mode; only the enclosing UI is responsive. */
export function SlideViewport({ children }: { children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = viewport.current!;
    const measure = () =>
      setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min(size.width / SLIDE_WIDTH, size.height / SLIDE_HEIGHT);
  return (
    <div className="slide-viewport" ref={viewport}>
      <div
        className="slide-canvas"
        style={{
          width: SLIDE_WIDTH,
          height: SLIDE_HEIGHT,
          left: (size.width - SLIDE_WIDTH * scale) / 2,
          top: (size.height - SLIDE_HEIGHT * scale) / 2,
          transform: `scale(${scale})`,
          visibility: scale > 0 ? "visible" : "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
}
