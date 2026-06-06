"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const navItems = [
  { href: "/", label: "Dashboard", icon: "📊" },
  { href: "/upload", label: "Upload Studio", icon: "🚀" },
  { href: "/tasks", label: "Task Monitor", icon: "📋" },
  { href: "/accounts", label: "Bot Accounts", icon: "🤖" },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="fixed left-0 top-0 h-full w-[260px] flex flex-col"
      style={{
        background: "linear-gradient(180deg, #0d0d14 0%, #12121a 100%)",
        borderRight: "1px solid var(--color-border-subtle)",
      }}
    >
      {/* Logo */}
      <div className="p-6 pb-2">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center text-xl"
            style={{ background: "linear-gradient(135deg, var(--color-primary), var(--color-accent))" }}
          >
            ⚡
          </div>
          <div>
            <h1 className="text-base font-bold" style={{ color: "var(--color-foreground)" }}>
              AI Affiliate
            </h1>
            <p className="text-[11px]" style={{ color: "var(--color-muted)" }}>
              Video Automator
            </p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4">
        <p className="text-[10px] font-semibold uppercase tracking-widest px-3 mb-3"
          style={{ color: "var(--color-muted)" }}
        >
          Menu
        </p>
        <ul className="space-y-1">
          {navItems.map((item) => {
            const isActive = pathname === item.href;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200"
                  style={{
                    background: isActive
                      ? "linear-gradient(135deg, rgba(108, 92, 231, 0.15), rgba(0, 206, 201, 0.05))"
                      : "transparent",
                    color: isActive ? "var(--color-primary-light)" : "var(--color-text-secondary)",
                    borderLeft: isActive ? "3px solid var(--color-primary)" : "3px solid transparent",
                  }}
                >
                  <span className="text-lg">{item.icon}</span>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Status Footer */}
      <div className="p-4 mx-3 mb-4 rounded-xl" style={{ background: "var(--color-surface)" }}>
        <div className="flex items-center gap-2 mb-2">
          <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
          <span className="text-xs font-medium" style={{ color: "var(--color-success)" }}>
            System Online
          </span>
        </div>
        <p className="text-[11px]" style={{ color: "var(--color-muted)" }}>
          Backend: localhost:3001
        </p>
      </div>
    </aside>
  );
}
