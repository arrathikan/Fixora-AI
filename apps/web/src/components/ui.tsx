import Link from "next/link";
import { ArrowRight, ArrowUpRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function PageHeading({ title, description }: { title: string; description: string }) {
  return (
    <header className="page-heading">
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  );
}

export function ActionLink({ href, children, variant = "primary" }: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "hero" | "hero-secondary" | "outline";
}) {
  return <Link className={`button button-${variant}`} href={href}>{children}</Link>;
}

export function FeatureCard({ href, title, description, icon: Icon }: {
  href: string;
  title: string;
  description: string;
  icon: LucideIcon;
}) {
  return (
    <article className="feature-card">
      <Link href={href}>
        <div className="feature-card-top">
          <span className="icon-tile"><Icon size={21} aria-hidden="true" /></span>
          <ArrowUpRight size={18} className="feature-arrow" aria-hidden="true" />
        </div>
        <h3>{title}</h3>
        <p>{description}</p>
      </Link>
    </article>
  );
}

export function EmptyState({ icon: Icon, title, description }: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <section className="panel empty-state">
      <span className="icon-tile"><Icon size={24} aria-hidden="true" /></span>
      <p className="badge">Planned</p>
      <h2>{title}</h2>
      <p className="muted">{description}</p>
      <ActionLink href="/dashboard" variant="outline">Return to dashboard <ArrowRight aria-hidden="true" size={17} /></ActionLink>
    </section>
  );
}
