"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ShieldCheck, FolderLock, Share2, Settings, LogOut } from "lucide-react";
import api, { clearAuth, UserProfile } from "@/lib/api";

interface NavbarProps {
  user: UserProfile | null;
}

export default function Navbar({ user }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = async () => {
    try {
      const refreshToken = localStorage.getItem("ts_refresh_token");
      await api.post("/api/auth/logout", { refresh_token: refreshToken });
    } catch {
      // ignore network error on logout
    } finally {
      clearAuth();
      router.push("/login");
    }
  };

  const navClass = (href: string) =>
    `flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition ${
      pathname === href
        ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/40"
        : "text-slate-300 hover:bg-slate-800"
    }`;

  return (
    <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <Link href="/dashboard" className="flex items-center gap-2 text-white font-semibold text-lg">
            <ShieldCheck className="w-6 h-6 text-indigo-400" />
            <span>TrustShare</span>
          </Link>

          <nav className="hidden sm:flex items-center gap-2">
            <Link href="/dashboard" className={navClass("/dashboard")}>
              <FolderLock className="w-4 h-4" />
              Vault
            </Link>
            <Link href="/shares" className={navClass("/shares")}>
              <Share2 className="w-4 h-4" />
              Shared Links
            </Link>
            <Link href="/settings" className={navClass("/settings")}>
              <Settings className="w-4 h-4" />
              Security & Sessions
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {user && (
            <div className="hidden md:flex flex-col text-right">
              <span className="text-sm font-medium text-slate-200">{user.full_name}</span>
              <span className="text-xs text-slate-400">{user.email}</span>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm border border-slate-700 transition"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
}
