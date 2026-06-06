"use client";

import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api";
import { formatBytes } from "@/lib/format";


type StorageStats = {
  uploads: { files: number; bytes: number };
  results: { files: number; bytes: number };
  debug: { files: number; bytes: number };
  totalBytes: number;
};

export default function StoragePage() {
  const [stats, setStats] = useState<StorageStats | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/api/storage/stats`).then(async (res) => {
      if (res.ok) setStats(await res.json());
    });
  }, []);

  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-bold mb-1">Storage</h1>
      <p className="text-sm mb-6" style={{ color: "var(--color-text-secondary)" }}>Storage summary and cleanup operations.</p>
      <div className="app-card p-6">
        {!stats ? (
          <p className="text-sm">Loading storage stats...</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
            <div>Uploads: <strong>{stats.uploads.files}</strong> ({formatBytes(stats.uploads.bytes)})</div>
            <div>Results: <strong>{stats.results.files}</strong> ({formatBytes(stats.results.bytes)})</div>
            <div>Debug: <strong>{stats.debug.files}</strong> ({formatBytes(stats.debug.bytes)})</div>
            <div>Total: <strong>{formatBytes(stats.totalBytes)}</strong></div>
          </div>
        )}
      </div>
    </div>
  );
}
