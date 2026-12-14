"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Download, Eye, Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import api, { formatBytes } from "@/lib/api";

interface PublicMeta {
  file_name: string;
  mime_type: string;
  size_bytes: number;
  permission: "view" | "download";
  access_level: string;
  requires_password: boolean;
  requires_auth: boolean;
  expires_at: string | null;
  max_downloads: number | null;
  download_count: number;
  status: "active" | "expired" | "revoked" | "limit_reached";
}

export default function PublicSharePage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || "";

  const [meta, setMeta] = useState<PublicMeta | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!token) return;
    api
      .get<PublicMeta>(`/api/shares/public/${token}/meta`)
      .then((res) => setMeta(res.data))
      .catch(() => setError("Share link not found or invalid."))
      .finally(() => setLoading(false));
  }, [token]);

  const handleAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!meta) return;
    setError("");
    setDownloading(true);
    try {
      const res = await api.post(
        `/api/shares/public/${token}/access`,
        { password: password || null },
        { responseType: "blob" }
      );
      const url = window.URL.createObjectURL(res.data);
      if (meta.permission === "view") {
        window.open(url, "_blank", "noopener,noreferrer");
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = meta.file_name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      const updated = await api.get<PublicMeta>(`/api/shares/public/${token}/meta`);
      setMeta(updated.data);
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status?: number } };
      if (axiosErr.response?.status === 401) {
        setError("Authentication required. Please sign in to your TrustShare account first.");
      } else if (axiosErr.response?.status === 403) {
        setError("Access denied: wrong password, unauthorized email, or download limit reached.");
      } else if (axiosErr.response?.status === 410) {
        setError("This share link has expired.");
      } else {
        setError("Failed to decrypt and deliver file.");
      }
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950 text-slate-100">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-7 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <ShieldCheck className="w-7 h-7 text-indigo-400" />
          <div>
            <h1 className="text-lg font-bold text-white">TrustShare Secure Delivery</h1>
            <p className="text-xs text-slate-400">End-to-server AES-256-GCM decrypted on demand</p>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-slate-400">Verifying share link...</p>
        ) : !meta ? (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <span>{error || "Invalid link."}</span>
          </div>
        ) : meta.status !== "active" ? (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-sm space-y-1">
            <div className="font-semibold capitalize">Link Unavailable ({meta.status.replace("_", " ")})</div>
            <p className="text-xs text-amber-300/80">
              Ask the file owner to generate a new secure sharing link.
            </p>
          </div>
        ) : (
          <form onSubmit={handleAccess} className="space-y-4">
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
              <div className="font-medium text-white break-all">{meta.file_name}</div>
              <div className="text-xs text-slate-400">
                Size: {formatBytes(meta.size_bytes)} • Permission: {meta.permission}
              </div>
              <div className="text-xs text-slate-400">
                Downloads: {meta.download_count} / {meta.max_downloads ?? "∞"}
              </div>
            </div>

            {meta.requires_auth && (
              <div className="p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-xs text-indigo-200">
                This link requires an authenticated TrustShare account ({meta.access_level}).{" "}
                <Link href="/login" className="underline font-medium">
                  Sign in
                </Link>
              </div>
            )}

            {meta.requires_password && (
              <div>
                <label className="block text-xs text-slate-300 mb-1.5">Link Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter share password"
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={downloading}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium"
            >
              {meta.permission === "view" ? <Eye className="w-4 h-4" /> : <Download className="w-4 h-4" />}
              <span>
                {downloading
                  ? "Decrypting..."
                  : meta.permission === "view"
                  ? "Decrypt & View File"
                  : "Decrypt & Download File"}
              </span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
