import type { Metadata } from "next";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { ActionLink, PageHeading } from "../../components/ui";

export const metadata: Metadata = { title: "About" };

export default function AboutPage() {
  return (
    <div className="page-content">
      <PageHeading title="About Fixora AI" description="A repair copilot in development for supported consumer devices." />
      <section className="panel info-panel">
        <span className="icon-tile"><ShieldCheck size={22} aria-hidden="true" /></span>
        <h2>Designed for supported, low-risk tasks</h2>
        <p className="muted">Fixora AI plans to use manufacturer guidance, step-by-step instructions, and observable evidence. Hazardous work needs a qualified professional.</p>
        <h2>Application preview</h2>
        <p className="muted">This release includes navigation, appearance settings, and a live API health check. Repair workflows, capture, and device records are planned.</p>
        <ActionLink href="/dashboard" variant="outline">Open dashboard <ArrowRight size={16} aria-hidden="true" /></ActionLink>
      </section>
    </div>
  );
}
