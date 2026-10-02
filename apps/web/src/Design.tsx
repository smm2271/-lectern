import type { ReactNode } from "react";

export function Brand() {
  return (
    <a className="brand" href="/sessions">
      <b className="brand-mark">L</b>
      <span>Lectern</span>
    </a>
  );
}

export function WorkspaceNav({
  children,
  sessionId,
  active = "hub",
}: {
  children?: ReactNode;
  sessionId?: string;
  active?: string;
}) {
  return (
    <header className="topbar workspace-nav">
      <div className="nav-leading">
        <Brand />
        <nav aria-label="主要導覽">
          <a className={active === "hub" ? "active" : ""} href="/sessions">
            課堂大廳
          </a>
          <a
            className={active === "library" ? "active" : ""}
            href="/presentations"
          >
            課程講義
          </a>
          {sessionId && (
            <>
              <a
                className={active === "console" ? "active" : ""}
                href={`/sessions/${sessionId}/host`}
              >
                教師控制台
              </a>
              <a
                className={active === "interaction" ? "active" : ""}
                href="#interactions"
              >
                互動中心
              </a>
              <a href="#whiteboards">白板</a>
            </>
          )}
        </nav>
      </div>
      <div className="row nav-actions">{children}</div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="workspace-footer">
      <span>Lectern · 讓教學，自由移動</span>
      <span>簡報、白板與課堂互動，在同一個空間。</span>
    </footer>
  );
}
