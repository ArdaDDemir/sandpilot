"use client";

import Link from "next/link";
import { useState } from "react";

type AppNavProps = {
  active: "dashboard" | "workspaces" | "providers" | "diagnostics";
  children?: React.ReactNode;
};

type NavItem = {
  href: string;
  icon: "dashboard" | "workspaces" | "providers" | "diagnostics";
  id: AppNavProps["active"];
  label: string;
};

const navItems: NavItem[] = [
  { href: "/dashboard", icon: "dashboard", id: "dashboard", label: "Dashboard" },
  { href: "/workspaces", icon: "workspaces", id: "workspaces", label: "Workspaces" },
  { href: "/settings/providers", icon: "providers", id: "providers", label: "Providers" },
  { href: "/system/diagnostics", icon: "diagnostics", id: "diagnostics", label: "Diagnostics" }
];

export function AppNav({ active, children }: AppNavProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <nav
      aria-label="Primary"
      className={isOpen ? "header-actions menu-open" : "header-actions"}
    >
      <button
        aria-controls="primary-navigation"
        aria-expanded={isOpen}
        className="mobile-menu-button"
        onClick={() => setIsOpen((current) => !current)}
        type="button"
      >
        <span className="hamburger-lines" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        Menu
      </button>

      <div className="nav-list" id="primary-navigation">
        {navItems.map((item) => (
          <Link
            aria-current={active === item.id ? "page" : undefined}
            className={active === item.id ? "nav-link active" : "nav-link"}
            href={item.href}
            key={item.id}
            onClick={() => setIsOpen(false)}
          >
            <NavIcon name={item.icon} />
            <span>{item.label}</span>
          </Link>
        ))}
        {children}
      </div>
    </nav>
  );
}

function NavIcon({ name }: { name: NavItem["icon"] }) {
  if (name === "dashboard") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h5A1.5 1.5 0 0 1 12 5.5v5a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 4 10.5v-5Zm8 8a1.5 1.5 0 0 1 1.5-1.5h5a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5h-5a1.5 1.5 0 0 1-1.5-1.5v-5ZM14 4h4.5A1.5 1.5 0 0 1 20 5.5V10h-6V4ZM4 14h6v6H5.5A1.5 1.5 0 0 1 4 18.5V14Z" />
      </svg>
    );
  }

  if (name === "workspaces") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M5.25 5h13.5A2.25 2.25 0 0 1 21 7.25v7.5A2.25 2.25 0 0 1 18.75 17H14v2h2.25a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1 0-1.5H10v-2H5.25A2.25 2.25 0 0 1 3 14.75v-7.5A2.25 2.25 0 0 1 5.25 5Zm0 1.5a.75.75 0 0 0-.75.75v7.5c0 .414.336.75.75.75h13.5a.75.75 0 0 0 .75-.75v-7.5a.75.75 0 0 0-.75-.75H5.25Z" />
      </svg>
    );
  }

  if (name === "providers") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M12 3.25 19.5 7.5v8.95L12 20.75l-7.5-4.3V7.5L12 3.25Zm0 1.74L6.4 8.16 12 11.35l5.6-3.19L12 4.99Zm-6 4.47v6.12l5.25 3v-6.12L6 9.46Zm6.75 9.12 5.25-3V9.46l-5.25 3v6.12Z" />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M12 2.75 20.25 7.5v9L12 21.25 3.75 16.5v-9L12 2.75Zm0 1.73L5.25 8.37v7.26L12 19.52l6.75-3.89V8.37L12 4.48Zm0 3.02a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm0 1.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" />
    </svg>
  );
}
