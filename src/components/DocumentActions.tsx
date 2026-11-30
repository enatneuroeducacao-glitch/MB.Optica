"use client";

import { useState } from "react";
import { createDocumentPdf, documentFilename, type DocumentPayload } from "@/lib/documents";

export default function DocumentActions({ payload, compact = false }: { payload: DocumentPayload | (() => DocumentPayload); compact?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
    const tab = window.open("", "_blank");
    if (!tab) { setError("O navegador bloqueou a visualização. Permita a abertura de nova aba."); return; }
    const prepared = prepare();
    if (!prepared) { tab.close(); return; }
    const url = URL.createObjectURL(prepared.blob);
    tab.document.title = documentFilename(prepared.document);
    tab.location.href = url;
    tab.addEventListener("pagehide", () => URL.revokeObjectURL(url), { once: true });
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

  return <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
    <button type="button" className="secondary" disabled={busy} onClick={preview}>{busy ? "Gerando..." : compact ? "PDF" : "Visualizar PDF"}</button>
    {!compact && <button type="button" className="secondary" disabled={busy} onClick={save}>Salvar PDF</button>}
    {error && <span role="alert" style={{ color: "var(--danger, #b42318)", fontSize: 12 }}>{error}</span>}
  </div>;
}
