"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck, Lock, Mail, KeyRound } from "lucide-react";
import api, { saveAuth } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Forgot password state
  const [showReset, setShowReset] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetOtp, setResetOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [devOtpHint, setDevOtpHint] = useState("");
  const [resetMsg, setResetMsg] = useState("");

  // Google OAuth Demo modal state
  const [showOAuthDemo, setShowOAuthDemo] = useState(false);
  const [oauthEmail, setOauthEmail] = useState("student@trustshare.edu");
  const [oauthName, setOauthName] = useState("BTech Student");

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.post("/api/auth/login", {
        email,
        password,
        mfa_code: mfaRequired ? mfaCode : null,
      });
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      router.push("/dashboard");
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status?: number; data?: { detail?: string } } };
      const detail = axiosErr.response?.data?.detail || "Login failed.";
      if (axiosErr.response?.status === 403 && detail === "MFA_REQUIRED") {
        setMfaRequired(true);
        setError("Enter the 6-digit code from your authenticator app.");
      } else {
        setError(detail);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleOAuth = async () => {
    setError("");
    try {
      const res = await api.get("/api/auth/oauth/google");
      if (res.data.mode === "google" && res.data.auth_url) {
        window.location.href = res.data.auth_url;
      } else {
        setShowOAuthDemo(true);
      }
    } catch {
      setError("Failed to initialize Google OAuth2.");
    }
  };

  const handleGoogleDemoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await api.post("/api/auth/oauth/google/demo", {
        email: oauthEmail,
        full_name: oauthName,
      });
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      router.push("/dashboard");
    } catch {
      setError("OAuth demo login failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    setResetMsg("");
    setDevOtpHint("");
    try {
      const res = await api.post("/api/auth/forgot-password", { email: resetEmail });
      setResetMsg(res.data.message);
      if (res.data.dev_otp) {
        setDevOtpHint(`Demo OTP: ${res.data.dev_otp}`);
      }
    } catch {
      setResetMsg("Could not generate OTP.");
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetMsg("");
    try {
      const res = await api.post("/api/auth/reset-password", {
        email: resetEmail,
        otp: resetOtp,
        new_password: newPassword,
      });
      setResetMsg(res.data.message);
      setTimeout(() => setShowReset(false), 1200);
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { detail?: string } } };
      setResetMsg(axiosErr.response?.data?.detail || "Password reset failed.");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30">
            <ShieldCheck className="w-7 h-7 text-indigo-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">TrustShare</h1>
            <p className="text-xs text-slate-400">AES-256 Encrypted File Vault</p>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@college.edu"
                className="w-full pl-10 pr-3 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-10 pr-3 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {mfaRequired && (
            <div>
              <label className="block text-xs font-medium text-amber-300 mb-1.5">
                Authenticator 6-Digit MFA Code
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-amber-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  className="w-full pl-10 pr-3 py-2.5 rounded-lg bg-slate-950 border border-amber-500/50 text-sm text-white tracking-widest focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowReset(true)}
              className="text-xs text-indigo-400 hover:text-indigo-300"
            >
              Forgot password?
            </button>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-medium text-sm transition"
          >
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-800" />
          <span className="text-xs text-slate-500">OR</span>
          <div className="h-px flex-1 bg-slate-800" />
        </div>

        <button
          type="button"
          onClick={handleGoogleOAuth}
          className="w-full py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium text-sm transition"
        >
          Continue with Google OAuth2
        </button>

        <p className="mt-6 text-center text-sm text-slate-400">
          Don&apos;t have an account?{" "}
          <Link href="/register" className="text-indigo-400 hover:text-indigo-300 font-medium">
            Create one
          </Link>
        </p>
      </div>

      {/* Password Recovery Modal */}
      {showReset && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Password Recovery (OTP)</h2>
            <div className="flex gap-2">
              <input
                type="email"
                placeholder="Enter your email"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <button
                type="button"
                onClick={handleRequestOtp}
                className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
              >
                Send OTP
              </button>
            </div>
            {devOtpHint && (
              <div className="p-2.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-mono">
                {devOtpHint}
              </div>
            )}
            <form onSubmit={handleConfirmReset} className="space-y-3">
              <input
                type="text"
                required
                placeholder="6-digit OTP"
                value={resetOtp}
                onChange={(e) => setResetOtp(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="New password (min 8 chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              {resetMsg && <p className="text-xs text-slate-300">{resetMsg}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowReset(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-300"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white"
                >
                  Reset Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* OAuth2 Local Demo Modal */}
      {showOAuthDemo && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Google OAuth2 (Local Demo Mode)</h2>
            <p className="text-xs text-slate-400">
              Google Client ID is not configured in <code>.env</code>. Sign in with a simulated Google OAuth2 profile for local demonstration.
            </p>
            <form onSubmit={handleGoogleDemoSubmit} className="space-y-3">
              <input
                type="email"
                required
                value={oauthEmail}
                onChange={(e) => setOauthEmail(e.target.value)}
                placeholder="Google Email"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <input
                type="text"
                required
                value={oauthName}
                onChange={(e) => setOauthName(e.target.value)}
                placeholder="Full Name"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOAuthDemo(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white"
                >
                  Sign In via Demo OAuth2
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
