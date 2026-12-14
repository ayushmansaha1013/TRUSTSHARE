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

export default api;
