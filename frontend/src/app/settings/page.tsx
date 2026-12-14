"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Laptop, ShieldCheck } from "lucide-react";
import Navbar from "@/components/Navbar";
import api, { getStoredUser, saveAuth, UserProfile } from "@/lib/api";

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
  const [user, setUser] = useState<UserProfile | null>(null);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [mfaQr, setMfaQr] = useState("");
  const [mfaSecret, setMfaSecret] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [msg, setMsg] = useState("");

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
    setMsg("");
    const res = await api.post("/api/auth/mfa/setup");
    setMfaQr(res.data.qr_code_data_url);
    setMfaSecret(res.data.secret);
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    try {
      const res = await api.post("/api/auth/mfa/verify", { code: mfaCode });
      setMsg(res.data.message);
      setMfaQr("");
      setMfaCode("");
      loadSettings();
    } catch {
      setMsg("Invalid 6-digit MFA code.");
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg("");
    try {
      const res = await api.post("/api/auth/mfa/disable", { code: mfaCode });
      setMsg(res.data.message);
      setMfaCode("");
      loadSettings();
    } catch {
      setMsg("Invalid 6-digit MFA code.");
    }
  };

  const handleRevokeSession = async (sessionId: number) => {
    await api.delete(`/api/auth/sessions/${sessionId}`);
    loadSettings();
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar user={user} />

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {/* MFA Section */}
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <KeyRound className="w-6 h-6 text-indigo-400" />
              <div>
                <h2 className="text-lg font-semibold text-white">Multi-Factor Authentication (TOTP)</h2>
                <p className="text-xs text-slate-400">
                  Protect your account with Google Authenticator or Authy.
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded text-xs font-medium ${
                user?.mfa_enabled
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {user?.mfa_enabled ? "MFA Enabled" : "MFA Disabled"}
            </span>
          </div>

          {msg && <p className="text-xs text-indigo-300">{msg}</p>}

          {!user?.mfa_enabled ? (
            !mfaQr ? (
              <button
                onClick={handleSetupMfa}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white"
              >
                Enable MFA (Generate QR Code)
              </button>
            ) : (
              <div className="flex flex-col sm:flex-row gap-6 items-start">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mfaQr} alt="MFA QR Code" className="w-40 h-40 rounded-lg bg-white p-2" />
                <form onSubmit={handleVerifyMfa} className="space-y-3 flex-1">
                  <p className="text-xs text-slate-300">
                    Scan the QR code in your authenticator app or enter secret:{" "}
                    <code className="text-indigo-300">{mfaSecret}</code>
                  </p>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="Enter 6-digit code"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-medium text-white"
                  >
                    Verify & Activate MFA
                  </button>
                </form>
              </div>
            )
          ) : (
            <form onSubmit={handleDisableMfa} className="flex gap-2 items-center max-w-sm">
              <input
                type="text"
                required
                maxLength={6}
                placeholder="6-digit code to disable"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-medium text-white"
              >
                Disable MFA
              </button>
            </form>
          )}
        </section>

        {/* Active Sessions Section */}
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <Laptop className="w-6 h-6 text-indigo-400" />
            <div>
              <h2 className="text-lg font-semibold text-white">Active Login Sessions</h2>
              <p className="text-xs text-slate-400">
                Revoke suspicious or old sessions immediately.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg">
            {sessions.map((s) => (
              <div key={s.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="flex items-center gap-2 text-slate-200 font-medium">
                    <ShieldCheck className="w-4 h-4 text-slate-400" />
                    <span>IP: {s.ip_address || "localhost"}</span>
                    {s.is_revoked ? (
                      <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">Revoked</span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">Active</span>
                    )}
                  </div>
                  <div className="text-slate-500 truncate max-w-md mt-0.5">
                    {s.user_agent || "Unknown device"} • Created {new Date(s.created_at).toLocaleString()}
                  </div>
                </div>
                {!s.is_revoked && (
                  <button
                    onClick={() => handleRevokeSession(s.id)}
                    className="px-3 py-1.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
