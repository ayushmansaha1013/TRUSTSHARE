"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Clock, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import api, { apiError, CaptchaChallenge, saveAuth } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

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
  const [oauthEmail, setOauthEmail] = useState("student@trustshare.edu");
  const [oauthName, setOauthName] = useState("Demo User");

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.post("/api/auth/login", {
        email,
        password,
        mfa_code: mfaRequired ? mfaCode : null,
        captcha_token: captcha?.enabled ? captcha.token : null,
        captcha_answer: captcha?.enabled ? captchaAnswer : null,
      });
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      toast.success("Welcome back!");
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
      router.push("/dashboard");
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
    <div className="min-h-screen bg-neutral-50 grid grid-cols-1 lg:grid-cols-12">
      {/* Left Brand Panel */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between p-12 bg-white border-r border-neutral-200">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-neutral-900 text-white border border-neutral-900 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <span className="text-xl font-bold text-neutral-900 tracking-tight">TrustShare</span>
        </div>

        <div className="space-y-6">
          <h2 className="text-3xl font-bold text-neutral-900 leading-tight">
            Share sensitive files with confidence.
          </h2>
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <Lock className="w-5 h-5 text-neutral-900 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-neutral-900">AES-256-GCM Encryption</div>
                <p className="text-xs text-neutral-500 mt-0.5">Every file gets its own unique key before storage.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Clock className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-neutral-900">Expiring &amp; Revocable Links</div>
                <p className="text-xs text-neutral-500 mt-0.5">Set passwords, download limits, or shut off links anytime.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Bell className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-neutral-900">Real-Time Security Alerts</div>
                <p className="text-xs text-neutral-500 mt-0.5">Automatic brute-force blocking and audit trails.</p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-neutral-500">TrustShare Secure Vault • AES-256-GCM</p>
      </aside>

      {/* Right Form Panel */}
      <main className="lg:col-span-7 flex items-center justify-center p-6">
        <div className="w-full max-w-md card p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6 lg:hidden">
            <ShieldCheck className="w-7 h-7 text-neutral-900" />
            <span className="text-xl font-bold text-neutral-900">TrustShare</span>
          </div>

          <h1 className="text-2xl font-bold text-neutral-900">Sign in</h1>
          <p className="text-sm text-neutral-500 mt-1 mb-6">Access your encrypted file vault.</p>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="label">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3.5" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="input pl-10"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-neutral-700">Password</label>
                <button
                  type="button"
                  onClick={() => setShowReset(true)}
                  className="text-xs text-neutral-900 hover:text-neutral-800"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3.5" />
                <input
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
                  className="absolute right-3 top-3 text-neutral-500 hover:text-neutral-700"
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mfaRequired && (
              <div>
                <label className="block text-xs font-medium text-amber-700 mb-1.5">
                  Authenticator 6-Digit MFA Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-amber-600 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456"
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
              Sign in
            </Button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-neutral-100" />
            <span className="text-xs text-neutral-500">OR</span>
            <div className="h-px flex-1 bg-neutral-100" />
          </div>

          <Button variant="secondary" fullWidth onClick={handleGoogleOAuth}>
            Continue with Google OAuth2
          </Button>

          <p className="mt-6 text-center text-sm text-neutral-500">
            New to TrustShare?{" "}
            <Link href="/register" className="text-neutral-900 hover:text-neutral-800 font-medium">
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
        description="Sign in with a simulated Google OAuth2 profile for localhost demos."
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
