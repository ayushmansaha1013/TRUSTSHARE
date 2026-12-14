"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, Ban, Share2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import api, { getStoredUser, ShareActivityItem, ShareItem, UserProfile } from "@/lib/api";

export default function SharesPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [selectedShareId, setSelectedShareId] = useState<number | null>(null);
  const [logs, setLogs] = useState<ShareActivityItem[]>([]);

  const loadShares = useCallback(async () => {
    try {
      const res = await api.get<ShareItem[]>("/api/shares");
      setShares(res.data);
    } catch {
      router.push("/login");
    }
  }, [router]);

  useEffect(() => {
    if (!localStorage.getItem("ts_access_token")) {
      router.replace("/login");
      return;
    }
    setUser(getStoredUser());
    loadShares();
  }, [loadShares, router]);

  const handleRevoke = async (shareId: number) => {
    await api.delete(`/api/shares/${shareId}`);
    loadShares();
    if (selectedShareId === shareId) {
      viewActivity(shareId);
    }
  };

  const viewActivity = async (shareId: number) => {
    setSelectedShareId(shareId);
    const res = await api.get<ShareActivityItem[]>(`/api/shares/${shareId}/activity`);
    setLogs(res.data);
  };

  const getBadge = (s: ShareItem) => {
    if (s.is_revoked) return <span className="px-2 py-0.5 rounded text-xs bg-rose-500/15 text-rose-300">Revoked</span>;
    if (s.expires_at && new Date(s.expires_at) < new Date())
      return <span className="px-2 py-0.5 rounded text-xs bg-amber-500/15 text-amber-300">Expired</span>;
    if (s.max_downloads !== null && s.download_count >= s.max_downloads)
      return <span className="px-2 py-0.5 rounded text-xs bg-amber-500/15 text-amber-300">Limit Reached</span>;
    return <span className="px-2 py-0.5 rounded text-xs bg-emerald-500/15 text-emerald-300">Active</span>;
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <div className="flex items-center gap-3">
          <Share2 className="w-6 h-6 text-indigo-400" />
          <div>
            <h1 className="text-xl font-bold text-white">Shared Links & Activity Monitoring</h1>
            <p className="text-xs text-slate-400">
              Manage permissions, download limits, revocation, and inspect access audit logs.
            </p>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-950/60 text-xs uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">File / Label</th>
                <th className="px-4 py-3">Permission</th>
                <th className="px-4 py-3">Access Level</th>
                <th className="px-4 py-3">Downloads</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {shares.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    No share links created yet. Create one from the Vault dashboard.
                  </td>
                </tr>
              ) : (
                shares.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{s.file_name || `File #${s.file_id}`}</div>
                      {s.label && <div className="text-xs text-slate-400">{s.label}</div>}
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-300">{s.permission}</td>
                    <td className="px-4 py-3 text-slate-300">
                      {s.access_level}
                      {s.allowed_email ? ` (${s.allowed_email})` : ""}
                      {s.has_password ? " • Password" : ""}
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {s.download_count} / {s.max_downloads ?? "∞"}
                    </td>
                    <td className="px-4 py-3">{getBadge(s)}</td>
                    <td className="px-4 py-3 text-right space-x-2">
                      <button
                        onClick={() => viewActivity(s.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                      >
                        <Activity className="w-3.5 h-3.5" /> Activity
                      </button>
                      {!s.is_revoked && (
                        <button
                          onClick={() => handleRevoke(s.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-300"
                        >
                          <Ban className="w-3.5 h-3.5" /> Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {selectedShareId !== null && (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white">
              Share Activity Log (Link #{selectedShareId})
            </h2>
            {logs.length === 0 ? (
              <p className="text-xs text-slate-400">No access attempts recorded for this link yet.</p>
            ) : (
              <div className="space-y-2">
                {logs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-mono">
                        {log.action}
                      </span>
                      <span className="text-slate-300">{log.actor_email || "Anonymous visitor"}</span>
                      <span className="text-slate-500">IP: {log.ip_address || "unknown"}</span>
                    </div>
                    <span className="text-slate-500">{new Date(log.created_at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
