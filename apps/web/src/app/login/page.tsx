import { KeyRound } from "lucide-react";
import type { Metadata } from "next";
import { PageHeading } from "../../components/ui";
import { safeReturnPath } from "../../lib/auth/policy";

export const metadata: Metadata = { title: "Sign in" };

const feedback: Record<string, string> = {
  expired: "Your session has expired. Please sign in to continue.",
  authentication: "Sign-in could not be completed. Please try again.",
  unavailable: "Authentication or your profile service is temporarily unavailable. Please try again.",
  forbidden: "Your account is unable to access the workspace. Verify your email or contact support if this continues.",
  logout: "Your Fixora session ended. The identity provider could not confirm sign-out.",
};

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ returnTo?: string | string[]; reason?: string | string[] }>;
}) {
  const { returnTo, reason } = await searchParams;
  const target = safeReturnPath(returnTo);
  const message = typeof reason === "string" && Object.hasOwn(feedback, reason) ? feedback[reason] : undefined;

  return (
    <div className="page-content">
      <PageHeading title="Sign in to Fixora AI" description="Access your profile and repair workspace with a Fixora account." />
      <section className="panel auth-panel">
        <span className="icon-tile"><KeyRound size={22} aria-hidden="true" /></span>
        <h2 className="text-xl font-bold">Continue with your account</h2>
        <p className="muted">Sign in through Fixora&apos;s secure identity service. You can also create an account or recover your password there.</p>
        {message && <p role="alert" className="auth-feedback">{message}</p>}
        <div className="auth-actions">
          <form action="/api/auth/login" method="post">
            <input type="hidden" name="returnTo" value={target} />
            <button className="button button-primary" type="submit" name="intent" value="login">Sign in</button>
          </form>
          <form action="/api/auth/login" method="post">
            <input type="hidden" name="returnTo" value={target} />
            <button className="button button-outline" type="submit" name="intent" value="register">Register</button>
          </form>
          <form action="/api/auth/login" method="post">
            <input type="hidden" name="returnTo" value={target} />
            <button className="button button-outline" type="submit" name="intent" value="reset">Forgot password</button>
          </form>
        </div>
      </section>
    </div>
  );
}
