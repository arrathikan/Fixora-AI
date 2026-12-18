import {
  Headset, History, House, Info, LaptopMinimal, LayoutDashboard,
  ScanEye, ScanSearch, Settings, Video, UserRound, ShieldCheck, LogIn,
} from "lucide-react";
import { features, type Feature } from "@fixora/shared/features";
import { canShowNavigationItem, type Role } from "./auth/policy.ts";

export const featureIcons = {
  "live-repair": Video,
  "ai-diagnosis": ScanSearch,
  "visual-guide": ScanEye,
  "my-devices": LaptopMinimal,
  "repair-history": History,
  "technician-support": Headset,
};

const featureLink = (feature: Feature) => ({
  href: `/${feature}`,
  label: features[feature].title,
  icon: featureIcons[feature],
});

export const navigation = [
  {
    label: "Workspace",
    items: [
      { href: "/", label: "Home", icon: House },
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      featureLink("live-repair"),
      featureLink("ai-diagnosis"),
      featureLink("visual-guide"),
    ],
  },
  {
    label: "Device care",
    items: [featureLink("my-devices"), featureLink("repair-history"), featureLink("technician-support")],
  },
  {
    label: "Application",
    items: [
      { href: "/profile", label: "Profile", icon: UserRound },
      { href: "/admin", label: "Administrator", icon: ShieldCheck },
      { href: "/settings", label: "Settings", icon: Settings },
      { href: "/login", label: "Sign in", icon: LogIn },
      { href: "/about", label: "About", icon: Info },
    ],
  },
];

export function visibleNavigation(signedIn: boolean, effectiveRoles: readonly Role[]) {
  return navigation.map((group) => ({
    ...group,
    items: group.items.filter((item) => canShowNavigationItem(item, signedIn, effectiveRoles)),
  })).filter((group) => group.items.length > 0);
}
