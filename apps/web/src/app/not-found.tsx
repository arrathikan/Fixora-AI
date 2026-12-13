import { ActionLink, PageHeading } from "../components/ui";

export default function NotFoundPage() {
  return (
    <div className="page-content">
      <PageHeading title="Page not found" description="This page is unavailable in the Fixora AI workspace." />
      <ActionLink href="/" variant="outline">Return home</ActionLink>
    </div>
  );
}
