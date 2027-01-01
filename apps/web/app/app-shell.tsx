import Link from "next/link";
import { BrandMark } from "./brand";
import { Icon } from "./icons";
import { LogoutButton } from "./logout-button";

const navItems = [
  { href: "/dashboard", id: "dashboard", label: "Dashboard" },
  { href: "/workspaces", id: "workspaces", label: "Workspaces" },
  { href: "/settings/providers", id: "accounts", label: "Accounts" },
  { href: "/system/diagnostics", id: "diagnostics", label: "Diagnostics" }
] as const;

type AppShellProps = {
  active: (typeof navItems)[number]["id"];
  children: React.ReactNode;
};

export function AppShell({ active, children }: AppShellProps) {
  return (
    <>
      <header className="topbar">
        <Link className="brand" href="/dashboard">
          <BrandMark />
          Sandpilot
        </Link>
        <nav aria-label="Primary" className="topbar-nav">
          {navItems.map((item) => (
            <Link
              aria-current={active === item.id ? "page" : undefined}
              href={item.href}
              key={item.id}
            >
              <Icon name={item.id} />
              {item.label}
            </Link>
          ))}
        </nav>
        <LogoutButton />
      </header>
      <main className="page">{children}</main>
    </>
  );
}
