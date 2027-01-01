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
    { color: "#14294a", media: "(prefers-color-scheme: light)" },
    { color: "#0b1422", media: "(prefers-color-scheme: dark)" }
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
