export const roles = ["user", "technician", "supplier", "admin"] as const;
export type Role = (typeof roles)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && roles.some((role) => role === value);
}

export const workspacePaths = [
  "/dashboard",
  "/live-repair",
  "/ai-diagnosis",
  "/visual-guide",
  "/my-devices",
  "/repair-history",
  "/technician-support",
  "/settings",
  "/profile",
  "/admin",
];

export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string" || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) {
    return "/dashboard";
  }
  if (value === "/" || workspacePaths.includes(value) || /^\/my-devices\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return value;
  return "/dashboard";
}

export type NavigationItem = { href: string };

export function canShowNavigationItem(item: NavigationItem, signedIn: boolean, effectiveRoles: readonly Role[]): boolean {
  if (item.href === "/admin") return signedIn && effectiveRoles.includes("admin");
  if (item.href === "/login") return !signedIn;
  if (workspacePaths.includes(item.href)) return signedIn;
  return true;
}

export function exactOrigin(requestOrigin: string | null, expectedOrigin: string): boolean {
  return requestOrigin === expectedOrigin;
}
