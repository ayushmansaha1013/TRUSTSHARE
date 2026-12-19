"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Download, Eye, FileText, Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import api, { formatBytes, timeUntil } from "@/lib/api";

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
  const toast = useToast();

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
      .catch(() => setError("This share link is invalid or no longer exists."))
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
      toast.success("File decrypted and delivered.");
      const updated = await api.get<PublicMeta>(`/api/shares/public/${token}/meta`);
      setMeta(updated.data);
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status?: number } };
      if (axiosErr.response?.status === 401) {
        setError("Sign in required. Please log into your TrustShare account first.");
      } else if (axiosErr.response?.status === 403) {
        setError("Access denied: incorrect password, unauthorized email, or download limit reached.");
      } else if (axiosErr.response?.status === 410) {
        setError("This share link has expired.");
      } else {
        setError("Could not decrypt and deliver file.");
      }
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#f6f6f7] text-neutral-900">
      <div className="w-full max-w-md card p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-neutral-900 text-white border border-neutral-900 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-neutral-900">TrustShare</h1>
            <p className="text-xs text-neutral-500">Encrypted file delivery</p>
          </div>
        </div>

        {loading ? (
          <div className="space-y-3">
            <div className="h-20 skeleton" />
            <div className="h-12 skeleton" />
          </div>
        ) : !meta ? (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-center gap-3">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : meta.status !== "active" ? (
          <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2 text-center">
            <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto" />
            <div className="font-semibold capitalize">Link {meta.status.replace("_", " ")}</div>
            <p className="text-xs text-amber-800">
              Ask the file owner to generate a new secure share link.
            </p>
          </div>
        ) : (
          <form onSubmit={handleAccess} className="space-y-4">
            <div className="p-5 rounded-2xl bg-neutral-50 border border-neutral-200 flex items-start gap-4">
              <div className="p-3 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-900 shrink-0">
                <FileText className="w-6 h-6" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="font-semibold text-neutral-900 break-all">{meta.file_name}</div>
                <div className="text-xs text-neutral-500">
                  {formatBytes(meta.size_bytes)} • {meta.permission === "view" ? "View only" : "Download"}
                </div>
                <div className="text-xs text-neutral-500">
                  Downloads: {meta.download_count} / {meta.max_downloads ?? "∞"}
                  {meta.expires_at ? ` • Expires ${timeUntil(meta.expires_at)}` : ""}
                </div>
              </div>
            </div>

            {meta.requires_auth && (
              <div className="p-3 rounded-xl bg-neutral-100 border border-neutral-300 text-xs text-neutral-800">
                Sign-in required ({meta.access_level.replace("_", " ")}).{" "}
                <Link href="/login" className="underline font-medium">
                  Sign in
                </Link>
              </div>
            )}

            {meta.requires_password && (
              <div>
                <label className="label">Link Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3.5" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter share password"
                    className="input pl-10"
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                {error}
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              fullWidth
              loading={downloading}
              icon={meta.permission === "view" ? <Eye className="w-4 h-4" /> : <Download className="w-4 h-4" />}
            >
              {meta.permission === "view" ? "Decrypt & View File" : "Decrypt & Download File"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
