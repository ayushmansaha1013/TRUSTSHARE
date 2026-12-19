"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ClipboardList, Cpu, KeyRound, RefreshCw, ShieldAlert } from "lucide-react";
import InsightsTabs from "@/components/InsightsTabs";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, {
  AnomalyScoreItem,
  apiError,
  AuditLogItem,
  EncryptionKeyItem,
  getStoredUser,
  SecurityAlertItem,
  timeAgo,
  UserProfile,
} from "@/lib/api";

export default function SecurityAuditPage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [keys, setKeys] = useState<EncryptionKeyItem[]>([]);
  const [alerts, setAlerts] = useState<SecurityAlertItem[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyScoreItem[]>([]);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [confirmRotate, setConfirmRotate] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [keysRes, alertsRes, logsRes, anomRes] = await Promise.all([
        api.get<EncryptionKeyItem[]>("/api/monitoring/keys"),
        api.get<SecurityAlertItem[]>("/api/monitoring/alerts"),
        api.get<AuditLogItem[]>("/api/monitoring/audit-logs", {
          params: {
            action: actionFilter || undefined,
            status: statusFilter || undefined,
            limit: 100,
          },
        }),
        api.get<AnomalyScoreItem[]>("/api/monitoring/anomalies"),
      ]);
      setKeys(keysRes.data);
      setAlerts(alertsRes.data);
      setLogs(logsRes.data);
      setAnomalies(anomRes.data);
    } catch {
      router.push("/login");
    }
  }, [actionFilter, router, statusFilter]);

  useEffect(() => {
    if (!localStorage.getItem("ts_access_token")) {
      router.replace("/login");
      return;
    }
    setUser(getStoredUser());
    loadAll();
  }, [loadAll, router]);

  const handleConfirmRotate = async () => {
    try {
      const res = await api.post("/api/monitoring/keys/rotate");
      toast.success(
        `Rotated Master Key ${res.data.previous_version} → ${res.data.new_version} (${res.data.files_rewrapped} DEKs re-wrapped).`
      );
      loadAll();
    } catch (err) {
      toast.error(apiError(err, "Key rotation failed."));
    }
  };

  const handleResolveAlert = async (alertId: number) => {
    await api.patch(`/api/monitoring/alerts/${alertId}/resolve`);
    toast.success("Security alert marked resolved.");
    loadAll();
  };

  const activeKey = keys.find((k) => k.is_active);

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6">
        <InsightsTabs />

        <PageHeader
          title="Security & Audit"
          subtitle="Review threat alerts, manage AES-256 master keys, and inspect immutable audit logs."
        />

        <div className="space-y-6">
          {/* 1. Priority First: Suspicious Activity Alerts */}
          <section className="card p-6 space-y-4">
            <div className="flex items-center gap-3">
              <ShieldAlert className="w-6 h-6 text-rose-600" />
              <div>
                <h2 className="text-lg font-semibold text-neutral-900">Suspicious Activity Alerts</h2>
                <p className="text-xs text-neutral-500">
                  Flags brute-force logins (5+ failures/5m), share probing, and bulk download spikes.
                </p>
              </div>
            </div>

            {alerts.length === 0 ? (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-500/20 text-xs text-emerald-700">
                No suspicious activity alerts detected.
              </div>
            ) : (
              <div className="space-y-2.5">
                {alerts.map((a) => (
                  <div
                    key={a.id}
                    className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-mono font-semibold">
                          {a.alert_type}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 uppercase">
                          {a.severity}
                        </span>
                        {a.is_resolved && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" /> Resolved
                          </span>
                        )}
                        <span className="text-neutral-500">{timeAgo(a.created_at)}</span>
                      </div>
                      <p className="text-neutral-700">{a.description}</p>
                    </div>
                    {!a.is_resolved && (
                      <Button size="sm" variant="secondary" onClick={() => handleResolveAlert(a.id)}>
                        Mark Resolved
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Behavioral Anomaly Detection */}
          <section className="card p-6 space-y-4">
            <div className="flex items-center gap-3">
              <Cpu className="w-6 h-6 text-neutral-900" />
              <div>
                <h2 className="text-lg font-semibold text-neutral-900">Behavioral Anomaly Detection (24h)</h2>
                <p className="text-xs text-neutral-500">
                  Statistical risk scoring across failed logins, denied shares, IP hopping, and download bursts.
                </p>
              </div>
            </div>
            {anomalies.length === 0 ? (
              <p className="text-xs text-neutral-500">No behavioral data recorded in the last 24 hours.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {anomalies.map((a) => (
                  <div key={a.actor_email} className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-neutral-900 truncate">{a.actor_email}</span>
                      <span
                        className={`px-2 py-0.5 rounded uppercase font-semibold shrink-0 ${
                          a.risk_level === "critical" || a.risk_level === "high"
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : a.risk_level === "medium"
                            ? "bg-amber-50 text-amber-800 border border-amber-200"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        }`}
                      >
                        {a.risk_level} ({a.risk_score}/100)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-neutral-200 overflow-hidden">
                      <div
                        className={`h-full ${
                          a.risk_score >= 50 ? "bg-rose-500" : a.risk_score >= 25 ? "bg-amber-500" : "bg-emerald-500"
                        }`}
                        style={{ width: `${Math.max(4, a.risk_score)}%` }}
                      />
                    </div>
                    <p className="text-neutral-500">{a.factors.join(" • ")}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 2. Key Management & Rotation */}
          <section className="card p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <KeyRound className="w-6 h-6 text-neutral-900" />
                <div>
                  <h2 className="text-lg font-semibold text-neutral-900">
                    AES-256 Envelope Key Management
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Derives a new HKDF-SHA256 Master KEK and re-wraps file DEKs without re-uploading files.
                  </p>
                </div>
              </div>

              <Button
                icon={<RefreshCw className="w-4 h-4" />}
                onClick={() => setConfirmRotate(true)}
              >
                Rotate Master Key
              </Button>
            </div>

            {activeKey && (
              <div className="p-3.5 rounded-xl bg-neutral-50 border border-emerald-200 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-emerald-700 font-semibold">Active KEK: {activeKey.version_label}</span>
                  <span className="text-neutral-500 ml-3 font-mono">
                    SHA-256: {activeKey.fingerprint.slice(0, 24)}...
                  </span>
                </div>
                <span className="text-neutral-500">
                  Wrapped versions: <strong className="text-neutral-900">{activeKey.wrapped_file_versions}</strong>
                </span>
              </div>
            )}

            <div className="overflow-x-auto border border-neutral-200 rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-neutral-50 text-neutral-500 uppercase border-b border-neutral-200">
                  <tr>
                    <th className="px-4 py-2.5">Version</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Fingerprint</th>
                    <th className="px-4 py-2.5">Wrapped Versions</th>
                    <th className="px-4 py-2.5">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {keys.map((k) => (
                    <tr key={k.id}>
                      <td className="px-4 py-2.5 font-mono font-semibold text-neutral-900">{k.version_label}</td>
                      <td className="px-4 py-2.5">
                        {k.is_active ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">Active</span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-500">Retired</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-neutral-500">{k.fingerprint.slice(0, 24)}...</td>
                      <td className="px-4 py-2.5 text-neutral-700">{k.wrapped_file_versions}</td>
                      <td className="px-4 py-2.5 text-neutral-500">{timeAgo(k.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. System Audit Logs */}
          <section className="card p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ClipboardList className="w-6 h-6 text-neutral-900" />
                <div>
                  <h2 className="text-lg font-semibold text-neutral-900">System Audit Logs</h2>
                  <p className="text-xs text-neutral-500">
                    Immutable trail of authentication, uploads, downloads, shares, and key rotations.
                  </p>
                </div>
              </div>

              <div className="flex gap-2">
                <select
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-800"
                >
                  <option value="">All Actions</option>
                  <option value="LOGIN_SUCCESS">LOGIN_SUCCESS</option>
                  <option value="LOGIN_FAILED">LOGIN_FAILED</option>
                  <option value="FILE_UPLOAD">FILE_UPLOAD</option>
                  <option value="FILE_DOWNLOAD">FILE_DOWNLOAD</option>
                  <option value="SHARE_CREATED">SHARE_CREATED</option>
                  <option value="SHARE_ACCESSED">SHARE_ACCESSED</option>
                  <option value="SHARE_DENIED">SHARE_DENIED</option>
                  <option value="KEY_ROTATED">KEY_ROTATED</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl bg-neutral-50 border border-neutral-200 text-xs text-neutral-800"
                >
                  <option value="">All Statuses</option>
                  <option value="success">success</option>
                  <option value="failed">failed</option>
                  <option value="blocked">blocked</option>
                  <option value="warning">warning</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto border border-neutral-200 rounded-xl max-h-96 overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-neutral-50 text-neutral-500 uppercase border-b border-neutral-200 sticky top-0">
                  <tr>
                    <th className="px-3 py-2.5">When</th>
                    <th className="px-3 py-2.5">Action</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Actor</th>
                    <th className="px-3 py-2.5">IP</th>
                    <th className="px-3 py-2.5">Resource</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {logs.map((l) => (
                    <tr key={l.id} className="hover:bg-neutral-50">
                      <td className="px-3 py-2.5 text-neutral-500 whitespace-nowrap">{timeAgo(l.created_at)}</td>
                      <td className="px-3 py-2.5 font-mono text-neutral-800">{l.action}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded ${
                            l.status === "success"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : l.status === "failed" || l.status === "blocked"
                              ? "bg-rose-50 text-rose-700 border border-rose-200"
                              : "bg-amber-50 text-amber-800 border border-amber-200"
                          }`}
                        >
                          {l.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-neutral-700">{l.actor_email || "-"}</td>
                      <td className="px-3 py-2.5 text-neutral-500 font-mono">{l.ip_address || "-"}</td>
                      <td className="px-3 py-2.5 text-neutral-500">
                        {l.resource_type ? `${l.resource_type}${l.resource_id ? ` #${l.resource_id}` : ""}` : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>

      <ConfirmDialog
        open={confirmRotate}
        onClose={() => setConfirmRotate(false)}
        title="Rotate Master Encryption Key?"
        message="This will derive a new Master Key version via HKDF-SHA256 and re-wrap all your existing file Data Encryption Keys (DEKs). Your files remain readable without re-uploading."
        confirmLabel="Rotate Key"
        danger={false}
        onConfirm={handleConfirmRotate}
      />
    </div>
  );
}
