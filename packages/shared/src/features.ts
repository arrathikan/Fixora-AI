export const features = {
  "live-repair": {
    title: "Live Repair",
    action: "Start Live Repair",
    summary: "Follow reviewed steps with real-time camera and voice guidance.",
    emptyTitle: "Live sessions are planned",
    emptyText: "This preview has no active repair session. Camera and voice guidance will arrive with reviewed procedures.",
  },
  "ai-diagnosis": {
    title: "AI Diagnosis",
    action: "Diagnose a Device",
    summary: "Use device symptoms and model-specific guidance to identify the next check.",
    emptyTitle: "Device diagnosis is planned",
    emptyText: "Analysis will be available when supported models and their evidence criteria are reviewed.",
  },
  "visual-guide": {
    title: "Visual Guide",
    action: "Visual Repair Guide",
    summary: "Find the right component with pointers and labels on the device view.",
    emptyTitle: "Visual guides are planned",
    emptyText: "Reviewed guides will appear here after the first supported procedures are published.",
  },
  "my-devices": {
    title: "My Devices",
    action: "My Devices",
    summary: "Keep model details and maintenance records together in a device passport.",
    emptyTitle: "No device records",
    emptyText: "Register your first device to create its private digital passport.",
  },
  "repair-history": {
    title: "Repair History",
    action: "Repair History",
    summary: "Review completed steps, observable evidence, and unresolved checks.",
    emptyTitle: "No repair history",
    emptyText: "Guided session summaries will appear when repair workflows are available. Your own maintenance and repair notes are in My Devices.",
  },
  "technician-support": {
    title: "Technician Support",
    action: "Technician Support",
    summary: "Get referred to a qualified professional when a repair needs specialist help.",
    emptyTitle: "Technician referrals are planned",
    emptyText: "Contact the manufacturer or a qualified professional for hazardous work or a device outside the supported scope.",
  },
} as const;

export type Feature = keyof typeof features;
