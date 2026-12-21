"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Eye, FileText, Inbox, Lock, Users } from "lucide-react";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import Modal from "@/components/ui/Modal";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, {
  apiError,
  formatBytes,
  getStoredUser,
  ReceivedShareItem,
  timeAgo,
  timeUntil,
  UserProfile,
} from "@/lib/api";

export default function SharedWithMePage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [items, setItems] = useState<ReceivedShareItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pwTarget, setPwTarget] = useState<ReceivedShareItem | null>(null);
  const [passwordInput, setPasswordInput] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadReceived = useCallback(async () => {
    try {
      const res = await api.get<ReceivedShareItem[]>("/api/shares/received");
      setItems(res.data);
    } catch {
      router.replace("/login");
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
    loadReceived();
  }, [loadReceived, router]);

  const accessFile = async (item: ReceivedShareItem, password?: string) => {
    setBusyId(item.id);
    try {
      const res = await api.post(
        `/api/shares/received/${item.id}/access`,
        password ? { password } : {},
        { responseType: "blob" }
      );
      const url = window.URL.createObjectURL(res.data);
      if (item.permission === "view") {
        window.open(url, "_blank", "noopener,noreferrer");
        toast.success(`Opened "${item.file_name}" (view only).`);
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = item.file_name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast.success(`Decrypted & downloaded "${item.file_name}".`);
      }
      setTimeout(() => window.URL.revokeObjectURL(url), 10000);
      setPwTarget(null);
      setPasswordInput("");
      loadReceived();
    } catch (err) {
      toast.error(apiError(err, "Could not access shared file."));
    } finally {
      setBusyId(null);
    }
  };

  const statusBadge = (status: ReceivedShareItem["status"]) => {
    switch (status) {
      case "active":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "expired":
        return "bg-amber-50 text-amber-800 border-amber-200";
      case "limit_reached":
        return "bg-sky-50 text-sky-700 border-sky-200";
      default:
        return "bg-rose-50 text-rose-700 border-rose-200";
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6">
        <PageHeader
          title="Shared With Me"
          subtitle="Read-only External User portal for encrypted files explicitly shared to your email."
          action={
            <Button variant="secondary" icon={<Users className="w-4 h-4" />} onClick={() => router.push("/teams")}>
              View Invited Teams
            </Button>
          }
        />

        <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>
            Signed in as <strong>External User ({user?.email})</strong>. Uploading, deleting, and workspace creation are disabled for read-only security.
          </span>
          <span className="px-2 py-0.5 rounded bg-white border border-amber-200 font-semibold text-[10px] uppercase">
            Read-Only Access
          </span>
        </div>

        {loading ? (
          <div className="space-y-3">
            <div className="h-20 skeleton" />
            <div className="h-20 skeleton" />
          </div>
        ) : items.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Inbox className="w-7 h-7" />}
              title="No shared files yet"
              text={`When an Individual User or Organization shares an encrypted document with ${user?.email || "your email"}, it will appear here automatically.`}
              action={
                <Button variant="secondary" onClick={() => router.push("/teams")}>
                  Check Invited Teams
                </Button>
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {items.map((item) => {
              const disabled = item.status !== "active";
              return (
                <div key={item.id} className="card card-3d p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="p-2.5 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-900 shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-neutral-900 truncate">{item.file_name}</div>
                          {item.label && <div className="text-xs text-neutral-500 truncate">{item.label}</div>}
                          <div className="text-[11px] text-neutral-400 mt-0.5">
                            From {item.shared_by_name || item.shared_by_email || "TrustShare Sender"} •{" "}
                            {formatBytes(item.size_bytes)} • {timeAgo(item.created_at)}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border shrink-0 ${statusBadge(
                          item.status
                        )}`}
                      >
                        {item.status.replace("_", " ")}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-600">
                      <span className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 capitalize font-medium">
                        {item.permission} only
                      </span>
                      {item.has_password && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                          <Lock className="w-3 h-3" /> Password required
                        </span>
                      )}
                      {item.max_downloads !== null && (
                        <span className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200">
                          {item.download_count} / {item.max_downloads} uses
                        </span>
                      )}
                      {item.expires_at && (
                        <span className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200">
                          Expires {timeUntil(item.expires_at)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      disabled={disabled}
                      loading={busyId === item.id}
                      icon={item.permission === "view" ? <Eye className="w-4 h-4" /> : <Download className="w-4 h-4" />}
                      onClick={() => {
                        if (item.has_password) {
                          setPwTarget(item);
                          setPasswordInput("");
                        } else {
                          accessFile(item);
                        }
                      }}
                    >
                      {item.permission === "view" ? "Preview Securely" : "Decrypt & Download"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <Modal
        open={Boolean(pwTarget)}
        onClose={() => setPwTarget(null)}
        title="Enter share password"
        description={`"${pwTarget?.file_name || ""}" is protected by a passphrase.`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pwTarget) accessFile(pwTarget, passwordInput);
          }}
          className="space-y-4"
        >
          <input
            type="password"
            required
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            placeholder="Share password"
            className="input"
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPwTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === pwTarget?.id}>
              Unlock &amp; Access
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
