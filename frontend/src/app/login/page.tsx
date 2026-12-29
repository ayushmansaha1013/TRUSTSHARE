"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import VaultVisual3D from "@/components/VaultVisual3D";
import { useToast } from "@/components/ui/Toast";
import api, { apiError, CaptchaChallenge, saveAuth } from "@/lib/api";
import { AppRole, DEMO_PASSWORD, getHomeRoute, getRoleMeta, ROLE_LIST } from "@/lib/roles";

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();

  const [selectedRole, setSelectedRole] = useState<AppRole>("user");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const activeMeta = getRoleMeta(selectedRole);

  useEffect(() => {
    api
      .get<CaptchaChallenge>("/api/auth/captcha")
      .then((res) => setCaptcha(res.data))
      .catch(() => {});
  }, []);

  // Forgot password modal
  const [showReset, setShowReset] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetOtp, setResetOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [devOtpHint, setDevOtpHint] = useState("");
  const [resetBusy, setResetBusy] = useState(false);

  // Google OAuth Demo modal
  const [showOAuthDemo, setShowOAuthDemo] = useState(false);
  const [oauthEmail, setOauthEmail] = useState("individual@trustshare.app");
  const [oauthName, setOauthName] = useState("Demo User");

  const handleSelectRole = (role: AppRole) => {
    setSelectedRole(role);
    setError("");
    setMfaRequired(false);
  };

  const handleFillDemo = () => {
    setEmail(activeMeta.demoEmail);
    setPassword(DEMO_PASSWORD);
    setError("");
    setMfaRequired(false);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.post("/api/auth/login", {
        email,
        password,
        expected_role: selectedRole,
        mfa_code: mfaRequired ? mfaCode : null,
        captcha_token: captcha?.enabled ? captcha.token : null,
        captcha_answer: captcha?.enabled ? captchaAnswer : null,
      });
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      toast.success(`Signed in as ${getRoleMeta(res.data.user.role).label}.`);
      router.push(getHomeRoute(res.data.user.role));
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
      toast.error("Could not initialize Google OAuth2.");
    }
  };

  const handleGoogleDemoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.post("/api/auth/oauth/google/demo", {
        email: oauthEmail,
        full_name: oauthName,
      });
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      toast.success("Signed in with Google Demo OAuth2.");
      router.push(getHomeRoute(res.data.user.role));
    } catch (err) {
      toast.error(apiError(err, "OAuth demo login failed."));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    if (!resetEmail) {
      toast.error("Enter your email address first.");
      return;
    }
    try {
      const res = await api.post("/api/auth/forgot-password", { email: resetEmail });
      toast.info(res.data.message);
      if (res.data.dev_otp) setDevOtpHint(`Demo OTP: ${res.data.dev_otp}`);
    } catch (err) {
      toast.error(apiError(err, "Could not generate OTP."));
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetBusy(true);
    try {
      const res = await api.post("/api/auth/reset-password", {
        email: resetEmail,
        otp: resetOtp,
        new_password: newPassword,
      });
      toast.success(res.data.message);
      setShowReset(false);
    } catch (err) {
      toast.error(apiError(err, "Password reset failed."));
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="min-h-screen auth-bg-grid grid grid-cols-1 lg:grid-cols-12">
      {/* Left Brand Panel — Single 3D showcase, zero duplicate role controls */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between p-12 border-r border-neutral-200/70 bg-white/60 backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#1e3a5f] text-white flex items-center justify-center shadow-[0_8px_18px_-6px_rgba(30,58,95,0.55)]">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <span className="text-xl font-bold text-neutral-900 tracking-tight">TrustShare</span>
        </div>

        <div className="space-y-4 max-w-md">
          <h2 className="text-3xl font-bold text-neutral-900 leading-tight tracking-tight">
            Encrypted file sharing, built with depth.
          </h2>
          <p className="text-sm text-neutral-600 leading-relaxed">
            Every document is locked with a unique AES-256-GCM key before leaving your backend. Four distinct role views keep access strict and effortless.
          </p>
          <VaultVisual3D />
        </div>

        <p className="text-xs text-neutral-500">AES-256-GCM • TOTP MFA • Real-Time Audit Trails</p>
      </aside>

      {/* Right 3D Elevated Sign-In Card */}
      <main className="lg:col-span-7 flex items-center justify-center p-6">
        <div className="w-full max-w-[460px] surface-3d p-7 sm:p-9 animate-slide-up">
          <div className="flex items-center gap-2.5 mb-5 lg:hidden">
            <div className="w-8 h-8 rounded-lg bg-[#1e3a5f] text-white flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </div>
            <span className="text-lg font-bold text-neutral-900">TrustShare</span>
          </div>

          <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Sign in</h1>
          <p className="text-sm text-neutral-500 mt-1">Select your role and enter your credentials.</p>

          {/* Single clean text-only segmented role selector (zero redundant icons) */}
          <div
            role="tablist"
            aria-label="Portal role"
            className="mt-5 p-1 rounded-xl bg-neutral-100 border border-neutral-200/80 grid grid-cols-4 gap-1"
          >
            {ROLE_LIST.map((r) => {
              const active = selectedRole === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectRole(r.id)}
                  className={`py-2 px-1 rounded-lg text-xs font-medium cursor-pointer transition whitespace-nowrap ${
                    active
                      ? "bg-white text-neutral-900 font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.12)]"
                      : "text-neutral-500 hover:text-neutral-900"
                  }`}
                >
                  {r.shortLabel}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 mb-5 flex items-center justify-between gap-3 text-xs text-neutral-500">
            <span className="leading-snug">{activeMeta.description}</span>
            <button
              type="button"
              onClick={handleFillDemo}
              className="shrink-0 font-semibold text-[#1e3a5f] hover:underline cursor-pointer"
            >
              Fill demo
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="label" htmlFor="login-email">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={activeMeta.demoEmail}
                  className="input pl-10"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-neutral-700" htmlFor="login-password">Password</label>
                <button
                  type="button"
                  onClick={() => setShowReset(true)}
                  className="text-xs font-medium text-[#1e3a5f] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                <input
                  id="login-password"
                  type={showPw ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="input pl-10 pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((p) => !p)}
                  aria-label={showPw ? "Hide password" : "Show password"}
                  className="absolute right-3 top-3 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mfaRequired && (
              <div>
                <label className="block text-xs font-medium text-amber-700 mb-1.5">
                  Authenticator 6-Digit Code or Backup Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-amber-600 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                  <input
                    type="text"
                    required
                    maxLength={12}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456 or ABCD-1234"
                    className="input pl-10 tracking-widest border-amber-400 focus:border-amber-400"
                  />
                </div>
              </div>
            )}

            {captcha?.enabled && captcha.mode === "local" && captcha.question && (
              <div>
                <label className="label">Anti-bot check: {captcha.question}</label>
                <input
                  type="text"
                  required
                  value={captchaAnswer}
                  onChange={(e) => setCaptchaAnswer(e.target.value)}
                  placeholder="Enter answer"
                  className="input"
                />
              </div>
            )}

            <Button type="submit" size="lg" fullWidth loading={loading}>
              Sign in as {activeMeta.label}
            </Button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-neutral-200/80" />
            <span className="text-[11px] font-medium text-neutral-400">OR</span>
            <div className="h-px flex-1 bg-neutral-200/80" />
          </div>

          <Button variant="secondary" fullWidth onClick={handleGoogleOAuth}>
            Continue with Google OAuth2
          </Button>

          <p className="mt-6 text-center text-sm text-neutral-500">
            New to TrustShare?{" "}
            <Link href="/register" className="text-[#1e3a5f] hover:underline font-semibold">
              Create an account
            </Link>
          </p>
        </div>
      </main>

      {/* Password Recovery Modal */}
      <Modal
        open={showReset}
        onClose={() => setShowReset(false)}
        title="Reset Password (OTP)"
        description="Request a 6-digit one-time recovery code."
      >
        <div className="space-y-4">
          <div className="flex gap-2">
            <input
              type="email"
              placeholder="Enter your email"
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              className="input flex-1"
            />
            <Button variant="secondary" onClick={handleRequestOtp}>
              Send OTP
            </Button>
          </div>
          {devOtpHint && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono">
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
              className="input"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="New password (min 8 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="input"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setShowReset(false)}>
                Close
              </Button>
              <Button type="submit" loading={resetBusy}>
                Reset Password
              </Button>
            </div>
          </form>
        </div>
      </Modal>

      {/* OAuth2 Local Demo Modal */}
      <Modal
        open={showOAuthDemo}
        onClose={() => setShowOAuthDemo(false)}
        title="Google OAuth2 (Local Demo)"
        description="Sign in with a simulated Google OAuth2 profile."
      >
        <form onSubmit={handleGoogleDemoSubmit} className="space-y-3">
          <div>
            <label className="label">Google Email</label>
            <input
              type="email"
              required
              value={oauthEmail}
              onChange={(e) => setOauthEmail(e.target.value)}
              className="input"
            />
          </div>
          <div>
            <label className="label">Full Name</label>
            <input
              type="text"
              required
              value={oauthName}
              onChange={(e) => setOauthName(e.target.value)}
              className="input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setShowOAuthDemo(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={loading}>
              Sign In via Demo OAuth2
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
