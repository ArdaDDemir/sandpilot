import type { Metadata } from "next";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";

export const metadata: Metadata = {
  title: "Sandpilot",
  description: "Self-hosted agent cloud for coding agents"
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
