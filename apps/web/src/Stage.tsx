import { useEffect, useRef, useState, type ReactNode } from "react";

export function useStageControls(initial = true, pinned = false) {
  const [visible, setVisible] = useState(initial);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = () => {
    setVisible(true);
    clearTimeout(timeout.current);
    const hide = () => {
      if (document.activeElement?.closest(".stage-controls")) {
        timeout.current = setTimeout(hide, 1000);
      } else setVisible(false);
    };
    timeout.current = setTimeout(hide, 3500);
  };
  useEffect(() => {
    const event = () => wake();
    for (const name of [
      "pointermove",
      "pointerdown",
      "keydown",
      "lectern:activity",
    ])
      window.addEventListener(name, event);
    if (initial) wake();
    return () => {
      clearTimeout(timeout.current);
      for (const name of [
        "pointermove",
        "pointerdown",
        "keydown",
        "lectern:activity",
      ])
        window.removeEventListener(name, event);
    };
  }, []);
  return { visible: pinned || visible, wake };
}

export async function toggleFullscreen(element: HTMLElement) {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (element.requestFullscreen) await element.requestFullscreen();
  else throw Error("這個瀏覽器不支援全螢幕，請使用橫向模式觀看。");
}

export function Stage({
  children,
  controls,
  visible,
  label,
  display = false,
}: {
  children: ReactNode;
  controls: ReactNode;
  visible: boolean;
  label: string;
  display?: boolean;
}) {
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <main
      className={`presentation-stage ${display ? "display-stage" : "student-stage"} ${visible ? "controls-visible" : "controls-hidden"}`}
      aria-label={label}
    >
      <div className="stage-content">{children}</div>
      <div className="stage-wake-zone stage-wake-top" />
      <div className="stage-wake-zone stage-wake-bottom" />
      <div className="stage-controls">{controls}</div>
    </main>
  );
}

export function StageLayer({
  title,
  children,
  onClose,
  fullscreen = false,
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
  fullscreen?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && close.current) {
        e.preventDefault();
        close.current();
      }
      if (e.key !== "Tab") return;
      const elements = Array.from(
        ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
        ) || [],
      );
      const first = elements[0],
        last = elements[elements.length - 1];
      if (!first) {
        e.preventDefault();
        return;
      }
      if (
        e.shiftKey &&
        (document.activeElement === first ||
          document.activeElement === ref.current)
      ) {
        e.preventDefault();
        last.focus();
      } else if (
        !e.shiftKey &&
        (document.activeElement === last ||
          document.activeElement === ref.current)
      ) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className={`stage-layer-backdrop ${fullscreen ? "stage-fullscreen-layer" : ""}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <section
        className="stage-layer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
      >
        <header className="layer-header">
          <h2>{title}</h2>
          {onClose && (
            <button aria-label="關閉面板" onClick={onClose}>
              ×
            </button>
          )}
        </header>
        <div className="layer-body">{children}</div>
      </section>
    </div>
  );
}
