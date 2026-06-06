"use client";

import { useEffect, useMemo, useState } from "react";
import { API_URL } from "@/lib/api";


type TaskStatus = "Pending" | "Processing" | "Done" | "Error" | "Limit";

interface TaskEvent {
  id: string;
  level: "info" | "warning" | "error";
  step?: string | null;
  message: string;
  createdAt: string;
}

interface Task {
  id: string;
  status: TaskStatus;
  currentStep?: string | null;
  errorType?: string | null;
  errorMessage?: string | null;
  errorScreenshotPath?: string | null;
  masterVideoPath: string;
  imagePath: string;
  prompt: string;
  resultVideoPath?: string | null;
  inputFilesCleanedAt?: string | null;
  resultFileCleanedAt?: string | null;
  debugFilesCleanedAt?: string | null;
  retryCount: number;
  batchId?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  lastHeartbeatAt?: string | null;
  assignedAccount?: { email: string } | null;
  createdAt: string;
  updatedAt: string;
  events?: TaskEvent[];
}

interface AccountLite {
  statusAktif: boolean;
  limitSisa: number;
}

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [accounts, setAccounts] = useState<AccountLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>("All");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [resettingStuck, setResettingStuck] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    fetchTasks();
    fetchAccounts();
    const interval = setInterval(() => {
      fetchTasks();
      fetchAccounts();
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  async function fetchTasks() {
    try {
      const res = await fetch(`${API_URL}/api/tasks`);
      if (res.ok) setTasks(await res.json());
    } catch (err) {
      console.error("Failed to fetch tasks:", err);
    } finally {
      setLoading(false);
    }
  }

  async function fetchAccounts() {
    try {
      const res = await fetch(`${API_URL}/api/accounts`);
      if (res.ok) setAccounts(await res.json());
    } catch (err) {
      console.error("Failed to fetch accounts:", err);
    }
  }

  async function fetchTaskDetail(id: string) {
    setDetailLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/tasks/${id}`);
      if (res.ok) {
        setSelectedTask(await res.json());
      }
    } catch (err) {
      console.error("Failed to fetch task detail:", err);
    } finally {
      setDetailLoading(false);
    }
  }

  async function clearAllTasks() {
    if (!confirm("Are you sure you want to clear ALL tasks and queues? This cannot be undone.")) return;
    const deleteFilesToo = confirm("Also delete eligible upload/result/debug files now?");

    try {
      const res = await fetch(`${API_URL}/api/tasks?deleteFiles=${deleteFilesToo ? "true" : "false"}`, { method: "DELETE" });
      if (res.ok) {
        setTasks([]);
        setSelectedTask(null);
      }
    } catch (err) {
      console.error("Failed to clear tasks:", err);
    }
  }

  async function resetStuckTasks() {
    setResettingStuck(true);
    setBanner(null);
    try {
      const res = await fetch(`${API_URL}/api/tasks/reset-stuck`, { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        setBanner(data.message || `Reset ${data.resetCount || 0} stuck task(s).`);
        fetchTasks();
      } else {
        setBanner(data.error || "Failed to reset stuck tasks.");
      }
    } catch {
      setBanner("Failed to reset stuck tasks.");
    } finally {
      setResettingStuck(false);
    }
  }

  async function retryTask(id: string) {
    setRetryingId(id);
    try {
      const res = await fetch(`${API_URL}/api/tasks/${id}/retry`, { method: "POST" });
      if (res.ok) {
        await fetchTasks();
        if (selectedTask?.id === id) await fetchTaskDetail(id);
      } else {
        const data = await res.json();
        alert(data.error || "Failed to retry task");
      }
    } catch (err) {
      console.error("Failed to retry task:", err);
      alert("Error retrying task");
    } finally {
      setRetryingId(null);
    }
  }

  const hasAvailableAccounts = accounts.some((a) => a.statusAktif && a.limitSisa > 0);

  const filteredTasks = filter === "All" ? tasks : tasks.filter((t) => t.status === filter);
  const filters = ["All", "Pending", "Processing", "Done", "Error", "Limit"];

  const stuckCount = useMemo(() => {
    const threshold = Date.now() - 15 * 60 * 1000;
    return tasks.filter((t) => t.status === "Processing" && t.lastHeartbeatAt && new Date(t.lastHeartbeatAt).getTime() < threshold).length;
  }, [tasks]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
          <div className="text-center animate-fade-in">
          <p className="text-sm font-medium mb-1">Task Monitor</p>
          <p style={{ color: "var(--color-muted)" }}>Loading tasks...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl animate-fade-in">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold mb-1">Task Monitor</h1>
          <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
            Track progress, current step, and error diagnostics for every task.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
          <span className="text-xs" style={{ color: "var(--color-muted)" }}>Live · Auto-refresh 5s</span>
        </div>
      </div>

      {banner && (
        <div className="app-card p-3 mb-4 text-xs" style={{ color: "var(--color-text-secondary)" }}>{banner}</div>
      )}

      <div className="flex items-center justify-between mb-6 gap-2 flex-wrap">
        <div className="flex gap-2 flex-wrap">
          {filters.map((f) => {
            const count = f === "All" ? tasks.length : tasks.filter((t) => t.status === f).length;
            return (
              <button
                key={f}
                className="px-4 py-2 rounded-xl text-xs font-semibold transition-all"
                style={{
                  background: filter === f
                    ? "linear-gradient(135deg, var(--color-primary), var(--color-primary-dark))"
                    : "var(--color-surface)",
                  color: filter === f ? "white" : "var(--color-text-secondary)",
                  border: `1px solid ${filter === f ? "transparent" : "var(--color-border)"}`,
                }}
                onClick={() => setFilter(f)}
              >
                {f} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex gap-2">
          <button
            onClick={resetStuckTasks}
            disabled={resettingStuck}
            className="px-4 py-2 rounded-xl text-xs font-semibold transition-all"
            style={{ background: "rgba(250, 177, 160, 0.15)", color: "var(--color-warning)" }}
          >
            {resettingStuck ? "Resetting..." : `Reset Stuck (${stuckCount})`}
          </button>
          {tasks.length > 0 && (
            <button
              onClick={clearAllTasks}
              className="px-4 py-2 rounded-xl text-xs font-semibold transition-all hover:bg-red-500/20 text-red-400"
              style={{ background: "rgba(225, 112, 85, 0.1)" }}
            >
              <span className="inline-flex items-center gap-1"><TinyIcon type="trash" /> Clear All Tasks</span>
            </button>
          )}
        </div>
      </div>

      {filteredTasks.length === 0 ? (
        <div className="app-card p-12 text-center">
          <div className="text-base font-medium mb-3">No Tasks</div>
          <p style={{ color: "var(--color-muted)" }}>
            {filter === "All" ? "No tasks yet. Head to Upload Studio to create your first batch!" : `No tasks with status "${filter}".`}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTasks.map((task, i) => (
            <div
              key={task.id}
              className="app-card p-5 animate-slide-in cursor-pointer"
              style={{ animationDelay: `${i * 30}ms` }}
              onClick={() => fetchTaskDetail(task.id)}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <StatusBadge status={task.status} />
                    <span className="text-xs font-mono" style={{ color: "var(--color-muted)" }}>
                      ID: {task.id.slice(0, 8)}...
                    </span>
                    {task.batchId && <span className="text-xs" style={{ color: "var(--color-primary-light)" }}>{task.batchId}</span>}
                  </div>

                  <p className="text-sm font-medium mb-1">{task.prompt}</p>
                  <p className="text-xs mb-2" style={{ color: "var(--color-primary-light)" }}>
                    Step: {task.currentStep || "-"}
                  </p>

                  {!!task.errorType && (
                    <p className="text-xs mb-2" style={{ color: "var(--color-danger)" }}>
                      {task.errorType}: {task.errorMessage?.slice(0, 100) || "No detail"}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs" style={{ color: "var(--color-muted)" }}>
                    <span>Account: {task.assignedAccount?.email || "Unassigned"}</span>
                    <span>Retry: {task.retryCount || 0}</span>
                    <span>{new Date(task.createdAt).toLocaleString("id-ID")}</span>
                    {task.resultVideoPath && !task.resultFileCleanedAt && <span style={{ color: "var(--color-success)" }}>Result ready</span>}
                    {task.resultFileCleanedAt && <span style={{ color: "var(--color-warning)" }}>Result cleaned</span>}
                  </div>
                </div>

                <div className="flex flex-col gap-2 items-end">
                  {task.status === "Done" && task.resultVideoPath && !task.resultFileCleanedAt && (
                    <a
                      href={`${API_URL}/results/${task.resultVideoPath.split(/[\\/]/).pop()}`}
                      download
                      className="btn-secondary text-xs flex items-center justify-center hover:opacity-80 transition-opacity"
                      style={{ textDecoration: "none" }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="inline-flex items-center gap-1"><TinyIcon type="download" /> Download</span>
                    </a>
                  )}
                  {(task.status === "Error" || (task.status === "Limit" && hasAvailableAccounts)) && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        retryTask(task.id);
                      }}
                      disabled={retryingId === task.id}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-500/10 text-blue-400 hover:bg-blue-500/20 transition-colors disabled:opacity-50"
                    >
                      <span className="inline-flex items-center gap-1"><TinyIcon type="retry" /> {retryingId === task.id ? "Retrying..." : "Retry"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {selectedTask && (
        <TaskDetailModal
          task={selectedTask}
          loading={detailLoading}
          onClose={() => setSelectedTask(null)}
          onRetry={retryTask}
          retrying={retryingId === selectedTask.id}
        />
      )}
    </div>
  );
}

function TaskDetailModal({
  task,
  loading,
  onClose,
  onRetry,
  retrying,
}: {
  task: Task;
  loading: boolean;
  onClose: () => void;
  onRetry: (id: string) => void;
  retrying: boolean;
}) {
  return (
    <div className="fixed inset-0 z-[100] bg-black/60 overflow-y-auto" onClick={onClose}>
      <div className="min-h-full p-4 md:p-8 pt-20 md:pt-24 flex items-start justify-center">
        <div className="app-card w-full max-w-3xl max-h-[calc(100vh-7rem)] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">Task Detail</h3>
          <button className="btn-secondary text-xs" onClick={onClose}>Close</button>
        </div>

        {loading ? <p className="text-sm">Loading detail...</p> : (
          <div className="space-y-3 text-sm">
            <p><strong>ID:</strong> {task.id}</p>
            <p><strong>Status:</strong> {task.status}</p>
            <p><strong>Current Step:</strong> {task.currentStep || "-"}</p>
            <p><strong>Account:</strong> {task.assignedAccount?.email || "Unassigned"}</p>
            <p><strong>Retry Count:</strong> {task.retryCount || 0}</p>
            <p><strong>Created:</strong> {new Date(task.createdAt).toLocaleString("id-ID")}</p>
            <p><strong>Started:</strong> {task.startedAt ? new Date(task.startedAt).toLocaleString("id-ID") : "-"}</p>
            <p><strong>Finished:</strong> {task.finishedAt ? new Date(task.finishedAt).toLocaleString("id-ID") : "-"}</p>
            <p><strong>Prompt:</strong> {task.prompt}</p>

            {task.errorType && (
              <div className="p-3 rounded-xl" style={{ background: "rgba(225, 112, 85, 0.1)" }}>
                <p><strong>Error Type:</strong> {task.errorType}</p>
                <p><strong>Error Message:</strong> {task.errorMessage || "-"}</p>
              </div>
            )}

            {task.errorScreenshotPath && (
              <a
                href={`${API_URL}/debug/${task.errorScreenshotPath}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs"
                style={{ color: "var(--color-primary-light)" }}
              >
                View Error Screenshot
              </a>
            )}

            {task.resultFileCleanedAt && (
              <p className="text-xs" style={{ color: "var(--color-warning)" }}>
                Result file cleaned at: {new Date(task.resultFileCleanedAt).toLocaleString("id-ID")}
              </p>
            )}

            {task.events && task.events.length > 0 && (
              <div>
                <p className="font-semibold mb-2">Recent Events</p>
                <div className="space-y-2">
                  {task.events.map((ev) => (
                    <div key={ev.id} className="p-2 rounded-lg text-xs" style={{ background: "var(--color-surface)" }}>
                      [{new Date(ev.createdAt).toLocaleTimeString("id-ID")}] {ev.level.toUpperCase()} · {ev.step || "-"} · {ev.message}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(task.status === "Error" || task.status === "Limit") && (
              <button
                onClick={() => onRetry(task.id)}
                disabled={retrying}
                className="btn-primary text-xs"
              >
                {retrying ? "Retrying..." : "Retry Task"}
              </button>
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

function TinyIcon({ type }: { type: "trash" | "download" | "retry" }) {
  const paths: Record<string, string> = {
    trash: "M3 6h18M8 6V4h8v2m-9 0l1 14h6l1-14",
    download: "M12 4v10m0 0l-4-4m4 4l4-4M4 20h16",
    retry: "M21 12a9 9 0 10-3 6.7M21 5v7h-7",
  };
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[type]} />
    </svg>
  );
}

function StatusBadge({ status }: { status: string }) {
  const config: Record<string, { class: string; dot: string }> = {
    Pending: { class: "badge-pending", dot: "P" },
    Processing: { class: "badge-processing", dot: "R" },
    Done: { class: "badge-done", dot: "D" },
    Error: { class: "badge-error", dot: "E" },
    Limit: { class: "badge-limit", dot: "L" },
  };
  const c = config[status] || config.Pending;
  return <span className={`badge ${c.class}`}>{c.dot} {status}</span>;
}
