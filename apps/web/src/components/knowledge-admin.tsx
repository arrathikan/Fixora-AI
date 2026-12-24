"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { categories, categoryLabels, isUuid } from "@fixora/shared/passport";
import type { KnowledgeFigure } from "@fixora/shared/knowledge";
import { kinds, maxUpload, pageSize, risks, sourceLink, sources } from "../lib/knowledge-api";
import { FigureViewer, knowledgeRequest, pages } from "./knowledge";

type DocumentItem = {
  version_id: string; title: string; kind: string; manufacturer: string; model: string; variant: string | null;
  category: string; language: string; region: string; version: string; source_type: string; source_url: string | null;
  license: string; permission_confirmed: boolean; publication_date: string | null; filename: string;
  checksum: string; status: string; review_status: string; risk: string | null; warning: string | null;
  progress: number; attempts: number; error: string | null; job_status: string; job_id: string;
};
type Library = { items: DocumentItem[]; total: number; offset: number };
type DocumentDetail = DocumentItem & {
  compatible_models: string[];
  chunks: { id: string; position: number; text: string; kind: string; quality: string; section: string;
    page_start: number | null; page_end: number | null; warning: string | null; approved: boolean; figures: KnowledgeFigure[] }[];
  reviews: { decision: string; notes: string; created_at: string; selection: string[] }[];
};

function label(value: string) { return value.replaceAll("_", " "); }

function Field({ name, title, required = true, type = "text", initial, limit = 120 }: {
  name: string; title: string; required?: boolean; type?: string; initial?: string; limit?: number;
}) {
  return <div className="auth-field">
    <label htmlFor={name}>{title}</label>
    <input id={name} name={name} type={type} required={required} maxLength={limit} defaultValue={initial} />
  </div>;
}

function Options({ name, title, choices }: { name: string; title: string; choices: string[] }) {
  return <div className="auth-field">
    <label htmlFor={name}>{title}</label>
    <select id={name} name={name} defaultValue="" required>
      <option disabled value="">Choose…</option>
      {choices.map(item => <option value={item} key={item}>{label(item)}</option>)}
    </select>
  </div>;
}

async function uploadBody(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || file.size > maxUpload) throw new Error("Choose a nonempty document up to 6 MiB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let contents = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    contents += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  form.delete("file");
  const models = String(form.get("compatible_models")).split(",").map(item => item.trim()).filter(Boolean);
  form.delete("compatible_models");
  return { ...Object.fromEntries([...form].filter(([, value]) => value !== "")), operation: "upload",
    permission_confirmed: form.has("permission_confirmed"), compatible_models: models, filename: file.name, content_base64: btoa(contents) };
}

function UploadForm({ disabled, submit }: { disabled: boolean; submit: (form: HTMLFormElement) => void }) {
  const [requiresSource, setRequiresSource] = useState(false);
  return <details className="panel live-panel knowledge-upload">
    <summary>Upload authorized document</summary>
    <form className="knowledge-block" onReset={() => setRequiresSource(false)} onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
      <fieldset disabled={disabled} className="knowledge-grid">
        <legend>Document and exact device coverage</legend>
        <Field name="title" title="Document title" />
        <Options name="kind" title="Document type" choices={kinds} />
        <Field name="version" title="Version" />
        <Field name="publication_date" type="date" title="Publication date (optional)" required={false} />
        <div className="auth-field"><label htmlFor="category">Device category</label>
          <select id="category" name="category" defaultValue="" required><option disabled value="">Choose…</option>
            {categories.map(category => <option key={category} value={category}>{categoryLabels[category]}</option>)}
          </select>
        </div>
        <Field name="manufacturer" title="Manufacturer" limit={100} />
        <Field name="model" title="Exact model number" />
        <Field name="variant" title="Hardware variant (optional)" required={false} />
        <Field name="compatible_models" title="Other verified model numbers (comma-separated)" required={false} limit={4000} />
        <Field name="region" title="Region" initial="global" />
        <div className="auth-field"><label htmlFor="language">Document language</label>
          <select name="language" id="language"><option value="en">English</option><option value="ta">தமிழ் (Tamil)</option><option value="si">සිංහල (Sinhala)</option></select>
        </div>
      </fieldset>
      <fieldset disabled={disabled} className="knowledge-block">
        <legend>Source and reuse rights</legend>
        <div className="knowledge-grid">
          <div className="auth-field"><label htmlFor="source_type">Source type</label>
            <select id="source_type" name="source_type" required defaultValue="" onChange={event => setRequiresSource(event.target.value === "manufacturer")}>
              <option disabled value="">Choose…</option>
              {sources.map(item => <option key={item} value={item}>{label(item)}</option>)}
            </select>
          </div>
          <Field name="source_url" title="HTTPS source URL (required for manufacturers)" type="url" required={requiresSource} limit={512} />
          <Field name="license" title="License or reuse authorization" limit={2000} />
        </div>
        <div className="auth-field"><label htmlFor="file">Document (PDF, DOCX, Markdown, JSON or CSV · 6 MiB maximum)</label>
          <input type="file" id="file" name="file" required accept=".pdf,.docx,.md,.markdown,.json,.csv" /></div>
        <label className="live-check"><input type="checkbox" name="permission_confirmed" required />
          I have confirmed permission to process and share this source and its figures.</label>
        <button type="submit" className="button button-primary">Upload for processing</button>
      </fieldset>
    </form>
  </details>;
}

function Progress({ item }: { item: DocumentItem }) {
  return <div className="knowledge-block">
    <p>{label(item.status)} · Review {item.review_status} · {item.progress}% · Attempts {item.attempts}</p>
    <progress value={item.progress} max={100} aria-label={`Processing ${item.title}`} />
    {item.error && <p role="alert" className="auth-feedback">{item.error}</p>}
  </div>;
}

type Action = (body: { operation: string } & Record<string, unknown>, success: string) => void;

function Review({ item, csrf, disabled, act }: { item: DocumentDetail; csrf: string; disabled: boolean; act: Action }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [risk, setRisk] = useState("");
  const [issue, setIssue] = useState("");
  const link = sourceLink(item.source_url);
  const pending = item.status === "pending_review";
  const id = item.version_id;

  function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const approve = data.get("decision") === "approve";
    if (approve && !selected.length) return setIssue("Select at least one reviewed excerpt.");
    const warning = String(data.get("warning")).trim() || undefined;
    if (approve && risk === "maintenance" && !warning) return setIssue("Include safety prerequisites for maintenance.");
    setIssue("");
    act({ operation: "review", id, decision: approve ? "approve" : "reject", risk,
      notes: data.get("notes"), warning, approved_chunk_ids: approve ? selected : [] }, "Review saved.");
  }

  return <section className="panel live-panel">
    <h2>{item.title} · {item.version}</h2>
    <Progress item={item} />
    <dl className="live-details">
      <div><dt>Scope</dt><dd>{item.manufacturer} · {item.category} · {item.model} {item.variant} · {item.region} · {item.language}</dd></div>
      <div><dt>Compatible models</dt><dd>{item.compatible_models.join(", ") || "Primary model only"}</dd></div>
      <div><dt>Version ID</dt><dd>{item.version_id}</dd></div>
      <div><dt>Source</dt><dd>{label(item.source_type)} · {label(item.kind)} · {item.filename} {item.publication_date}</dd></div>
      <div><dt>License</dt><dd>{item.license} · {item.permission_confirmed ? "Permission confirmed" : "Permission unconfirmed"}</dd></div>
      <div><dt>SHA-256</dt><dd>{item.checksum}</dd></div>
      <div><dt>Job</dt><dd>{item.job_id} · {item.job_status}</dd></div>
    </dl>
    {link && <a className="live-text-link" href={link} rel="noopener noreferrer" target="_blank">{link}</a>}
    {item.warning && <p className="auth-feedback">{item.warning}</p>}
    {item.risk && <p>Risk classification · {item.risk}</p>}
    <h3>Extracted excerpts ({item.chunks.length})</h3>
    <p className="muted">Check the source, model scope, warnings and figures before selecting each excerpt. Publication includes only the approved selections.</p>
    <form className="knowledge-block" onSubmit={decide}>
      {item.chunks.map(chunk => <article className="knowledge-block" key={chunk.id}>
        <h4>{chunk.section}{pages(chunk.page_start, chunk.page_end)}</h4>
        <p className="muted live-small">{chunk.kind} · {chunk.quality} · {chunk.id}</p>
        {chunk.warning && <p className="auth-feedback">{chunk.warning}</p>}
        <blockquote className="knowledge-text">{chunk.text}</blockquote>
        {chunk.figures.map(figure => <FigureViewer key={figure.id} csrf={csrf} figure={figure} admin />)}
        {pending ? <label className="live-check"><input type="checkbox" disabled={disabled} checked={selected.includes(chunk.id)}
          onChange={event => setSelected(event.target.checked ? [...selected, chunk.id] : selected.filter(value => value !== chunk.id))} />
          I reviewed excerpt {chunk.position + 1} and its figures for release</label> : chunk.approved && <p>Approved excerpt</p>}
      </article>)}
      {pending && <fieldset disabled={disabled} className="knowledge-block">
        <legend>Version review</legend>
        <p>{selected.length} of {item.chunks.length} selected. Professional and restricted material stays private.</p>
        <div className="auth-field"><label htmlFor="risk">Risk classification</label>
          <select name="risk" id="risk" value={risk} onChange={event => setRisk(event.target.value)} required>
            <option value="" disabled>Choose…</option>{risks.map(value => <option value={value} key={value}>{value}</option>)}
          </select>
        </div>
        <Field name="warning" title="Safety prerequisites (required for maintenance approval)" required={false} limit={1000} />
        <div className="auth-field"><label htmlFor="notes">Review notes</label><textarea id="notes" name="notes" maxLength={2000} required /></div>
        <Options name="decision" title="Decision" choices={["approve", "reject"]} />
        <p className="muted">Rejecting excludes every excerpt. Approval requires a separate publication step.</p>
        {issue && <p role="alert">{issue}</p>}
        <button type="submit" className="button button-primary">Save review</button>
      </fieldset>}
    </form>
    <div className="auth-actions">
      {pending && item.review_status === "approved" && ["information", "maintenance"].includes(item.risk ?? "") &&
        <button className="button button-primary" disabled={disabled} onClick={() => act({ operation: "publish", id }, "Version published.")}>Publish approved excerpts</button>}
      {(pending || ["failed", "published"].includes(item.status)) && <>
        <button className="button button-outline" disabled={disabled} onClick={() => {
          if (item.status === "published" || window.confirm("Reindex this version and reset its review selections?")) act({ operation: "reindex", id }, "Reindex queued.");
        }}>Reindex</button>
        <button className="button live-end-button" disabled={disabled} onClick={() => {
          if (window.confirm("Archive this version and remove it from retrieval?")) act({ operation: "archive", id }, "Version archived.");
        }}>Archive</button>
      </>}
    </div>
    <details><summary>Review history</summary>{item.reviews.map((review, index) =>
      <p key={index}>{review.created_at} · {review.decision} · {review.notes} · {review.selection.length} selected</p>)}</details>
  </section>;
}

export function KnowledgeAdmin({ csrf }: { csrf: string }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  const load = useCallback(async (offset: number, id?: string) => {
    const response = await knowledgeRequest(csrf, { operation: "list", offset });
    const data: Library = (await response.json()).data;
    if (!Array.isArray(data.items) || !data.items.every(item => isUuid(item.version_id))) throw new Error("Unexpected document list.");
    setLibrary(data);
    if (id) {
      const document = await knowledgeRequest(csrf, { operation: "read", id });
      const next: DocumentDetail = (await document.json()).data;
      if (next.version_id !== id || !Array.isArray(next.chunks)) throw new Error("Unexpected document details.");
      setDetail(next);
      setRevision(value => value + 1);
    }
  }, [csrf]);

  const lock = useRef(false);
  const run = useCallback(async (action: () => Promise<void>, success = "") => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setNotice("Working…");
    try { await action(); setNotice(success); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Document request failed."); }
    finally { lock.current = false; setBusy(false); }
  }, []);

  const offset = library?.offset ?? 0;
  function refresh(nextOffset = offset, id = detail?.version_id) {
    void run(() => load(nextOffset, id), "Library refreshed.");
  }

  useEffect(() => {
    const timer = setTimeout(() => void run(() => load(0)), 0);
    return () => clearTimeout(timer);
  }, [load, run]);

  return <div className="stack">
    <h2>Administrator access verified</h2>
    <UploadForm disabled={busy} submit={form => {
      const data = new FormData(form);
      void run(async () => {
        const response = await knowledgeRequest(csrf, await uploadBody(data));
        const item: DocumentItem = (await response.json()).data;
        form.reset();
        await load(0, item.version_id);
      }, "Document received. Refresh to check processing progress.");
    }} />
    <section className="panel live-panel">
      <div className="live-heading-row">
        <h2>Document versions ({library?.total ?? "…"})</h2>
        <button type="button" disabled={busy} className="button button-outline" onClick={() => refresh()}>Refresh</button>
      </div>
      <p role="status" className="auth-feedback">{notice}</p>
      {library && library.total === 0 && <p className="muted">Upload the first authorized source to begin.</p>}
      {library?.items.map(item => <article key={item.version_id} className="knowledge-block">
        <div className="live-heading-row">
          <h3>{item.title} · {item.version}</h3>
          <button type="button" disabled={busy} className="button button-outline"
            onClick={() => refresh(offset, item.version_id)}>Review version</button>
        </div>
        <p>{item.manufacturer} {item.model} {item.variant} · {item.region} · {item.language}</p>
        <Progress item={item} />
      </article>)}
      <div className="auth-actions">
        <button type="button" disabled={busy || !offset} className="button button-outline" onClick={() => { setDetail(null); void run(() => load(offset - pageSize)); }}>Previous</button>
        <button type="button" disabled={busy || !library || offset + pageSize >= library.total} className="button button-outline" onClick={() => { setDetail(null); void run(() => load(offset + pageSize)); }}>Next</button>
      </div>
    </section>
    {detail && <Review key={revision} csrf={csrf} item={detail} disabled={busy} act={(body, success) => {
      void run(async () => {
        await knowledgeRequest(csrf, body);
        setDetail(null);
        await load(offset, detail.version_id);
      }, success);
    }} />}
  </div>;
}
