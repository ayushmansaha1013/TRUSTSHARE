"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Download, FileArchive, HardDrive, Share2, ShieldAlert } from "lucide-react";
import InsightsTabs from "@/components/InsightsTabs";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import Dropdown from "@/components/ui/Dropdown";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, { apiError, AnalyticsOverview, formatBytes, getStoredUser, UserProfile } from "@/lib/api";

export default function AnalyticsPage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    try {
      const res = await api.get<AnalyticsOverview>("/api/analytics/overview");
      setData(res.data);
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
    loadOverview();
  }, [loadOverview, router]);

  const exportCsv = async (kind: "activity" | "security") => {
    try {
      const res = await api.get(`/api/analytics/reports/${kind}`, {
        params: { format: "csv" },
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `trustshare_${kind}_report.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Downloaded ${kind} CSV report.`);
    } catch (err) {
      toast.error(apiError(err, "Failed to export report."));
    }
  };

  const maxDaily = data
    ? Math.max(1, ...data.daily_activity.map((d) => Math.max(d.uploads, d.downloads, d.denied)))
    : 1;

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6">
        <InsightsTabs />

        <PageHeader
          title="Usage & Reports"
          subtitle="Storage utilization, 7-day activity trends, and compliance exports."
          action={
            <Dropdown
              trigger={() => (
                <Button icon={<Download className="w-4 h-4" />}>
                  <span>Export report</span>
                  <ChevronDown className="w-4 h-4 ml-1" />
                </Button>
              )}
              items={[
                {
                  label: "Activity Report (CSV)",
                  icon: <Download className="w-4 h-4 text-neutral-500" />,
                  onSelect: () => exportCsv("activity"),
                },
                {
                  label: "Security Audit (CSV)",
                  icon: <ShieldAlert className="w-4 h-4 text-neutral-500" />,
                  onSelect: () => exportCsv("security"),
                },
              ]}
            />
          }
        />

        {loading || !data ? (
          <div className="space-y-4">
            <div className="h-20 skeleton" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="h-28 skeleton" />
              <div className="h-28 skeleton" />
              <div className="h-28 skeleton" />
              <div className="h-28 skeleton" />
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Storage Quota Card */}
            <section className="card p-5 space-y-3">
              <div className="flex items-center justify-between text-sm">
                <div className="flex items-center gap-2 font-semibold text-neutral-900">
                  <HardDrive className="w-4 h-4 text-neutral-900" />
                  <span>Encrypted Vault Storage Usage</span>
                </div>
                <span className="text-neutral-700 font-mono text-xs">
                  {formatBytes(data.used_bytes)} / {formatBytes(data.quota_bytes)} ({data.usage_percent}%)
                </span>
              </div>
              <div className="w-full h-3 rounded-full bg-neutral-50 overflow-hidden border border-neutral-200">
                <div
                  className="h-full bg-neutral-900 transition-all"
                  style={{ width: `${Math.max(2, data.usage_percent)}%` }}
                />
              </div>
            </section>

            {/* KPI Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-neutral-500">
                  <span>Encrypted Files</span>
                  <FileArchive className="w-4 h-4 text-neutral-900" />
                </div>
                <div className="text-2xl font-bold text-neutral-900">{data.total_files}</div>
                <div className="text-xs text-neutral-500">{data.total_versions} total stored versions</div>
              </div>

              <div className="card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-neutral-500">
                  <span>Uploads / Downloads</span>
                  <Download className="w-4 h-4 text-emerald-600" />
                </div>
                <div className="text-2xl font-bold text-neutral-900">
                  {data.summary.total_uploads} / {data.summary.total_downloads}
                </div>
                <div className="text-xs text-neutral-500">Tracked via audit trail</div>
              </div>

              <div className="card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-neutral-500">
                  <span>Active Share Links</span>
                  <Share2 className="w-4 h-4 text-sky-600" />
                </div>
                <div className="text-2xl font-bold text-neutral-900">{data.summary.active_shares}</div>
                <div className="text-xs text-neutral-500">
                  {data.summary.expired_or_revoked_shares} expired / revoked
                </div>
              </div>

              <div className="card p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-neutral-500">
                  <span>Open Security Alerts</span>
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                </div>
                <div className="text-2xl font-bold text-neutral-900">{data.summary.open_alerts}</div>
                <div className="text-xs text-neutral-500">{data.summary.failed_logins} failed login events</div>
              </div>
            </section>

            {/* Category Breakdown + 7-day Activity */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="card p-5 space-y-4">
                <h2 className="text-sm font-semibold text-neutral-900">Storage by File Category</h2>
                {data.categories.length === 0 ? (
                  <p className="text-xs text-neutral-500">Upload files to see category breakdown.</p>
                ) : (
                  <div className="space-y-3">
                    {data.categories.map((c) => {
                      const pct = data.used_bytes > 0 ? Math.round((c.size_bytes / data.used_bytes) * 100) : 0;
                      return (
                        <div key={c.category} className="space-y-1.5 text-xs">
                          <div className="flex justify-between">
                            <span className="capitalize text-neutral-800 font-medium">
                              {c.category} ({c.count} files)
                            </span>
                            <span className="text-neutral-500">{formatBytes(c.size_bytes)}</span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-neutral-50 overflow-hidden">
                            <div className="h-full bg-sky-500" style={{ width: `${Math.max(4, pct)}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-neutral-900">7-Day Activity Breakdown</h2>
                  <div className="flex items-center gap-3 text-[11px] text-neutral-500">
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-neutral-900 inline-block" /> Uploads
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Downloads
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Denied
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-2 items-end h-40 pt-4">
                  {data.daily_activity.map((d) => (
                    <div key={d.date} className="flex flex-col items-center gap-1.5 h-full justify-end">
                      <div className="flex items-end gap-1 h-28 w-full justify-center">
                        <div
                          title={`Uploads: ${d.uploads}`}
                          className="w-2.5 bg-neutral-900 rounded-t"
                          style={{ height: `${Math.max(4, (d.uploads / maxDaily) * 100)}%` }}
                        />
                        <div
                          title={`Downloads: ${d.downloads}`}
                          className="w-2.5 bg-emerald-500 rounded-t"
                          style={{ height: `${Math.max(4, (d.downloads / maxDaily) * 100)}%` }}
                        />
                        <div
                          title={`Denied: ${d.denied}`}
                          className="w-2.5 bg-rose-500 rounded-t"
                          style={{ height: `${Math.max(4, (d.denied / maxDaily) * 100)}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-neutral-500 font-mono">{d.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
