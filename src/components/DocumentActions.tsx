"use client";

import { useEffect, useRef, useState } from "react";
import { createDocumentPdf, documentFilename, type DocumentPayload } from "@/lib/documents";

export default function DocumentActions({ payload, compact = false, previewLabel, saveLabel }: { payload: DocumentPayload | (() => DocumentPayload); compact?: boolean; previewLabel?: string; saveLabel?: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewTitle, setPreviewTitle] = useState("Documento PDF");
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const prepare = (): { blob: Blob; document: DocumentPayload } | null => {
    setError("");
    setBusy(true);
    try {
      const document = typeof payload === "function" ? payload() : payload;
      const blob = createDocumentPdf(document);
      setBusy(false);
      return { blob, document };
    } catch (cause) {
      setBusy(false);
      setError(cause instanceof Error ? cause.message : "Não foi possível gerar o documento.");
      return null;
    }
  };

  const preview = () => {
    const prepared = prepare();
    if (!prepared) return;
    const url = URL.createObjectURL(prepared.blob);
    setPreviewTitle(documentFilename(prepared.document));
    setPreviewUrl(url);
  };

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
  };

  const printPreview = () => {
    try {
      frameRef.current?.contentWindow?.focus();
      frameRef.current?.contentWindow?.print();
    } catch {
      setError("Não foi possível abrir a impressão deste documento. Use Salvar PDF e imprima o arquivo salvo.");
    }
  };

  const save = () => {
    const prepared = prepare();
    if (!prepared) return;
    const url = URL.createObjectURL(prepared.blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = documentFilename(prepared.document);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  return <>
    <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <button type="button" className="secondary" disabled={busy} onClick={preview}>{busy ? "Gerando..." : previewLabel || (compact ? "PDF" : "Visualizar PDF")}</button>
      {!compact && <button type="button" className="secondary" disabled={busy} onClick={save}>{saveLabel || "Salvar PDF"}</button>}
      {error && <span role="alert" style={{ color: "var(--danger, #b42318)", fontSize: 12 }}>{error}</span>}
    </div>
    {previewUrl && <div role="dialog" aria-modal="true" aria-label={previewTitle} style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(15,23,42,.72)", display: "flex", flexDirection: "column", padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 14px", background: "var(--surface, #fff)", borderRadius: "10px 10px 0 0" }}>
        <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{previewTitle}</strong>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="secondary" onClick={printPreview}>Imprimir</button>
          <button type="button" className="secondary" onClick={closePreview}>Fechar</button>
        </div>
      </div>
      <iframe ref={frameRef} title={previewTitle} src={previewUrl} style={{ flex: 1, width: "100%", minHeight: 0, border: 0, background: "#fff", borderRadius: "0 0 10px 10px" }} />
    </div>}
  </>;
}
