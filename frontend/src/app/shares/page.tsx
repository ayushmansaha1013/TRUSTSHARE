"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, Ban, FolderLock, Share2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import Modal from "@/components/ui/Modal";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, {
  getStoredUser,
  parseDate,
  ShareActivityItem,
  ShareItem,
  timeAgo,
  timeUntil,
  UserProfile,
} from "@/lib/api";

type ShareFilter = "all" | "active" | "inactive";

export default function SharesPage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ShareFilter>("all");

  const [activityShare, setActivityShare] = useState<ShareItem | null>(null);
  const [logs, setLogs] = useState<ShareActivityItem[]>([]);
  const [confirmRevoke, setConfirmRevoke] = useState<ShareItem | null>(null);

  const loadShares = useCallback(async () => {
    try {
      const res = await api.get<ShareItem[]>("/api/shares");
      setShares(res.data);
    } catch {
      router.push("/login");
    } finally {
      setLoading(false);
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

  const isShareInactive = (s: ShareItem) =>
    s.is_revoked ||
    Boolean(s.expires_at && parseDate(s.expires_at) < new Date()) ||
    Boolean(s.max_downloads !== null && s.download_count >= s.max_downloads);

  const filteredShares = shares.filter((s) => {
    if (filter === "active") return !isShareInactive(s);
    if (filter === "inactive") return isShareInactive(s);
    return true;
  });

  const handleConfirmRevoke = async () => {
    if (!confirmRevoke) return;
    await api.delete(`/api/shares/${confirmRevoke.id}`);
    toast.info("Share link revoked immediately.");
    loadShares();
  };

  const openActivity = async (share: ShareItem) => {
    setActivityShare(share);
    const res = await api.get<ShareActivityItem[]>(`/api/shares/${share.id}/activity`);
    setLogs(res.data);
  };

  const getBadge = (s: ShareItem) => {
    if (s.is_revoked)
      return <span className="px-2.5 py-0.5 rounded-md text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200">Revoked</span>;
    if (s.expires_at && parseDate(s.expires_at) < new Date())
      return <span className="px-2.5 py-0.5 rounded-md text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">Expired</span>;
    if (s.max_downloads !== null && s.download_count >= s.max_downloads)
      return <span className="px-2.5 py-0.5 rounded-md text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">Limit reached</span>;
    return <span className="px-2.5 py-0.5 rounded-md text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">Active</span>;
  };

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6">
        <PageHeader
          title="Shared Links"
          subtitle="Track recipient access, limits, and revoke links anytime."
        />

        {/* Filter Chips */}
        <div className="flex items-center gap-2 mb-4">
          {(
            [
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "inactive", label: "Expired / Revoked" },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                filter === f.id
                  ? "bg-neutral-900 text-white font-semibold"
                  : "bg-white border border-neutral-200 text-neutral-700 hover:text-neutral-900"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="card overflow-hidden">
          {loading ? (
            <div className="p-5 space-y-3">
              <div className="h-14 skeleton" />
              <div className="h-14 skeleton" />
              <div className="h-14 skeleton" />
            </div>
          ) : filteredShares.length === 0 ? (
            <EmptyState
              icon={<Share2 className="w-7 h-7" />}
              title={shares.length === 0 ? "No shared links yet" : "No links in this filter"}
              text="Create a secure, expiring share link from any file in your vault."
              action={
                shares.length === 0 ? (
                  <Button icon={<FolderLock className="w-4 h-4" />} onClick={() => router.push("/dashboard")}>
                    Go to Files
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => setFilter("all")}>
                    Show all links
                  </Button>
                )
              }
            />
          ) : (
            <div className="divide-y divide-neutral-200">
              {filteredShares.map((s) => (
                <div
                  key={s.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-neutral-50 transition"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-neutral-900 truncate">
                        {s.file_name || `File #${s.file_id}`}
                      </span>
                      {getBadge(s)}
                      <span className="px-2 py-0.5 rounded text-[11px] bg-neutral-100 text-neutral-700 capitalize">
                        {s.permission}
                      </span>
                    </div>
                    <div className="text-xs text-neutral-500">
                      {s.access_level}
                      {s.allowed_email ? ` (${s.allowed_email})` : ""}
                      {s.has_password ? " • Password protected" : ""}
                      {" • "}
                      Downloads: {s.download_count} / {s.max_downloads ?? "∞"}
                      {s.expires_at ? ` • Expires ${timeUntil(s.expires_at)}` : " • No expiry"}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Activity className="w-3.5 h-3.5" />}
                      onClick={() => openActivity(s)}
                    >
                      Activity
                    </Button>
                    {!s.is_revoked && (
                      <Button
                        size="sm"
                        variant="danger"
                        icon={<Ban className="w-3.5 h-3.5" />}
                        onClick={() => setConfirmRevoke(s)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Activity Timeline Modal */}
      <Modal
        open={Boolean(activityShare)}
        onClose={() => setActivityShare(null)}
        title={`Share Activity — ${activityShare?.file_name || ""}`}
        maxWidth="lg"
      >
        {logs.length === 0 ? (
          <p className="text-sm text-neutral-500 py-4 text-center">No visitor activity recorded yet.</p>
        ) : (
          <div className="max-h-80 overflow-y-auto space-y-2">
            {logs.map((log) => (
              <div
                key={log.id}
                className="p-3 rounded-xl bg-neutral-50 border border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-800 border border-neutral-200 font-mono">
                    {log.action}
                  </span>
                  <span className="text-neutral-800">{log.actor_email || "Anonymous visitor"}</span>
                  <span className="text-neutral-500 font-mono">IP {log.ip_address || "unknown"}</span>
                </div>
                <span className="text-neutral-500">{timeAgo(log.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Revoke Confirmation */}
      <ConfirmDialog
        open={Boolean(confirmRevoke)}
        onClose={() => setConfirmRevoke(null)}
        title="Revoke share link?"
        message={`Anyone trying to open this link for "${confirmRevoke?.file_name || ""}" will be blocked immediately.`}
        confirmLabel="Revoke Link"
        onConfirm={handleConfirmRevoke}
      />
    </div>
  );
}
