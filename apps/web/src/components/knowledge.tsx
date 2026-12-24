"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { decodeKnowledgeResult, type KnowledgeResult, type KnowledgeFigure } from "@fixora/shared/knowledge";
import type { LiveLanguage } from "@fixora/shared/live";
import { sourceLink } from "../lib/knowledge-api";

export async function knowledgeRequest(csrf: string, fields: { operation: string } & Record<string, unknown>, signal?: AbortSignal) {
  const response = await fetch("/api/knowledge", {
    method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store",
    headers: {
      "Content-Type": "application/json", "X-CSRF-Token": csrf,
      ...(fields.operation === "upload" ? { "X-Knowledge-Upload": "1" } : {}),
    },
    body: JSON.stringify(fields), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.error || "The knowledge request could not be completed.");
  }
  return response;
}

export function FigureViewer({ csrf, figure, admin = false }: { csrf: string; figure: KnowledgeFigure; admin?: boolean }) {
  const [url, setUrl] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pending.current?.abort();
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  async function show() {
    if (url) { setUrl(""); return; }
    const controller = new AbortController();
    pending.current = controller;
    setNotice("Loading figure…");
    try {
      const response = await knowledgeRequest(csrf, { operation: admin ? "admin_figure" : "figure", id: figure.id }, controller.signal);
      if (response.headers.get("content-type") !== "image/png") throw new Error();
      const blob = await response.blob();
      if (!controller.signal.aborted) { setUrl(URL.createObjectURL(blob)); setNotice(""); }
    } catch {
      if (!controller.signal.aborted) setNotice("Figure unavailable. Try again later.");
    }
  }

  return <figure className="knowledge-block">
    <figcaption>{figure.caption}{figure.page && ` · p. ${figure.page}`}</figcaption>
    <button type="button" className="button button-outline" aria-expanded={Boolean(url)}
      disabled={notice === "Loading figure…"} onClick={show}>{url ? "Hide figure" : "View figure"}</button>
    <span role="status">{notice}</span>
    {url && <Image src={url} alt={figure.caption} width={800} height={600} unoptimized className="knowledge-figure"
      onError={() => { setUrl(""); setNotice("This figure could not be displayed."); }} />}
  </figure>;
}

export function pages(start: number | null, end: number | null) {
  if (!start) return "";
  return end && end !== start ? ` · pp. ${start}–${end}` : ` · p. ${start}`;
}

const labels = {
  grounded: "Reviewed sources found", unsupported_device: "Unsupported device",
  insufficient_evidence: "Insufficient evidence", safety_stop: "Safety stop",
  unavailable: "Search unavailable", confirm_code: "Confirm the error code",
};

function Evidence({ result, csrf }: { result: KnowledgeResult; csrf: string }) {
  return <div className="knowledge-block" data-testid="knowledge-result">
    <div role={result.status === "safety_stop" ? "alert" : "status"}>
      <strong>{labels[result.status]}</strong>
      <p>{result.message}</p>
    </div>
    <p className="muted">{result.manufacturer} {result.model}</p>
    {result.status === "grounded" && result.citations.map(item => {
      const href = sourceLink(item.source_url);
      return <article className="knowledge-block" key={item.chunk_id}>
        <h3>{item.title} · {item.version}</h3>
        <p className="muted live-small">Verified · {item.risk} · {item.manufacturer} {item.model} · {item.section}{pages(item.page_start, item.page_end)}</p>
        {item.warning && <p className="auth-feedback"><strong>Safety</strong> · {item.warning}</p>}
        <details>
          <summary>Read reviewed excerpt</summary>
          <blockquote className="knowledge-text">{item.excerpt}</blockquote>
          <p className="muted live-small">Document {item.document_id} · Version {item.version_id} · Excerpt {item.chunk_id}</p>
          {href && <a className="live-text-link" target="_blank" rel="noopener noreferrer" href={href}>Open original source</a>}
          {item.figures.map(figure => <FigureViewer key={figure.id} csrf={csrf} figure={figure} />)}
        </details>
      </article>;
    })}
  </div>;
}

export function KnowledgePanel({ csrf, deviceId, manufacturer, model, language, speech, incoming, onManualInput }: {
  csrf: string; deviceId: string; manufacturer: string; model: string; language: LiveLanguage; speech: boolean; incoming: KnowledgeResult | null; onManualInput: () => void;
}) {
  const [result, setResult] = useState<KnowledgeResult | null>(incoming);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onManualInput();
    const fields = new FormData(event.currentTarget);
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setResult(null);
    setBusy(true);
    setNotice("Searching reviewed references…");
    try {
      const response = await knowledgeRequest(csrf, {
        operation: "search", device_id: deviceId, language,
        query: String(fields.get("query")).trim(), error_code: String(fields.get("error_code")).trim() || undefined,
      }, controller.signal);
      const next = decodeKnowledgeResult((await response.json()).data);
      if (controller.signal.aborted) return;
      setResult(next);
      setNotice("");
    } catch {
      if (!controller.signal.aborted) setNotice("Search unavailable. Please try again later.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="panel live-panel" aria-labelledby="knowledge-title">
    <h2 id="knowledge-title">Device references</h2>
    <p className="muted live-small">Search reviewed documents for this exact device. Keep personal details out of your question.</p>
    <form className="knowledge-block" onSubmit={search} onChange={() => {
      onManualInput();
      current.current?.abort();
      setBusy(false); setResult(null); setNotice("");
    }}>
      <div className="auth-field"><label htmlFor="knowledge-query">Device question</label>
        <input id="knowledge-query" name="query" required maxLength={512} pattern={String.raw`.*\S.*`} autoComplete="off" /></div>
      <div className="auth-field"><label htmlFor="knowledge-code">Confirmed error code (optional)</label>
        <input id="knowledge-code" name="error_code" maxLength={40} autoComplete="off" /></div>
      <button type="submit" className="button button-primary" disabled={busy}>Search references</button>
    </form>
    <p role="status">{notice}</p>
    {result && (result.status === "grounded" && (result.manufacturer !== manufacturer || result.model !== model)
      ? <p role="alert">The reviewed source does not match this registered device. Check its passport details.</p>
      : <Evidence result={result} csrf={csrf} />)}
    {!result && !notice && speech && <p className="muted">Waiting for a spoken question or text search.</p>}
  </section>;
}
