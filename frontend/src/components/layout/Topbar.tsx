"use client";

export function Topbar({ onMenu }: { onMenu: () => void }) {
  return (
    <header className="h-16 border-b border-[var(--color-border)] bg-white/80 backdrop-blur sticky top-0 z-20">
      <div className="h-full px-4 md:px-6 flex items-center justify-between">
        <div className="hidden md:block">
          <p className="text-sm font-semibold">Operations Dashboard</p>
          <p className="text-xs" style={{ color: "var(--color-text-secondary)" }}>AI Video Affiliate Automator</p>
        </div>
        <span className="text-xs px-2 py-1 rounded-full" style={{ background: "#e8f9f4", color: "#0a8f6c" }}>Backend Online</span>
      </div>
    </header>
  );
}
