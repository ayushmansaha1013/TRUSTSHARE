"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Cpu,
  HardDrive,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, {
  API_BASE_URL,
  AnomalyScoreItem,
  apiError,
  EventBusLogItem,
  ExternalDispatchItem,
  formatBytes,
  getStoredUser,
  saveAuth,
  timeAgo,
  UserProfile,
} from "@/lib/api";

interface AdminOverviewData {
  users_total: number;
  users_by_role: Record<string, number>;
  orgs_total: number;
  files_total: number;
  versions_total: number;
  storage_bytes: number;
  shares_total: number;
  audit_logs_total: number;
  open_alerts: number;
  event_bus_count: number;
  external_dispatches_count: number;
  rate_limit_per_minute: number;
  captcha_enabled: boolean;
  services: { name: string; category: string; status: string; detail: string }[];
}

interface AdminOrgRow {
  id: number;
  name: string;
  slug: string;
  owner_email: string | null;
  member_count: number;
  file_count: number;
  created_at: string;
}

type AdminTab = "overview" | "users" | "orgs" | "anomalies" | "events";

export default function AdminDashboardPage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [hasAdmin, setHasAdmin] = useState<boolean | null>(null);
  const [tab, setTab] = useState<AdminTab>("overview");
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [orgs, setOrgs] = useState<AdminOrgRow[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyScoreItem[]>([]);
  const [events, setEvents] = useState<EventBusLogItem[]>([]);
  const [externalLogs, setExternalLogs] = useState<ExternalDispatchItem[]>([]);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<UserProfile | null>(null);
  const [bootstrapping, setBootstrapping] = useState(false);

  const loadAdminData = useCallback(async () => {
    try {
      const [ovRes, uRes, oRes, aRes, eRes, exRes] = await Promise.all([
        api.get<AdminOverviewData>("/api/admin/overview"),
        api.get<UserProfile[]>("/api/admin/users"),
        api.get<AdminOrgRow[]>("/api/admin/organizations"),
        api.get<AnomalyScoreItem[]>("/api/admin/anomalies"),
        api.get<EventBusLogItem[]>("/api/admin/event-bus"),
        api.get<ExternalDispatchItem[]>("/api/admin/external-services"),
      ]);
      setOverview(ovRes.data);
      setUsers(uRes.data);
      setOrgs(oRes.data);
      setAnomalies(aRes.data);
      setEvents(eRes.data);
      setExternalLogs(exRes.data);
    } catch (err) {
      toast.error(apiError(err, "Failed to load admin data."));
    }
  }, [toast]);

  useEffect(() => {
    if (!localStorage.getItem("ts_access_token")) {
      router.replace("/login");
      return;
    }
    const stored = getStoredUser();
    setUser(stored);
    api.get<{ has_admin: boolean }>("/api/auth/has-admin").then((res) => setHasAdmin(res.data.has_admin));
    if (stored?.role === "admin") {
      loadAdminData();
    }
  }, [loadAdminData, router]);

  const handleBootstrapAdmin = async () => {
    setBootstrapping(true);
    try {
      const res = await api.post("/api/auth/bootstrap-admin");
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      setUser(res.data.user);
      setHasAdmin(true);
      toast.success("Admin role initialized for your account.");
      loadAdminData();
    } catch (err) {
      toast.error(apiError(err, "Could not initialize admin."));
    } finally {
      setBootstrapping(false);
    }
  };

  const handleChangeUserRole = async (
    target: UserProfile,
    role: "admin" | "organization" | "user" | "guest"
  ) => {
    try {
      await api.patch(`/api/admin/users/${target.id}/role`, { role });
      toast.success(`Updated ${target.email} to ${role}.`);
      loadAdminData();
    } catch (err) {
      toast.error(apiError(err, "Failed to update role."));
    }
  };

  const handleResetUserMfa = async (target: UserProfile) => {
    try {
      const res = await api.post(`/api/admin/users/${target.id}/reset-mfa`);
      toast.info(res.data.message);
      loadAdminData();
    } catch (err) {
      toast.error(apiError(err, "Failed to reset 2FA."));
    }
  };

  if (user?.role !== "admin") {
    return (
      <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
        <Navbar user={user} />
        <main className="max-w-xl mx-auto px-4 py-16">
          <div className="card p-8 text-center space-y-4">
            <ShieldAlert className="w-10 h-10 text-neutral-900 mx-auto" />
            {hasAdmin === false ? (
              <>
                <h1 className="text-xl font-bold text-neutral-900">Initialize Admin Account</h1>
                <p className="text-sm text-neutral-500">
                  No administrator exists yet. Perform this one-time setup to promote{" "}
                  <strong className="text-neutral-900">{user?.email}</strong> to <strong>Admin</strong> and unlock the Admin Dashboard.
                </p>
                <Button onClick={handleBootstrapAdmin} loading={bootstrapping}>
                  Promote Myself to Admin
                </Button>
              </>
            ) : (
              <>
                <h1 className="text-xl font-bold text-neutral-900">Admin Access Required</h1>
                <p className="text-sm text-neutral-500">
                  Your current role is <strong className="uppercase text-neutral-800">{user?.role}</strong>. Ask an administrator to grant access.
                </p>
                <Button variant="secondary" onClick={() => router.push("/dashboard")}>
                  Back to Files
                </Button>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6">
        <PageHeader
          title="Admin Dashboard"
          subtitle="Manage users, roles, teams, SIEM anomalies, event bus, and external services."
          action={
            <a
              href={`${API_BASE_URL}/api/metrics`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-neutral-100 border border-neutral-200 hover:bg-neutral-200/70 text-xs font-medium text-neutral-800"
            >
              <Activity className="w-4 h-4 text-emerald-600" />
              Prometheus Metrics
            </a>
          }
        />

        {/* KPI Row */}
        {overview && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <div className="card p-4 space-y-1">
              <div className="flex justify-between text-xs text-neutral-500">
                <span>Users</span>
                <Users className="w-4 h-4 text-neutral-900" />
              </div>
              <div className="text-2xl font-bold text-neutral-900">{overview.users_total}</div>
              <div className="text-xs text-neutral-500">
                {overview.users_by_role.admin || 0} admin • {overview.users_by_role.organization || 0} org •{" "}
                {overview.users_by_role.user || 0} user • {overview.users_by_role.guest || 0} external
              </div>
            </div>
            <div className="card p-4 space-y-1">
              <div className="flex justify-between text-xs text-neutral-500">
                <span>Teams / Orgs</span>
                <Server className="w-4 h-4 text-sky-600" />
              </div>
              <div className="text-2xl font-bold text-neutral-900">{overview.orgs_total}</div>
              <div className="text-xs text-neutral-500">{overview.shares_total} share links total</div>
            </div>
            <div className="card p-4 space-y-1">
              <div className="flex justify-between text-xs text-neutral-500">
                <span>Encrypted Storage</span>
                <HardDrive className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-bold text-neutral-900">{formatBytes(overview.storage_bytes)}</div>
              <div className="text-xs text-neutral-500">
                {overview.files_total} files • {overview.versions_total} versions
              </div>
            </div>
            <div className="card p-4 space-y-1">
              <div className="flex justify-between text-xs text-neutral-500">
                <span>SIEM &amp; Event Bus</span>
                <ShieldCheck className="w-4 h-4 text-rose-600" />
              </div>
              <div className="text-2xl font-bold text-neutral-900">{overview.open_alerts} open alerts</div>
              <div className="text-xs text-neutral-500">
                {overview.event_bus_count} events • {overview.rate_limit_per_minute} req/min limit
              </div>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 mb-5">
          {(
            [
              { id: "overview", label: "Architecture Services" },
              { id: "users", label: "Users & Roles" },
              { id: "orgs", label: "Teams / Orgs" },
              { id: "anomalies", label: "Anomaly Detection" },
              { id: "events", label: "Event Bus & External" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition ${
                tab === t.id
                  ? "bg-neutral-900 text-white font-semibold"
                  : "bg-white border border-neutral-200 text-neutral-700 hover:text-neutral-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Overview: Live Architecture Services */}
        {tab === "overview" && overview && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {overview.services.map((svc) => (
              <div key={svc.name} className="card p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-neutral-900">{svc.name}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] uppercase font-semibold ${
                      svc.status === "online" || svc.status === "configured" || svc.status === "enabled"
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-amber-50 text-amber-800 border border-amber-200"
                    }`}
                  >
                    {svc.status.replace("_", " ")}
                  </span>
                </div>
                <div className="text-[11px] text-neutral-800 font-medium">{svc.category}</div>
                <p className="text-xs text-neutral-500">{svc.detail}</p>
              </div>
            ))}
          </div>
        )}

        {/* Users & Roles */}
        {tab === "users" && (
          <div className="card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-neutral-50 text-neutral-500 uppercase border-b border-neutral-200">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">MFA</th>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-neutral-900">{u.full_name}</div>
                      <div className="text-neutral-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={u.role}
                        onChange={(e) =>
                          handleChangeUserRole(
                            u,
                            e.target.value as "admin" | "organization" | "user" | "guest"
                          )
                        }
                        className="h-8 px-2 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-800"
                      >
                        <option value="admin">admin</option>
                        <option value="organization">organization</option>
                        <option value="user">user (individual)</option>
                        <option value="guest">guest (external)</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-neutral-700">
                      <div className="flex items-center gap-2">
                        <span>{u.mfa_enabled ? "Enabled" : "Off"}</span>
                        {u.mfa_enabled && (
                          <button
                            type="button"
                            onClick={() => handleResetUserMfa(u)}
                            className="px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[10px] font-semibold"
                          >
                            Reset 2FA
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-neutral-500">{u.oauth_provider || "local"}</td>
                    <td className="px-4 py-3 text-right">
                      {u.id !== user.id && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmDeleteUser(u)}
                          aria-label={`Delete ${u.email}`}
                        >
                          <Trash2 className="w-4 h-4 text-rose-600" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Teams / Organizations */}
        {tab === "orgs" && (
          <div className="card overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-neutral-50 text-neutral-500 uppercase border-b border-neutral-200">
                <tr>
                  <th className="px-4 py-3">Organization</th>
                  <th className="px-4 py-3">Owner</th>
                  <th className="px-4 py-3">Members</th>
                  <th className="px-4 py-3">Shared Files</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {orgs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-neutral-500">
                      No organizations created yet.
                    </td>
                  </tr>
                ) : (
                  orgs.map((o) => (
                    <tr key={o.id}>
                      <td className="px-4 py-3 font-medium text-neutral-900">{o.name}</td>
                      <td className="px-4 py-3 text-neutral-700">{o.owner_email || "-"}</td>
                      <td className="px-4 py-3 text-neutral-700">{o.member_count}</td>
                      <td className="px-4 py-3 text-neutral-700">{o.file_count}</td>
                      <td className="px-4 py-3 text-neutral-500">{timeAgo(o.created_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Anomaly Detection */}
        {tab === "anomalies" && (
          <div className="card p-5 space-y-4">
            <div className="flex items-center gap-2 text-neutral-900 font-semibold text-sm">
              <Cpu className="w-4 h-4 text-neutral-900" />
              <span>Statistical Behavioral Anomaly Scores (24h Window)</span>
            </div>
            {anomalies.length === 0 ? (
              <p className="text-xs text-neutral-500">No recent user activity to score yet.</p>
            ) : (
              <div className="space-y-3">
                {anomalies.map((a) => (
                  <div key={a.actor_email} className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-neutral-900">{a.actor_email}</span>
                      <span
                        className={`px-2 py-0.5 rounded uppercase font-semibold ${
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
                    <div className="h-2 w-full rounded-full bg-neutral-200 overflow-hidden">
                      <div
                        className={`h-full ${
                          a.risk_score >= 50 ? "bg-rose-500" : a.risk_score >= 25 ? "bg-amber-500" : "bg-emerald-500"
                        }`}
                        style={{ width: `${Math.max(4, a.risk_score)}%` }}
                      />
                    </div>
                    <div className="text-xs text-neutral-500">{a.factors.join(" • ")}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Event Bus & External Services */}
        {tab === "events" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card p-5 space-y-3">
              <h3 className="text-sm font-semibold text-neutral-900">Event Bus Queue Logs</h3>
              <div className="max-h-96 overflow-y-auto divide-y divide-neutral-200">
                {events.map((ev) => (
                  <div key={ev.id} className="py-2.5 text-xs flex justify-between gap-2">
                    <div>
                      <span className="font-mono text-neutral-800">{ev.event_type}</span>
                      <span className="text-neutral-500 ml-2">{ev.source_service}</span>
                    </div>
                    <span className="text-neutral-500 whitespace-nowrap">{timeAgo(ev.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="card p-5 space-y-3">
              <h3 className="text-sm font-semibold text-neutral-900">External Services (SendGrid Email / FCM Push)</h3>
              <div className="max-h-96 overflow-y-auto divide-y divide-neutral-200">
                {externalLogs.length === 0 ? (
                  <p className="text-xs text-neutral-500 py-4">No external dispatches queued yet.</p>
                ) : (
                  externalLogs.map((ex) => (
                    <div key={ex.id} className="py-2.5 text-xs space-y-0.5">
                      <div className="flex justify-between gap-2">
                        <span className="uppercase font-semibold text-sky-700">{ex.service}</span>
                        <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-700 text-[10px]">
                          {ex.status}
                        </span>
                      </div>
                      <div className="text-neutral-700 truncate">{ex.subject}</div>
                      <div className="text-neutral-500">{ex.recipient || "-"} • {timeAgo(ex.created_at)}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(confirmDeleteUser)}
        onClose={() => setConfirmDeleteUser(null)}
        title="Delete user account?"
        message={`This will permanently delete "${confirmDeleteUser?.email || ""}" and all their files and sessions.`}
        confirmLabel="Delete User"
        onConfirm={async () => {
          if (!confirmDeleteUser) return;
          await api.delete(`/api/admin/users/${confirmDeleteUser.id}`);
          toast.info("User deleted.");
          loadAdminData();
        }}
      />
    </div>
  );
}
