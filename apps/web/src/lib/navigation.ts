import {
  Headset, History, House, Info, LaptopMinimal, LayoutDashboard,
  ScanEye, ScanSearch, Settings, Video,
} from "lucide-react";
import { features, type Feature } from "@fixora/shared/features";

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
      { href: "/settings", label: "Settings", icon: Settings },
      { href: "/about", label: "About", icon: Info },
    ],
  },
];
