"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const navItems = [
  { href: "/", label: "Dashboard" },
  { href: "/upload", label: "Upload Studio" },
  { href: "/tasks", label: "Task Monitor" },
  { href: "/accounts", label: "Bot Accounts" },
  { href: "/storage", label: "Storage" },
];

export function Sidebar({ mobile = false, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <aside className={mobile ? "w-full" : "hidden md:flex md:w-64 md:fixed md:left-0 md:top-0 md:h-full md:flex-col"} style={{ background: "#1D2440" }}>
      <div className="p-5 border-b border-[#2d385f]">
        <p className="text-white text-sm font-bold">AI Affiliate</p>
        <p className="text-[#9eaed6] text-xs">Video Automator</p>
      </div>
      <nav className="p-3 space-y-1">
        {navItems.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className="block rounded-lg px-3 py-2 text-sm"
              style={{
                background: active ? "rgba(88, 103, 255, 0.18)" : "transparent",
                color: active ? "#ffffff" : "#c8d3f1",
              }}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
