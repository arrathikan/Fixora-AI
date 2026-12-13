import Image from "next/image";
import { ArrowRight, ListChecks, ScanEye, ScanSearch, Video } from "lucide-react";
import hero from "../../public/repair-workbench.jpg";
import { ActionLink, FeatureCard } from "../components/ui";

const capabilities = [
  {
    href: "/visual-guide",
    title: "Visual guidance",
    description: "Identify components with on-screen highlights and model-specific context.",
    icon: ScanEye,
  },
  {
    href: "/ai-diagnosis",
    title: "Device diagnosis",
    description: "Narrow down likely causes using symptoms, device details, and approved sources.",
    icon: ScanSearch,
  },
  {
    href: "/live-repair",
    title: "Step verification",
    description: "Check visible results before advancing to the next supported repair step.",
    icon: ListChecks,
  },
];

export default function HomePage() {
  return (
    <div className="page-content">
      <section className="hero" aria-labelledby="home-title">
        <div className="hero-image" aria-hidden="true">
          <Image src={hero} alt="" fill preload sizes="(max-width: 900px) 100vw, 50vw" />
        </div>
        <div className="hero-content">
          <p className="hero-badge"><span /> Development preview</p>
          <h1 id="home-title">Repair smarter.<br /><span>See the next step.</span></h1>
          <p className="hero-description">
            Fixora AI is building a repair copilot that can explain what you see, guide supported
            troubleshooting, and help confirm what changed.
          </p>
          <div className="hero-actions">
            <ActionLink href="/live-repair" variant="hero"><Video size={19} aria-hidden="true" /> Start Live Repair</ActionLink>
            <ActionLink href="/dashboard" variant="hero-secondary">Open Dashboard <ArrowRight size={17} aria-hidden="true" /></ActionLink>
          </div>
        </div>
      </section>

      <section className="feature-section" aria-labelledby="capabilities">
        <header className="section-heading">
          <h2 id="capabilities">A better view of every repair</h2>
          <p>Planned capabilities for supported devices and low-risk tasks.</p>
        </header>
        <div className="feature-grid">
          {capabilities.map((capability) => <FeatureCard key={capability.title} {...capability} />)}
        </div>
      </section>
    </div>
  );
}
