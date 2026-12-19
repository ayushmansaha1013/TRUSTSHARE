"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  Bell,
  CheckCheck,
  ChevronDown,
  FolderLock,
  LogOut,
  Menu,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import api, { clearAuth, NotificationItem, timeAgo, UserProfile } from "@/lib/api";
import Dropdown from "@/components/ui/Dropdown";

interface NavbarProps {
  user: UserProfile | null;
}

export default function Navbar({ user }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [openBell, setOpenBell] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  const loadNotifications = useCallback(async () => {
    if (typeof window === "undefined" || !localStorage.getItem("ts_access_token")) return;
    try {
      const res = await api.get<{ unread_count: number; items: NotificationItem[] }>(
        "/api/monitoring/notifications"
      );
      setUnreadCount(res.data.unread_count);
      setNotifications(res.data.items);
    } catch {
      // ignore if session expired
    }
  }, []);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    if (!openBell) return;
    const onDown = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setOpenBell(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenBell(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openBell]);

  const handleMarkRead = async (id: number) => {
    await api.patch(`/api/monitoring/notifications/${id}/read`);
    loadNotifications();
  };

  const handleMarkAllRead = async () => {
    await api.post("/api/monitoring/notifications/read-all");
    loadNotifications();
  };

  const handleLogout = async () => {
    try {
      const refreshToken = localStorage.getItem("ts_refresh_token");
      await api.post("/api/auth/logout", { refresh_token: refreshToken });
    } catch {
      // ignore
    } finally {
      clearAuth();
      router.push("/login");
    }
  };

  const isInsightsActive = pathname === "/analytics" || pathname === "/security";

  const navClass = (active: boolean) =>
    `flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition ${
      active
        ? "bg-neutral-900 text-white font-semibold"
        : "text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100"
    }`;

  const initials = (user?.full_name || user?.email || "U")
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="border-b border-neutral-200 bg-white/95 backdrop-blur sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-7">
          <Link href="/dashboard" className="flex items-center gap-2.5 text-neutral-900 font-bold text-lg tracking-tight">
            <div className="w-7 h-7 rounded-lg bg-neutral-900 text-white flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span>TrustShare</span>
          </Link>

          <nav className="hidden md:flex items-center gap-1">
            <Link href="/dashboard" className={navClass(pathname === "/dashboard")}>
              <FolderLock className="w-4 h-4" />
              Files
            </Link>
            <Link href="/teams" className={navClass(pathname === "/teams")}>
              <Users className="w-4 h-4" />
              Teams
            </Link>
            <Link href="/shares" className={navClass(pathname === "/shares")}>
              <Share2 className="w-4 h-4" />
              Sharing
            </Link>
            <Link href="/analytics" className={navClass(isInsightsActive)}>
              <BarChart3 className="w-4 h-4" />
              Insights
            </Link>
            {user?.role === "admin" && (
              <Link href="/admin" className={navClass(pathname === "/admin")}>
                <ShieldAlert className="w-4 h-4" />
                Admin
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Notifications Bell */}
          <div className="relative" ref={bellRef}>
            <button
              type="button"
              onClick={() => {
                setOpenBell((prev) => !prev);
                loadNotifications();
              }}
              className="relative h-9 w-9 flex items-center justify-center rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300 transition"
              title="Notifications"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold leading-none">
                  {unreadCount}
                </span>
              )}
            </button>

            {openBell && (
              <div className="absolute right-0 top-11 w-80 sm:w-96 bg-white border border-neutral-200 rounded-xl shadow-2xl z-50 overflow-hidden animate-fade-in">
                <div className="px-4 py-3 border-b border-neutral-100 flex items-center justify-between">
                  <span className="text-sm font-semibold text-neutral-900">Notifications</span>
                  {unreadCount > 0 && (
                    <button
                      onClick={handleMarkAllRead}
                      className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 hover:text-neutral-900"
                    >
                      <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                    </button>
                  )}
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-neutral-100">
                  {notifications.length === 0 ? (
                    <div className="p-6 text-xs text-neutral-500 text-center">You&apos;re all caught up.</div>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-3.5 text-xs space-y-1 ${n.is_read ? "opacity-60" : "bg-neutral-50"}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-semibold ${
                              n.severity === "critical"
                                ? "text-rose-700"
                                : n.severity === "warning"
                                ? "text-amber-700"
                                : "text-neutral-900"
                            }`}
                          >
                            {n.title}
                          </span>
                          {!n.is_read && (
                            <button
                              onClick={() => handleMarkRead(n.id)}
                              className="text-[11px] text-neutral-500 hover:text-neutral-900 underline shrink-0"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                        <p className="text-neutral-600 leading-relaxed">{n.message}</p>
                        <div className="text-[11px] text-neutral-400">{timeAgo(n.created_at)}</div>
                      </div>
                    ))
                  )}
                </div>
                <div className="px-4 py-2.5 border-t border-neutral-100 bg-neutral-50 text-center">
                  <Link
                    href="/security"
                    onClick={() => setOpenBell(false)}
                    className="text-xs font-medium text-neutral-700 hover:text-neutral-900"
                  >
                    View all security logs &rarr;
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Account Avatar Dropdown */}
          <div className="hidden md:block">
            <Dropdown
              widthClass="w-56"
              header={
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-medium text-neutral-900 truncate">{user?.full_name || "Account"}</div>
                    {user?.role && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-neutral-100 text-neutral-700 border border-neutral-200">
                        {user.role}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-neutral-500 truncate">{user?.email || ""}</div>
                </div>
              }
              trigger={() => (
                <button
                  type="button"
                  className="h-9 pl-1.5 pr-2.5 rounded-lg bg-white hover:bg-neutral-50 border border-neutral-300 flex items-center gap-2 transition"
                  aria-label="Account menu"
                >
                  <span className="w-6 h-6 rounded-md bg-neutral-900 text-white text-xs font-bold flex items-center justify-center">
                    {initials}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-neutral-500" />
                </button>
              )}
              items={[
                {
                  label: "Admin dashboard",
                  icon: <ShieldAlert className="w-4 h-4 text-neutral-500" />,
                  onSelect: () => router.push("/admin"),
                },
                {
                  label: "Security settings",
                  icon: <Settings className="w-4 h-4 text-neutral-500" />,
                  onSelect: () => router.push("/settings"),
                },
                {
                  label: "Log out",
                  icon: <LogOut className="w-4 h-4" />,
                  onSelect: handleLogout,
                  danger: true,
                },
              ]}
            />
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="md:hidden h-9 w-9 flex items-center justify-center rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <nav className="md:hidden border-t border-neutral-200 bg-white px-4 py-3 flex flex-col gap-1 animate-fade-in">
          <Link href="/dashboard" onClick={() => setMobileMenuOpen(false)} className={navClass(pathname === "/dashboard")}>
            <FolderLock className="w-4 h-4" />
            Files
          </Link>
          <Link href="/teams" onClick={() => setMobileMenuOpen(false)} className={navClass(pathname === "/teams")}>
            <Users className="w-4 h-4" />
            Teams
          </Link>
          <Link href="/shares" onClick={() => setMobileMenuOpen(false)} className={navClass(pathname === "/shares")}>
            <Share2 className="w-4 h-4" />
            Sharing
          </Link>
          <Link href="/analytics" onClick={() => setMobileMenuOpen(false)} className={navClass(isInsightsActive)}>
            <BarChart3 className="w-4 h-4" />
            Insights
          </Link>
          <div className="h-px bg-neutral-200 my-1" />
          <Link href="/admin" onClick={() => setMobileMenuOpen(false)} className={navClass(pathname === "/admin")}>
            <ShieldAlert className="w-4 h-4" />
            Admin dashboard
          </Link>
          <Link href="/settings" onClick={() => setMobileMenuOpen(false)} className={navClass(pathname === "/settings")}>
            <Settings className="w-4 h-4" />
            Security settings
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-rose-600 hover:bg-rose-50 text-left"
          >
            <LogOut className="w-4 h-4" />
            Log out
          </button>
        </nav>
      )}
    </header>
  );
}
