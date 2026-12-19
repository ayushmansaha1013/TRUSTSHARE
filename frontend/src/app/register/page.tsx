"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Lock, Mail, ShieldCheck, User } from "lucide-react";
import Button from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import api, { apiError, CaptchaChallenge, saveAuth } from "@/lib/api";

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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accountType, setAccountType] = useState<"user" | "guest">("user");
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
        captcha_token: captcha?.enabled ? captcha.token : null,
        captcha_answer: captcha?.enabled ? captchaAnswer : null,
      });
      saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
      toast.success("Account created! Welcome to TrustShare.");
      router.push(accountType === "guest" ? "/teams" : "/dashboard");
    } catch (err) {
      setError(apiError(err, "Registration failed."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 grid grid-cols-1 lg:grid-cols-12">
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between p-12 bg-white border-r border-neutral-200">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-neutral-900 text-white border border-neutral-900 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <span className="text-xl font-bold text-neutral-900 tracking-tight">TrustShare</span>
        </div>

        <div className="space-y-4">
          <h2 className="text-3xl font-bold text-neutral-900 leading-tight">
            Your private encrypted vault in 30 seconds.
          </h2>
          <p className="text-sm text-neutral-500 leading-relaxed">
            Upload documents, organize folders, manage versions, and share temporary protected links with full audit visibility.
          </p>
        </div>

        <p className="text-xs text-neutral-500">AES-256-GCM • TOTP MFA • Audit Logging</p>
      </aside>

      <main className="lg:col-span-7 flex items-center justify-center p-6">
        <div className="w-full max-w-md card p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6 lg:hidden">
            <ShieldCheck className="w-7 h-7 text-neutral-900" />
            <span className="text-xl font-bold text-neutral-900">TrustShare</span>
          </div>

          <h1 className="text-2xl font-bold text-neutral-900">Create account</h1>
          <p className="text-sm text-neutral-500 mt-1 mb-6">Start encrypting and sharing files securely.</p>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleRegister} className="space-y-4">
            <div>
              <label className="label">Account Type</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAccountType("user")}
                  className={`p-2.5 rounded-xl border text-left text-xs transition ${
                    accountType === "user"
                      ? "bg-neutral-900 border-neutral-900 text-white"
                      : "bg-neutral-50 border-neutral-200 text-neutral-500 hover:border-neutral-400"
                  }`}
                >
                  <div className="font-semibold">Individual</div>
                  <div className="text-[11px] opacity-80">Upload, share &amp; create teams</div>
                </button>
                <button
                  type="button"
                  onClick={() => setAccountType("guest")}
                  className={`p-2.5 rounded-xl border text-left text-xs transition ${
                    accountType === "guest"
                      ? "bg-neutral-900 border-neutral-900 text-white"
                      : "bg-neutral-50 border-neutral-200 text-neutral-500 hover:border-neutral-400"
                  }`}
                >
                  <div className="font-semibold">Guest / External</div>
                  <div className="text-[11px] opacity-80">Read-only shared file access</div>
                </button>
              </div>
            </div>

            <div>
              <label className="label">Full Name</label>
              <div className="relative">
                <User className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3.5" />
                <input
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
              <label className="label">Password (minimum 8 characters)</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3.5" />
                <input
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
                  className="absolute right-3 top-3 text-neutral-500 hover:text-neutral-700"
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
              Create account
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-neutral-500">
            Already registered?{" "}
            <Link href="/login" className="text-neutral-900 hover:text-neutral-800 font-medium">
              Sign in
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
