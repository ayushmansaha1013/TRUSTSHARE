"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck, User } from "lucide-react";
import Button from "@/components/ui/Button";
import VaultVisual3D from "@/components/VaultVisual3D";
import { useToast } from "@/components/ui/Toast";
import api, { apiError, CaptchaChallenge, saveAuth } from "@/lib/api";
import { AppRole, getHomeRoute, getRoleMeta, ROLE_LIST } from "@/lib/roles";

function getStrength(pw: string): { label: string; color: string; pct: string } {
  if (!pw) return { label: "", color: "bg-neutral-100", pct: "0%" };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: "Weak", color: "bg-rose-500", pct: "33%" };
  if (score <= 2) return { label: "Fair", color: "bg-amber-500", pct: "66%" };
  return { label: "Strong", color: "bg-emerald-500", pct: "100%" };
}

export default function RegisterPage() {
  const router = useRouter();
  const toast = useToast();

  const [fullName, setFullName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [adminCode, setAdminCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accountType, setAccountType] = useState<AppRole>("user");
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api
      .get<CaptchaChallenge>("/api/auth/captcha")
      .then((res) => setCaptcha(res.data))
      .catch(() => {});
  }, []);

  const strength = getStrength(password);
  const activeType = getRoleMeta(accountType);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.post("/api/auth/register", {
        full_name: fullName,
        email,
        password,
        account_type: accountType,
        organization_name: accountType === "organization" ? orgName.trim() || null : null,
        admin_code: accountType === "admin" ? adminCode.trim() || null : null,
        captcha_token: captcha?.enabled ? captcha.token : null,
        captcha_answer: captcha?.enabled ? captchaAnswer : null,
      });
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      toast.success("Account created! Welcome to TrustShare.");
      router.push(getHomeRoute(res.data.user.role));
    } catch (err) {
      setError(apiError(err, "Registration failed."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen auth-bg-grid grid grid-cols-1 lg:grid-cols-12">
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between p-12 border-r border-neutral-200/70 bg-white/60 backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#1e3a5f] text-white flex items-center justify-center shadow-[0_8px_18px_-6px_rgba(30,58,95,0.55)]">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          </div>
          <span className="text-xl font-bold text-neutral-900 tracking-tight">TrustShare</span>
        </div>

        <div className="space-y-4 max-w-md">
          <h2 className="text-3xl font-bold text-neutral-900 leading-tight tracking-tight">
            Your private vault in 30 seconds.
          </h2>
          <p className="text-sm text-neutral-600 leading-relaxed">
            Create an Individual account, launch an Organization workspace for your team, or join as a read-only External reviewer.
          </p>
          <VaultVisual3D />
        </div>

        <p className="text-xs text-neutral-500">AES-256-GCM • TOTP MFA • Audit Logging</p>
      </aside>

      <main className="lg:col-span-7 flex items-center justify-center p-6">
        <div className="w-full max-w-[460px] surface-3d p-7 sm:p-9 animate-slide-up">
          <div className="flex items-center gap-2.5 mb-5 lg:hidden">
            <div className="w-8 h-8 rounded-lg bg-[#1e3a5f] text-white flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </div>
            <span className="text-lg font-bold text-neutral-900">TrustShare</span>
          </div>

          <h1 className="text-2xl font-bold text-neutral-900 tracking-tight">Create account</h1>
          <p className="text-sm text-neutral-500 mt-1">Select your account type to get started.</p>

          {/* Single clean text-only segmented account type control */}
          <div
            role="tablist"
            aria-label="Account type"
            className="mt-5 p-1 rounded-xl bg-neutral-100 border border-neutral-200/80 grid grid-cols-4 gap-1"
          >
            {ROLE_LIST.map((t) => {
              const active = accountType === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setAccountType(t.id)}
                  className={`py-2 px-1 rounded-lg text-xs font-medium cursor-pointer transition whitespace-nowrap ${
                    active
                      ? "bg-white text-neutral-900 font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.12)]"
                      : "text-neutral-500 hover:text-neutral-900"
                  }`}
                >
                  {t.shortLabel}
                </button>
              );
            })}
          </div>
          <p className="mt-2.5 mb-5 text-xs text-neutral-500 leading-snug">{activeType.description}</p>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleRegister} className="space-y-4">
            {accountType === "organization" && (
              <div>
                <label className="label" htmlFor="reg-org">Organization Name</label>
                <div className="relative">
                  <Building2 className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                  <input
                    id="reg-org"
                    type="text"
                    required
                    minLength={2}
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Acme Security Corp"
                    className="input pl-10"
                  />
                </div>
              </div>
            )}

            {accountType === "admin" && (
              <div>
                <label className="label" htmlFor="reg-admin-code">Admin Setup Code (if configured)</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                  <input
                    id="reg-admin-code"
                    type="password"
                    value={adminCode}
                    onChange={(e) => setAdminCode(e.target.value)}
                    placeholder="Leave blank unless required"
                    className="input pl-10"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="label" htmlFor="reg-name">Full Name</label>
              <div className="relative">
                <User className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                <input
                  id="reg-name"
                  type="text"
                  required
                  minLength={2}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="input pl-10"
                />
              </div>
            </div>

            <div>
              <label className="label" htmlFor="reg-email">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                <input
                  id="reg-email"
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
              <label className="label" htmlFor="reg-password">Password (minimum 8 characters)</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-3.5 pointer-events-none" aria-hidden="true" />
                <input
                  id="reg-password"
                  type={showPw ? "text" : "password"}
                  required
                  minLength={8}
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
              {password && (
                <div className="mt-2 space-y-1">
                  <div className="h-1.5 w-full rounded-full bg-neutral-200 overflow-hidden">
                    <div className={`h-full transition-all ${strength.color}`} style={{ width: strength.pct }} />
                  </div>
                  <div className="text-[11px] text-neutral-500">Strength: {strength.label}</div>
                </div>
              )}
            </div>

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
              Create {activeType.label} Account
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-neutral-500">
            Already registered?{" "}
            <Link href="/login" className="text-[#1e3a5f] hover:underline font-semibold">
              Sign in
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
