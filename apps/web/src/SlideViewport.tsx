import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Renderer invariant: fixed slide coordinates; viewport changes only scale.
export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;

/** Same logical layout in every mode; only the enclosing UI is responsive. */
export function SlideViewport({
  children,
  width = SLIDE_WIDTH,
  height = SLIDE_HEIGHT,
}: {
  children: ReactNode;
  width?: number;
  height?: number;
}) {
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
  const scale = Math.min(size.width / width, size.height / height);
  return (
    <div
      className="slide-viewport"
      ref={viewport}
      style={{ aspectRatio: `${width} / ${height}` }}
    >
      <div
        className="slide-canvas"
        style={{
          width,
          height,
          left: (size.width - width * scale) / 2,
          top: (size.height - height * scale) / 2,
          transform: `scale(${scale})`,
          visibility: scale > 0 ? "visible" : "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
}
