"use client";

import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api";
import { formatBytes } from "@/lib/format";


interface Task {
  id: string;
  status: string;
  currentStep?: string | null;
  errorType?: string | null;
  errorMessage?: string | null;
  prompt: string;
  assignedAccount?: { email: string } | null;
  createdAt: string;
}

interface Account {
  id: string;
  email: string;
  limitSisa: number;
  statusAktif: boolean;
  sessionStatus: string;
  _count: { tasks: number };
}

interface StorageStats {
  uploads: { files: number; bytes: number };
  results: { files: number; bytes: number };
  debug: { files: number; bytes: number };
  totalBytes: number;
}

interface CleanupPreview {
  uploads: { files: number; bytes: number };
  results: { files: number; bytes: number };
  debug: { files: number; bytes: number };
  totalBytes: number;
}

export default function DashboardPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [storage, setStorage] = useState<StorageStats | null>(null);
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreview | null>(null);
  const [cleaning, setCleaning] = useState(false);

  const fetchData = async () => {
    try {
      const [tasksRes, accountsRes] = await Promise.all([
        fetch(`${API_URL}/api/tasks`),
        fetch(`${API_URL}/api/accounts`),
      ]);
      if (tasksRes.ok) setTasks(await tasksRes.json());
      if (accountsRes.ok) setAccounts(await accountsRes.json());
      const storageRes = await fetch(`${API_URL}/api/storage/stats`);
      if (storageRes.ok) setStorage(await storageRes.json());
    } catch (err) {
      console.error("Failed to fetch data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initialTimer = setTimeout(() => {
      fetchData();
    }, 0);
    const interval = setInterval(fetchData, 5000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, []);

  const stats = {
    totalTasks: tasks.length,
    pending: tasks.filter((t) => t.status === "Pending").length,
    processing: tasks.filter((t) => t.status === "Processing").length,
    done: tasks.filter((t) => t.status === "Done").length,
    error: tasks.filter((t) => t.status === "Error").length,
    limit: tasks.filter((t) => t.status === "Limit").length,
    totalAccounts: accounts.length,
    activeAccounts: accounts.filter((a) => a.statusAktif && a.limitSisa > 0).length,
    sessionValid: accounts.filter((a) => a.sessionStatus === "Valid").length,
    loginRequired: accounts.filter((a) => a.sessionStatus === "LoginRequired").length,
    totalLimitRemaining: accounts.reduce((sum, a) => sum + a.limitSisa, 0),
  };

  if (loading) {
    return <div className="flex items-center justify-center h-[60vh]"><p>Loading dashboard...</p></div>;
  }

  const recentErrors = tasks.filter((t) => t.status === "Error" || t.status === "Limit").slice(0, 5);

  async function runCleanupPreview() {
    const res = await fetch(`${API_URL}/api/storage/cleanup-preview?uploadsDays=3&resultsDays=14&debugDays=7`);
    if (res.ok) setCleanupPreview(await res.json());
  }

  async function runCleanup() {
    setCleaning(true);
    try {
      await fetch(`${API_URL}/api/storage/cleanup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadsDays: 3, resultsDays: 14, debugDays: 7, includeUploads: true, includeResults: true, includeDebug: true }),
      });
      await fetchData();
      await runCleanupPreview();
    } finally {
      setCleaning(false);
    }
  }

  return (
    <div className="max-w-6xl animate-fade-in">
      <div className="mb-8">
        <h1 className="text-2xl font-bold mb-1">Dashboard</h1>
        <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
          Workflow and observability overview for automation tasks.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard icon="tasks" iconClass="stat-icon-purple" label="Total Tasks" value={stats.totalTasks} />
        <StatCard icon="done" iconClass="stat-icon-green" label="Completed" value={stats.done} />
        <StatCard icon="processing" iconClass="stat-icon-orange" label="Processing" value={stats.processing} />
        <StatCard icon="error" iconClass="stat-icon-purple" label="Errors + Limit" value={stats.error + stats.limit} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8">
        <div className="app-card p-6">
          <h2 className="text-base font-semibold mb-3">Account Readiness</h2>
          <div className="space-y-2 text-sm" style={{ color: "var(--color-text-secondary)" }}>
            <p>Total accounts: <strong>{stats.totalAccounts}</strong></p>
            <p>Active with limit: <strong>{stats.activeAccounts}</strong></p>
            <p>Valid sessions: <strong>{stats.sessionValid}</strong></p>
            <p>Login required: <strong style={{ color: "var(--color-danger)" }}>{stats.loginRequired}</strong></p>
            <p>Render quota left today: <strong>{stats.totalLimitRemaining}</strong></p>
          </div>
        </div>

        <div className="app-card p-6">
          <h2 className="text-base font-semibold mb-3">Queue Health</h2>
          <div className="space-y-2 text-sm" style={{ color: "var(--color-text-secondary)" }}>
            <p>Pending: <strong>{stats.pending}</strong></p>
            <p>Processing: <strong>{stats.processing}</strong></p>
            <p>Done: <strong>{stats.done}</strong></p>
            <p>Error: <strong>{stats.error}</strong></p>
            <p>Limit reached: <strong>{stats.limit}</strong></p>
          </div>
        </div>
      </div>

      <div className="app-card p-6">
        <h2 className="text-base font-semibold mb-4">Recent Failures</h2>
        {recentErrors.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--color-muted)" }}>No recent failures.</p>
        ) : (
          <div className="space-y-2">
            {recentErrors.map((task) => (
              <div key={task.id} className="p-3 rounded-xl" style={{ background: "var(--color-surface)" }}>
                <p className="text-sm font-medium">{task.errorType || task.status}</p>
                <p className="text-xs" style={{ color: "var(--color-muted)" }}>
                  {task.assignedAccount?.email || "Unassigned"} · {task.currentStep || "-"} · {new Date(task.createdAt).toLocaleString("id-ID")}
                </p>
                <p className="text-xs" style={{ color: "var(--color-danger)" }}>
                  {task.errorMessage?.slice(0, 140) || "No detail"}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="app-card p-6 mb-8">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold">Storage Management</h2>
          <div className="flex gap-2">
            <button className="btn-secondary text-xs" onClick={runCleanupPreview}>Preview Cleanup</button>
            <button className="btn-primary text-xs" onClick={runCleanup} disabled={cleaning}>{cleaning ? "Cleaning..." : "Run Cleanup"}</button>
          </div>
        </div>

        {storage && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs mb-4" style={{ color: "var(--color-text-secondary)" }}>
            <div>Uploads: <strong>{storage.uploads.files} files</strong> · {formatBytes(storage.uploads.bytes)}</div>
            <div>Results: <strong>{storage.results.files} files</strong> · {formatBytes(storage.results.bytes)}</div>
            <div>Debug: <strong>{storage.debug.files} files</strong> · {formatBytes(storage.debug.bytes)}</div>
            <div>Total: <strong>{formatBytes(storage.totalBytes)}</strong></div>
          </div>
        )}

        {cleanupPreview && (
          <div className="text-xs" style={{ color: "var(--color-muted)" }}>
            Preview delete: uploads {cleanupPreview.uploads.files} file(s), results {cleanupPreview.results.files} file(s), debug {cleanupPreview.debug.files} file(s), total {formatBytes(cleanupPreview.totalBytes)}.
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ icon, iconClass, label, value }: { icon: "tasks" | "done" | "processing" | "error"; iconClass: string; label: string; value: string | number }) {
  const icons = {
    tasks: "M4 5h16M4 12h16M4 19h10",
    done: "M5 13l4 4L19 7",
    processing: "M12 6v6l4 2",
    error: "M12 8v5m0 3h.01M10.3 3.86l-8 14A1 1 0 003.2 19h17.6a1 1 0 00.87-1.5l-8-14a1 1 0 00-1.74 0z",
  } as const;
  return (
    <div className="app-card p-5 animate-slide-in">
      <div className="flex items-center gap-4">
        <div className={`stat-icon ${iconClass}`}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d={icons[icon]} />
          </svg>
        </div>
        <div>
          <p className="text-2xl font-bold">{value}</p>
          <p className="text-xs" style={{ color: "var(--color-text-secondary)" }}>{label}</p>
        </div>
      </div>
    </div>
  );
}
