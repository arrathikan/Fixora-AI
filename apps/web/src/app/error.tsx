"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <section className="panel route-status">
      <h1>The workspace could not load</h1>
      <p className="muted">Try loading this page again.</p>
      <button type="button" className="button button-primary" onClick={reset}>Try again</button>
    </section>
  );
}
