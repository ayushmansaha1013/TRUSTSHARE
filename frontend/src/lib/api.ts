import axios from "axios";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:8000";

export interface UserProfile {
  id: number;
  email: string;
  full_name: string;
  role: string;
  mfa_enabled: boolean;
  oauth_provider?: string | null;
  created_at: string;
}

export interface FolderItem {
  id: number;
  owner_id: number;
  parent_id: number | null;
  name: string;
  created_at: string;
}

export interface FileVersionItem {
  id: number;
  version_num: number;
  size_bytes: number;
  sha256_hash: string;
  key_version: string;
  created_at: string;
}

export interface FileItem {
  id: number;
  owner_id: number;
  folder_id: number | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  category: string;
  description: string | null;
  tags: string | null;
  current_version: number;
  created_at: string;
  updated_at: string;
}

export interface ShareItem {
  id: number;
  file_id: number;
  file_name: string | null;
  label: string | null;
  permission: "view" | "download";
  access_level: "public" | "authenticated" | "specific_email";
  allowed_email: string | null;
  has_password: boolean;
  expires_at: string | null;
  max_downloads: number | null;
  download_count: number;
  is_revoked: boolean;
  created_at: string;
  token?: string;
  share_url?: string;
}

export interface ShareActivityItem {
  id: number;
  share_link_id: number;
  file_id: number;
  actor_email: string | null;
  action: string;
  ip_address: string | null;
  user_agent: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface NotificationItem {
  id: number;
  user_id: number;
  notif_type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export interface AuditLogItem {
  id: number;
  user_id: number | null;
  actor_email: string | null;
  action: string;
  resource_type: string | null;
  resource_id: number | null;
  status: string;
  ip_address: string | null;
  user_agent: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface SecurityAlertItem {
  id: number;
  user_id: number | null;
  alert_type: string;
  severity: string;
  ip_address: string | null;
  actor_email: string | null;
  description: string;
  is_resolved: boolean;
  created_at: string;
}

export interface EncryptionKeyItem {
  id: number;
  version_label: string;
  fingerprint: string;
  is_active: boolean;
  wrapped_file_versions: number;
  created_at: string;
}

export interface AnalyticsOverview {
  used_bytes: number;
  quota_bytes: number;
  usage_percent: number;
  total_files: number;
  total_versions: number;
  categories: { category: string; count: number; size_bytes: number }[];
  summary: {
    total_uploads: number;
    total_downloads: number;
    active_shares: number;
    expired_or_revoked_shares: number;
    failed_logins: number;
    open_alerts: number;
  };
  daily_activity: { date: string; uploads: number; downloads: number; denied: number }[];
}

export interface OrgItem {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  owner_id: number;
  my_role: string;
  my_role_label?: string;
  my_permissions?: Record<string, boolean>;
  mfa_blocked?: boolean;
  member_count: number;
  file_count: number;
  created_at: string;
}

export interface OrgMemberItem {
  id: number;
  user_id: number;
  email: string;
  full_name: string;
  role: string;
  role_label?: string;
  mfa_enabled?: boolean;
  created_at: string;
}

export interface OrgRoleItem {
  id: number | null;
  key: string;
  name: string;
  is_builtin: boolean;
  can_share_files: boolean;
  can_manage_files: boolean;
  can_manage_members: boolean;
  can_promote_members: boolean;
  require_mfa: boolean;
}

export interface OrgFileItem {
  id: number;
  file_id: number;
  original_name: string;
  category: string;
  size_bytes: number;
  current_version: number;
  permission: "view" | "download";
  shared_by_email: string | null;
  created_at: string;
}

export interface AnomalyScoreItem {
  actor_email: string;
  user_id: number | null;
  risk_score: number;
  risk_level: "low" | "medium" | "high" | "critical";
  factors: string[];
  events_24h: number;
  failed_logins_24h: number;
  downloads_24h: number;
  denied_shares_24h: number;
}

export interface EventBusLogItem {
  id: number;
  event_type: string;
  source_service: string;
  status: string;
  payload: Record<string, unknown> | null;
  created_at: string;
}

export interface ExternalDispatchItem {
  id: number;
  service: string;
  recipient: string | null;
  subject: string;
  status: string;
  created_at: string;
}

export interface CaptchaChallenge {
  mode: "local" | "turnstile";
  enabled: boolean;
  question: string | null;
  token: string | null;
  site_key: string | null;
}

export interface ReceivedShareItem {
  id: number;
  file_id: number;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  category: string;
  shared_by_email: string | null;
  shared_by_name: string | null;
  label: string | null;
  permission: "view" | "download";
  has_password: boolean;
  expires_at: string | null;
  max_downloads: number | null;
  download_count: number;
  status: "active" | "expired" | "revoked" | "limit_reached";
  created_at: string;
}

const api = axios.create({
  baseURL: API_BASE_URL,
});

export function saveAuth(accessToken: string, refreshToken: string, user: UserProfile) {
  if (typeof window === "undefined") return;
  localStorage.setItem("ts_access_token", accessToken);
  localStorage.setItem("ts_refresh_token", refreshToken);
  localStorage.setItem("ts_user", JSON.stringify(user));
}

export function getStoredUser(): UserProfile | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem("ts_user");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as UserProfile;
  } catch {
    return null;
  }
}

export function clearAuth() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("ts_access_token");
  localStorage.removeItem("ts_refresh_token");
  localStorage.removeItem("ts_user");
}

api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("ts_access_token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

let refreshingPromise: Promise<string | null> | null = null;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    if (
      error.response?.status === 401 &&
      !original._retry &&
      typeof window !== "undefined" &&
      !original.url?.includes("/api/auth/login") &&
      !original.url?.includes("/api/auth/refresh") &&
      !original.url?.includes("/api/shares/public/")
    ) {
      original._retry = true;
      const refreshToken = localStorage.getItem("ts_refresh_token");
      if (!refreshToken) {
        clearAuth();
        return Promise.reject(error);
      }

      try {
        if (!refreshingPromise) {
          refreshingPromise = axios
            .post(`${API_BASE_URL}/api/auth/refresh`, { refresh_token: refreshToken })
            .then((res) => {
              saveAuth(res.data.access_token, res.data.refresh_token, res.data.user);
              return res.data.access_token as string;
            })
            .finally(() => {
              refreshingPromise = null;
            });
        }
        const newAccess = await refreshingPromise;
        if (newAccess) {
          original.headers.Authorization = `Bearer ${newAccess}`;
          return api(original);
        }
      } catch {
        clearAuth();
      }
    }
    return Promise.reject(error);
  }
);

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(1)} ${units[i]}`;
}

/** Parse API timestamps; values without a timezone suffix are treated as UTC. */
export function parseDate(value: string): Date {
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  return new Date(hasZone ? value : `${value}Z`);
}

export function timeAgo(value: string): string {
  const secs = Math.round((Date.now() - parseDate(value).getTime()) / 1000);
  if (secs < 45) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return parseDate(value).toLocaleDateString();
}

export function timeUntil(value: string): string {
  const secs = Math.round((parseDate(value).getTime() - Date.now()) / 1000);
  if (secs <= 0) return "expired";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `in ${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `in ${hrs}h`;
  return `in ${Math.round(hrs / 24)}d`;
}

export function apiError(err: unknown, fallback = "Something went wrong."): string {
  const e = err as { response?: { data?: { detail?: unknown } } };
  const detail = e.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  return fallback;
}

export default api;
