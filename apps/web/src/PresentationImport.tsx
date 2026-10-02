import { useState, type DragEvent } from "react";

type Api = (path: string, body?: any) => Promise<any>;
export async function importPresentation(file: File, api: Api) {
  if (/\.zip$/i.test(file.name)) {
    if (file.size > 25 * 1024 * 1024) throw Error("ZIP 檔案不可超過 25 MB。");
    return api(
      "/presentation-bundles?title=" +
        encodeURIComponent(file.name.replace(/\.zip$/i, "")),
      file,
    );
  }
  const text = await file.text();
  if (/\.json$/i.test(file.name)) {
    const parsed = JSON.parse(text);
    const body = parsed.document
      ? { ...parsed, title: parsed.title || file.name }
      : { title: file.name, document: parsed };
    return api("/presentations", body);
  }
  if (!/\.html?$/i.test(file.name))
    throw Error("請選擇 HTML 或 Lectern JSON 檔案。");
  const presentation = await api("/presentations", { title: file.name });
  const record = await api(`/presentations/${presentation.id}`);
  record.document.slides[0].html = text;
  record.document.slides[0].css = "";
  await api(`/presentations/${presentation.id}/save`, {
    baseRevision: record.revision,
    document: record.document,
    message: "匯入 HTML",
  });
  return presentation;
}

export function PresentationDropzone({
  api,
  onError,
}: {
  api: Api;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const upload = async (file?: File) => {
    if (!file || busy) return;
    setBusy(true);
    onError("");
    try {
      const presentation = await importPresentation(file, api);
      location.href = `/presentations/${presentation.id}`;
    } catch (error) {
      onError((error as Error).message);
      setBusy(false);
    }
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void upload(event.dataTransfer.files[0]);
  };
  return (
    <section
      className={`upload-card ${dragging ? "dragging" : ""}`}
      aria-busy={busy}
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={drop}
    >
      <span className="upload-symbol" aria-hidden="true">
        ⇧
      </span>
      <strong>上傳 ZIP / HTML / Lectern JSON</strong>
      <p>拖放簡報檔至此處，或選擇檔案匯入教學空間。</p>
      <label className="button upload-input">
        {busy ? "正在匯入…" : "選擇檔案"}
        <input
          type="file"
          accept=".zip,.html,.htm,.json"
          disabled={busy}
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
    </section>
  );
}
