"use client";

import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api";


type SessionStatus = "Unknown" | "Valid" | "Expired" | "LoginRequired" | "Checking" | "Error";

interface Account {
  id: string;
  email: string;
  limitSisa: number;
  statusAktif: boolean;
  limitResetAt?: string | null;
  sessionStatus: SessionStatus;
  sessionCheckedAt?: string | null;
  lastLoginRequiredAt?: string | null;
  lastSuccessfulRunAt?: string | null;
  lastSessionError?: string | null;
  createdAt: string;
  _count: { tasks: number };
}

interface TaskLite {
  id: string;
  status: string;
  currentStep?: string | null;
  errorType?: string | null;
  assignedAccount?: { email: string } | null;
}

export default function AccountsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [tasks, setTasks] = useState<TaskLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [newEmail, setNewEmail] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [checkingSessionId, setCheckingSessionId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editData, setEditData] = useState<{ email: string; limitSisa: number; statusAktif: boolean } | null>(null);

  useEffect(() => {
    fetchAccounts();
    fetchTasks();
    const interval = setInterval(() => {
      fetchAccounts();
      fetchTasks();
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  async function fetchAccounts() {
    try {
      const res = await fetch(`${API_URL}/api/accounts`);
      if (res.ok) setAccounts(await res.json());
    } catch (err) {
      console.error("Failed to fetch accounts:", err);
    } finally {
      setLoading(false);
    }
  }

  async function fetchTasks() {
    try {
      const res = await fetch(`${API_URL}/api/tasks`);
      if (res.ok) setTasks(await res.json());
    } catch (err) {
      console.error("Failed to fetch tasks:", err);
    }
  }

  async function addAccount() {
    if (!newEmail.trim()) return;
    setIsAdding(true);
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: newEmail }),
      });
      const data = await res.json();
      if (res.ok) {
        setMessage({ type: "success", text: `Account "${newEmail}" added successfully.` });
        setNewEmail("");
        setShowAddForm(false);
        fetchAccounts();
      } else {
        setMessage({ type: "error", text: `${data.error}` });
      }
    } catch {
      setMessage({ type: "error", text: "Failed to connect to server." });
    } finally {
      setIsAdding(false);
    }
  }

  async function checkSession(id: string) {
    setCheckingSessionId(id);
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/accounts/${id}/check-session`, { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        setMessage({ type: "success", text: `${data.message}` });
      } else {
        setMessage({ type: "error", text: `${data.message || data.error}` });
      }
      fetchAccounts();
    } catch {
      setMessage({ type: "error", text: "Failed to check account session." });
    } finally {
      setCheckingSessionId(null);
    }
  }

  async function resetLimits() {
    try {
      const res = await fetch(`${API_URL}/api/accounts/reset-limits`, { method: "POST" });
      if (res.ok) {
        setMessage({ type: "success", text: "All account limits reset to 3." });
        fetchAccounts();
      }
    } catch {
      setMessage({ type: "error", text: "Failed to reset limits." });
    }
  }

  async function saveEdit(id: string) {
    if (!editData) return;
    try {
      const res = await fetch(`${API_URL}/api/accounts/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editData),
      });
      const data = await res.json();
      if (res.ok) {
        setMessage({ type: "success", text: "Account updated." });
        setEditingId(null);
        fetchAccounts();
      } else {
        setMessage({ type: "error", text: `${data.error}` });
      }
    } catch {
      setMessage({ type: "error", text: "Failed to update account." });
    }
  }

  async function deleteAccount(id: string, email: string) {
    if (!confirm(`Are you sure you want to delete ${email}?`)) return;
    try {
      const res = await fetch(`${API_URL}/api/accounts/${id}`, { method: "DELETE" });
      if (res.ok) {
        setMessage({ type: "success", text: `Account ${email} deleted.` });
        fetchAccounts();
      } else {
        setMessage({ type: "error", text: "Failed to delete account." });
      }
    } catch {
      setMessage({ type: "error", text: "Failed to connect to server." });
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-[60vh]"><p>Loading accounts...</p></div>;
  }

  const sessionSummary = {
    valid: accounts.filter((a) => (a.sessionStatus || "Unknown") === "Valid").length,
    loginRequired: accounts.filter((a) => (a.sessionStatus || "Unknown") === "LoginRequired").length,
    checking: accounts.filter((a) => (a.sessionStatus || "Unknown") === "Checking").length,
    error: accounts.filter((a) => (a.sessionStatus || "Unknown") === "Error").length,
    unknown: accounts.filter((a) => !a.sessionStatus || a.sessionStatus === "Unknown").length,
  };

  const getActiveTaskForAccount = (email: string) => {
    return tasks.find((t) => t.assignedAccount?.email === email && (t.status === "Pending" || t.status === "Processing"));
  };

  const getLastIssueForAccount = (email: string) => {
    return tasks.find((t) => t.assignedAccount?.email === email && (t.status === "Error" || t.status === "Limit"));
  };

  return (
    <div className="max-w-5xl animate-fade-in">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold mb-1">Bot Accounts</h1>
          <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
            Manage account limits and session health.
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={resetLimits}>Reset Limits</button>
          <button className="btn-primary" onClick={() => setShowAddForm(!showAddForm)}>Add Account</button>
        </div>
      </div>

      {message && (
        <div className="app-card p-4 mb-6" style={{ borderColor: message.type === "success" ? "var(--color-success)" : "var(--color-danger)" }}>
          <p className="text-sm" style={{ color: message.type === "success" ? "var(--color-success)" : "var(--color-danger)" }}>{message.text}</p>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        <MiniStat label="Valid" value={sessionSummary.valid} color="var(--color-success)" />
        <MiniStat label="Login Required" value={sessionSummary.loginRequired} color="var(--color-danger)" />
        <MiniStat label="Checking" value={sessionSummary.checking} color="var(--color-warning)" />
        <MiniStat label="Error" value={sessionSummary.error} color="var(--color-danger)" />
        <MiniStat label="Unknown" value={sessionSummary.unknown} color="var(--color-muted)" />
      </div>

      {showAddForm && (
        <div className="app-card p-6 mb-6">
          <h3 className="text-base font-semibold mb-4">Add New Bot Account</h3>
          <div className="flex gap-3">
            <input
              type="email"
              className="input-field flex-1"
              placeholder="your-bot-account@gmail.com"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addAccount()}
            />
            <button className="btn-primary" onClick={addAccount} disabled={isAdding || !newEmail.trim()}>
              {isAdding ? "Adding..." : "Add"}
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {accounts.map((account) => {
          const activeTask = getActiveTaskForAccount(account.email);
          const lastErrorTask = getLastIssueForAccount(account.email);
          return (
          <div key={account.id} className="app-card p-5">
            {editingId === account.id ? (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input type="email" className="input-field" value={editData?.email} onChange={(e) => setEditData({ ...editData!, email: e.target.value })} />
                  <input type="number" className="input-field" value={editData?.limitSisa} onChange={(e) => setEditData({ ...editData!, limitSisa: Number(e.target.value) })} />
                  <select className="input-field" value={editData?.statusAktif ? "true" : "false"} onChange={(e) => setEditData({ ...editData!, statusAktif: e.target.value === "true" })}>
                    <option value="true">Active</option><option value="false">Disabled</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2">
                  <button className="btn-secondary text-xs" onClick={() => setEditingId(null)}>Cancel</button>
                  <button className="btn-primary text-xs" onClick={() => saveEdit(account.id)}>Save</button>
                </div>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold">{account.email}</p>
                  <p className="text-xs" style={{ color: "var(--color-muted)" }}>
                    Tasks: {account._count.tasks} · Limit: {account.limitSisa}/3 · Created: {new Date(account.createdAt).toLocaleDateString("id-ID")}
                  </p>
                  <SessionBadge status={account.sessionStatus || "Unknown"} />
                  <p className="text-xs" style={{ color: "var(--color-muted)" }}>
                    Checked: {account.sessionCheckedAt ? new Date(account.sessionCheckedAt).toLocaleString("id-ID") : "-"}
                  </p>
                  <p className="text-xs" style={{ color: "var(--color-muted)" }}>
                    Last success: {account.lastSuccessfulRunAt ? new Date(account.lastSuccessfulRunAt).toLocaleString("id-ID") : "-"}
                  </p>
                  {account.lastSessionError && (
                    <p className="text-xs" style={{ color: "var(--color-danger)" }}>Error: {account.lastSessionError}</p>
                  )}
                  {activeTask && (
                    <p className="text-xs mt-2" style={{ color: "var(--color-primary-light)" }}>
                      Active task: {activeTask.status} · {activeTask.currentStep || "Queued"} · {activeTask.id.slice(0, 8)}...
                    </p>
                  )}
                  {!activeTask && lastErrorTask && (
                    <p className="text-xs mt-2" style={{ color: "var(--color-danger)" }}>
                      Last issue: {lastErrorTask.errorType || lastErrorTask.status} · {lastErrorTask.id.slice(0, 8)}...
                    </p>
                  )}
                  {account.limitSisa === 0 && account.limitResetAt && (
                    <CountdownTimer targetDate={account.limitResetAt} />
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button className="btn-secondary text-xs" onClick={() => checkSession(account.id)} disabled={checkingSessionId === account.id}>
                    {checkingSessionId === account.id ? "Checking..." : "Check Session"}
                  </button>
                  <button
                    className="btn-secondary text-xs"
                    onClick={() => {
                      setEditingId(account.id);
                      setEditData({ email: account.email, limitSisa: account.limitSisa, statusAktif: account.statusAktif });
                    }}
                  >
                    Edit
                  </button>
                  <button className="btn-secondary text-xs" onClick={() => deleteAccount(account.id, account.email)}>Delete</button>
                </div>
              </div>
            )}
          </div>
          );
        })}
      </div>

      <div className="app-card p-5 mt-6" style={{ borderColor: "var(--color-border-subtle)" }}>
        <h3 className="text-sm font-semibold mb-2" style={{ color: "var(--color-primary-light)" }}>Session troubleshooting</h3>
        <ol className="space-y-1 text-xs" style={{ color: "var(--color-muted)" }}>
          <li>1. Jika status session LoginRequired, klik Check Session.</li>
          <li>2. Browser profile account akan terbuka otomatis.</li>
          <li>3. Login ke Gemini sampai chat interface terlihat.</li>
          <li>4. Jalankan Check Session lagi hingga status berubah menjadi Valid.</li>
          <li>5. Retry task yang sebelumnya gagal.</li>
        </ol>
      </div>
    </div>
  );
}

function CountdownTimer({ targetDate }: { targetDate: string }) {
  const [timeLeft, setTimeLeft] = useState("");
  useEffect(() => {
    const update = () => {
      const diff = new Date(targetDate).getTime() - Date.now();
      if (diff <= 0) {
        setTimeLeft("Ready!");
        return;
      }
      const h = Math.floor(diff / (1000 * 60 * 60));
      const m = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const s = Math.floor((diff % (1000 * 60)) / 1000);
      setTimeLeft(`${h}h ${m}m ${s}s`);
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [targetDate]);

  return <p className="text-xs mt-1" style={{ color: "var(--color-warning)" }}>Reset in {timeLeft}</p>;
}

function MiniStat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="app-card p-3">
      <p className="text-xl font-bold" style={{ color }}>{value}</p>
      <p className="text-xs" style={{ color: "var(--color-muted)" }}>{label}</p>
    </div>
  );
}

function SessionBadge({ status }: { status: string }) {
  const config: Record<string, { text: string; color: string; bg: string }> = {
    Valid: { text: "Session Valid", color: "var(--color-success)", bg: "rgba(0, 184, 148, 0.15)" },
    LoginRequired: { text: "Login Required", color: "var(--color-danger)", bg: "rgba(225, 112, 85, 0.15)" },
    Checking: { text: "Checking Session", color: "var(--color-warning)", bg: "rgba(250, 177, 160, 0.15)" },
    Error: { text: "Session Error", color: "var(--color-danger)", bg: "rgba(225, 112, 85, 0.15)" },
    Expired: { text: "Session Expired", color: "var(--color-danger)", bg: "rgba(225, 112, 85, 0.15)" },
    Unknown: { text: "Session Unknown", color: "var(--color-muted)", bg: "var(--color-surface)" },
  };
  const c = config[status] || config.Unknown;
  return (
    <span className="inline-block text-xs mt-2 px-2 py-1 rounded-lg" style={{ color: c.color, background: c.bg }}>
      {c.text}
    </span>
  );
}
