"use client";

import { ChevronRight, LogOut, Menu, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { visibleNavigation } from "../lib/navigation";
import type { Role } from "../lib/auth/policy";
import { BackendIndicator } from "./backend";

type ShellViewer = { signedIn: boolean; displayName?: string; roles: Role[]; csrf: string | null };

export function AppShell({ children, viewer }: { children: ReactNode; viewer: ShellViewer }) {
  const navigation = visibleNavigation(viewer.signedIn, viewer.roles);
  const pathname = usePathname();
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const open = expandedPath === pathname;
  const menuButton = useRef<HTMLButtonElement>(null);
  const group = navigation.find((section) => section.items.some((item) => pathname === item.href));
  const active = group?.items.find((item) => pathname === item.href);

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <div className="app-shell">
        <aside className="sidebar">
          <div className="sidebar-header">
            <Link href="/" className="wordmark" onClick={() => setExpandedPath(null)}>
              <span className="brand-icon"><ShieldCheck size={22} aria-hidden="true" /></span>
              <span>Fixora <span className="wordmark-ai">AI</span></span>
            </Link>
            <button
              className="menu-button"
              type="button"
              aria-expanded={open}
              aria-controls="primary-links"
              onClick={() => setExpandedPath(open ? null : pathname)}
              ref={menuButton}
            >
              {open ? <X aria-hidden="true" size={20} /> : <Menu aria-hidden="true" size={20} />}
              Menu
            </button>
          </div>

          <nav
            id="primary-links"
            className="primary-nav"
            aria-label="Primary"
            data-open={open}
            onKeyDown={(event) => {
              if (event.key === "Escape" && open) {
                setExpandedPath(null);
                menuButton.current?.focus();
              }
            }}
          >
            {navigation.map(({ label, items }) => (
              <div className="nav-group" key={label}>
                <p className="nav-label">{label}</p>
                <ul>
                  {items.map(({ href, icon: Icon, label: linkLabel }) => (
                    <li key={href}>
                      <Link
                        className="nav-link"
                        href={href}
                        onClick={() => setExpandedPath(null)}
                        aria-current={pathname === href ? "page" : undefined}
                      >
                        <Icon size={18} aria-hidden="true" />
                        <span>{linkLabel}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </aside>
        <div className="workspace">
          <header className="topbar">
            <p className="breadcrumb">
              <span>{group?.label ?? "Workspace"}</span>
              <ChevronRight size={14} aria-hidden="true" />
              <strong>{active?.label ?? "Fixora AI"}</strong>
            </p>
            <div className="topbar-actions">
              <BackendIndicator />
              {viewer.signedIn && <Link className="auth-name" href="/profile">{viewer.displayName}</Link>}
              {viewer.csrf ? (
                <form action="/api/auth/logout" method="post">
                  <input type="hidden" name="csrf" value={viewer.csrf} />
                  <button className="button button-outline" type="submit">
                    <LogOut size={16} aria-hidden="true" /> Sign out
                  </button>
                </form>
              ) : <Link className="button button-primary" href="/login">Sign in</Link>}
            </div>
          </header>
          <main id="main-content" tabIndex={-1} className="workspace-main">
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
