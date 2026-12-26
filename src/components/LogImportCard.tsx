import { useRef, useState } from "react";

export function LogImportCard({ onImport }: { onImport: (file: File) => Promise<void> }) {
  const ref = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function accept(file?: File) {
    if (!file) return;
    if (!/\.(csv|json)$/i.test(file.name)) { setMessage("Choose a .csv or .json activity log."); return; }
    setBusy(true); setMessage("");
    try { await onImport(file); } catch (error) { setMessage(error instanceof Error ? error.message : "Could not import that file."); }
    finally { setBusy(false); }
  }
  return <section className={`card import-card ${dragging ? "is-dragging" : ""}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(e) => { e.preventDefault(); setDragging(false); void accept(e.dataTransfer.files[0]); }}>
    <div className="section-heading"><div><span className="eyebrow">BRING YOUR OWN LOG</span><h2>Import activity</h2></div><span className="file-mark">CSV · JSON</span></div>
    <p className="muted">Drop a log here or choose a file. Only allowlisted count and activity fields are kept; extra columns are discarded.</p>
    <input ref={ref} className="visually-hidden" type="file" accept=".csv,.json,text/csv,application/json" onChange={(e) => { void accept(e.target.files?.[0]); e.currentTarget.value = ""; }} />
    <button className="button secondary" disabled={busy} onClick={() => ref.current?.click()}>{busy ? "Reading log…" : "Choose CSV or JSON"}</button>
    {message && <p className="form-message" role="alert">{message}</p>}
  </section>;
}
