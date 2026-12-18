import type { Metadata } from "next";
import { UserRound } from "lucide-react";
import { PageHeading } from "../../components/ui";
import { requireProfile } from "../../lib/auth/server";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage({ searchParams }: {
  searchParams: Promise<{ result?: string | string[] }>;
}) {
  const { profile, csrf } = await requireProfile("/profile");
  const { result } = await searchParams;
  const saved = result === "saved";
  const message = saved ? "Profile saved." :
    result === "validation" ? "Enter a display name and select a supported language." :
      result === "unavailable" ? "The profile could not be saved. Please try again." : undefined;

  return (
    <div className="page-content">
      <PageHeading title="Profile" description="Manage your Fixora account preferences." />
      <section className="panel auth-panel">
        <span className="icon-tile"><UserRound size={22} aria-hidden="true" /></span>
        <dl className="profile-details">
          <dt>Email address</dt><dd>{profile.email}</dd>
          <dt>Account roles</dt><dd>{profile.roles.join(", ")}</dd>
        </dl>
        <form action="/api/profile" method="post" className="stack w-full">
          <input type="hidden" name="csrf" value={csrf} />
          <div className="auth-field">
            <label htmlFor="display-name">Display name</label>
            <input id="display-name" name="display_name" autoComplete="name" maxLength={120} defaultValue={profile.display_name} required />
          </div>
          <div className="auth-field">
            <label htmlFor="preferred-language">Preferred language</label>
            <select id="preferred-language" name="preferred_language" defaultValue={profile.preferred_language} required>
              <option value="en">English</option>
              <option value="ta">Tamil (தமிழ்)</option>
              <option value="si">Sinhala (සිංහල)</option>
            </select>
          </div>
          {message && <p className={saved ? "auth-feedback auth-feedback-success" : "auth-feedback"} role={saved ? "status" : "alert"}>{message}</p>}
          <button className="button button-primary justify-self-start" type="submit">Save profile</button>
        </form>
      </section>
    </div>
  );
}
