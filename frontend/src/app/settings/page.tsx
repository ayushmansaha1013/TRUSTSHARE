"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Copy, KeyRound, Laptop, ShieldCheck } from "lucide-react";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, { apiError, getStoredUser, saveAuth, timeAgo, UserProfile } from "@/lib/api";

interface SessionItem {
  id: number;
  ip_address: string | null;
  user_agent: string | null;
  is_revoked: boolean;
  expires_at: string;
  created_at: string;
}

export default function SettingsPage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [mfaQr, setMfaQr] = useState("");
  const [mfaSecret, setMfaSecret] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [confirmRevokeSess, setConfirmRevokeSess] = useState<SessionItem | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const [meRes, sessRes] = await Promise.all([
        api.get<UserProfile>("/api/auth/me"),
        api.get<SessionItem[]>("/api/auth/sessions"),
      ]);
      setUser(meRes.data);
      const access = localStorage.getItem("ts_access_token") || "";
      const refresh = localStorage.getItem("ts_refresh_token") || "";
      if (access && refresh) saveAuth(access, refresh, meRes.data);
      setSessions(sessRes.data);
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
    loadSettings();
  }, [loadSettings, router]);

  const handleSetupMfa = async () => {
    const res = await api.post("/api/auth/mfa/setup");
    setMfaQr(res.data.qr_code_data_url);
    setMfaSecret(res.data.secret);
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    try {
      const res = await api.post("/api/auth/mfa/verify", { code: mfaCode });
      toast.success(res.data.message);
      if (Array.isArray(res.data.backup_codes)) {
        setBackupCodes(res.data.backup_codes);
      }
      setMfaQr("");
      setMfaCode("");
      loadSettings();
    } catch (err) {
      toast.error(apiError(err, "Invalid 6-digit MFA code."));
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    try {
      const res = await api.post("/api/auth/mfa/disable", { code: mfaCode });
      toast.info(res.data.message);
      setMfaCode("");
      setBackupCodes([]);
      loadSettings();
    } catch (err) {
      toast.error(apiError(err, "Invalid 6-digit MFA code."));
    } finally {
      setMfaBusy(false);
    }
  };

  const handleConfirmRevokeSession = async () => {
    if (!confirmRevokeSess) return;
    await api.delete(`/api/auth/sessions/${confirmRevokeSess.id}`);
    toast.info("Session revoked.");
    loadSettings();
  };

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-4xl mx-auto px-4 py-6">
        <PageHeader
          title="Security Settings"
          subtitle="Manage Two-Factor Authentication (TOTP) and active login sessions."
        />

        <div className="space-y-6">
          {/* 1. MFA Card */}
          <section className="card p-6 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <KeyRound className="w-6 h-6 text-neutral-900" />
                <div>
                  <h2 className="text-lg font-semibold text-neutral-900">Two-Factor Authentication (TOTP)</h2>
                  <p className="text-xs text-neutral-500">
                    Works with Google Authenticator, Authy, or Microsoft Authenticator.
                  </p>
                </div>
              </div>
              <span
                className={`px-3 py-1 rounded-lg text-xs font-medium shrink-0 ${
                  user?.mfa_enabled
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200 border border-emerald-200"
                    : "bg-neutral-100 text-neutral-500"
                }`}
              >
                {user?.mfa_enabled ? "Enabled" : "Disabled"}
              </span>
            </div>

            {!user?.mfa_enabled ? (
              !mfaQr ? (
                <Button onClick={handleSetupMfa}>Enable Two-Factor Auth</Button>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-center pt-2">
                  <div className="sm:col-span-4 flex flex-col items-center gap-2">
                    <span className="text-xs font-medium text-neutral-800">1. Scan QR code</span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={mfaQr} alt="MFA QR Code" className="w-40 h-40 rounded-xl bg-white p-2" />
                    <code className="text-[11px] text-neutral-500 break-all text-center">{mfaSecret}</code>
                  </div>

                  <form onSubmit={handleVerifyMfa} className="sm:col-span-8 space-y-3">
                    <div className="text-xs font-medium text-neutral-800">
                      2. Enter the 6-digit code from your app
                    </div>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      placeholder="123456"
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      className="input tracking-widest max-w-xs"
                    />
                    <div className="text-xs text-neutral-500 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>3. Your account is protected on every future login.</span>
                    </div>
                    <div className="pt-1 flex gap-2">
                      <Button variant="secondary" onClick={() => setMfaQr("")}>
                        Cancel
                      </Button>
                      <Button type="submit" loading={mfaBusy}>
                        Verify &amp; Activate
                      </Button>
                    </div>
                  </form>
                </div>
              )
            ) : (
              <div className="space-y-4">
                {backupCodes.length > 0 && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-amber-900">
                          Save Your 6 One-Time Backup Recovery Codes
                        </div>
                        <p className="text-[11px] text-amber-800">
                          Shown once. Use any code on the login page if you lose access to your authenticator app.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Copy className="w-3.5 h-3.5" />}
                        onClick={() => {
                          navigator.clipboard.writeText(backupCodes.join("\n"));
                          toast.success("Backup codes copied.");
                        }}
                      >
                        Copy
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {backupCodes.map((code) => (
                        <code
                          key={code}
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 text-xs font-mono font-semibold text-neutral-900 text-center"
                        >
                          {code}
                        </code>
                      ))}
                    </div>
                  </div>
                )}

                <form onSubmit={handleDisableMfa} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center max-w-md">
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="Enter 6-digit code to disable"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    className="input flex-1"
                  />
                  <Button type="submit" variant="danger" loading={mfaBusy}>
                    Disable MFA
                  </Button>
                </form>
              </div>
            )}
          </section>

          {/* 2. Active Sessions Card */}
          <section className="card p-6 space-y-4">
            <div className="flex items-center gap-3">
              <Laptop className="w-6 h-6 text-neutral-900" />
              <div>
                <h2 className="text-lg font-semibold text-neutral-900">Active Login Sessions</h2>
                <p className="text-xs text-neutral-500">
                  Revoke any unrecognized or old session immediately.
                </p>
              </div>
            </div>

            <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-xl overflow-hidden">
              {sessions.map((s, idx) => (
                <div key={s.id} className="p-3.5 flex items-center justify-between gap-3 text-xs bg-neutral-50">
                  <div>
                    <div className="flex items-center gap-2 text-neutral-800 font-medium flex-wrap">
                      <ShieldCheck className="w-4 h-4 text-neutral-500" />
                      <span>IP: {s.ip_address || "localhost"}</span>
                      {idx === 0 && !s.is_revoked && (
                        <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-800 border border-neutral-200">Current</span>
                      )}
                      {s.is_revoked ? (
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">Revoked</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">Active</span>
                      )}
                    </div>
                    <div className="text-neutral-500 truncate max-w-md mt-1">
                      {s.user_agent || "Unknown device"} • Signed in {timeAgo(s.created_at)}
                    </div>
                  </div>
                  {!s.is_revoked && (
                    <Button size="sm" variant="danger" onClick={() => setConfirmRevokeSess(s)}>
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(confirmRevokeSess)}
        onClose={() => setConfirmRevokeSess(null)}
        title="Revoke login session?"
        message={`This will immediately sign out the session from IP ${confirmRevokeSess?.ip_address || "localhost"}.`}
        confirmLabel="Revoke Session"
        onConfirm={handleConfirmRevokeSession}
      />
    </div>
  );
}
