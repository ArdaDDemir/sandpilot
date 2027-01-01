import type { Metadata, Viewport } from "next";
import "@fontsource/b612/400.css";
import "@fontsource/b612/700.css";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";

export const metadata: Metadata = {
  title: { default: "Sandpilot", template: "%s | Sandpilot" },
  description: "Self-hosted workspaces for coding agents",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Sandpilot" }
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { color: "#ffffff", media: "(prefers-color-scheme: light)" },
    { color: "#1a2536", media: "(prefers-color-scheme: dark)" }
  ]
};

type RootLayoutProps = {
  children: React.ReactNode;
};

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
