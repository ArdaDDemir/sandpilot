import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    background_color: "#121b29",
    description: "Self-hosted workspaces for coding agents",
    display: "standalone",
    icons: [
      { sizes: "192x192", src: "/icons/icon-192.png", type: "image/png" },
      { sizes: "512x512", src: "/icons/icon-512.png", type: "image/png" },
      {
        purpose: "maskable",
        sizes: "512x512",
        src: "/icons/icon-maskable-512.png",
        type: "image/png"
      }
    ],
    id: "/",
    name: "Sandpilot",
    scope: "/",
    short_name: "Sandpilot",
    start_url: "/workspaces",
    theme_color: "#14294a"
  };
}
