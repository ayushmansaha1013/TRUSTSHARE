"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  Edit3,
  FileText,
  Folder as FolderIcon,
  FolderPlus,
  History,
  Lock,
  Search,
  Share2,
  Trash2,
  Upload,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import api, {
  FileItem,
  FileVersionItem,
  FolderItem,
  formatBytes,
  getStoredUser,
  UserProfile,
} from "@/lib/api";

const CATEGORIES = ["all", "documents", "images", "archives", "code", "other"];

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<number | null>(null);
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"newest" | "name" | "size">("newest");
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState("");

  // Folder creation
  const [newFolderName, setNewFolderName] = useState("");

  // Upload modal
  const [showUpload, setShowUpload] = useState(false);
  const [uploadFileObj, setUploadFileObj] = useState<File | null>(null);
  const [uploadFolderId, setUploadFolderId] = useState<string>("");
  const [uploadCategory, setUploadCategory] = useState("");
  const [uploadDesc, setUploadDesc] = useState("");
  const [uploadTags, setUploadTags] = useState("");
  const [uploading, setUploading] = useState(false);

  // Edit metadata modal
  const [editingFile, setEditingFile] = useState<FileItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editCat, setEditCat] = useState("other");
  const [editFolder, setEditFolder] = useState<string>("");
  const [editDesc, setEditDesc] = useState("");
  const [editTags, setEditTags] = useState("");

  // Version modal
  const [versionFile, setVersionFile] = useState<FileItem | null>(null);
  const [versions, setVersions] = useState<FileVersionItem[]>([]);
  const [newVersionObj, setNewVersionObj] = useState<File | null>(null);

  // Share modal
  const [shareFile, setShareFile] = useState<FileItem | null>(null);
  const [shareLabel, setShareLabel] = useState("");
  const [sharePerm, setSharePerm] = useState<"download" | "view">("download");
  const [shareAccess, setShareAccess] = useState<"public" | "authenticated" | "specific_email">("public");
  const [shareEmail, setShareEmail] = useState("");
  const [sharePassword, setSharePassword] = useState("");
  const [shareHours, setShareHours] = useState("24");
  const [shareMaxDownloads, setShareMaxDownloads] = useState("");
  const [createdShareUrl, setCreatedShareUrl] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [foldersRes, filesRes] = await Promise.all([
        api.get<FolderItem[]>("/api/folders"),
        api.get<FileItem[]>("/api/files", {
          params: {
            q: search || undefined,
            category: category !== "all" ? category : undefined,
            folder_id: selectedFolder !== null ? selectedFolder : undefined,
            sort,
          },
        }),
      ]);
      setFolders(foldersRes.data);
      setFiles(filesRes.data);
    } catch {
      router.push("/login");
    } finally {
      setLoading(false);
    }
  }, [category, router, search, selectedFolder, sort]);

  useEffect(() => {
    const token = localStorage.getItem("ts_access_token");
    if (!token) {
      router.replace("/login");
      return;
    }
    setUser(getStoredUser());
    loadData();
  }, [loadData, router]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await api.post("/api/folders", { name: newFolderName.trim() });
    setNewFolderName("");
    loadData();
  };

  const handleRenameFolder = async (folder: FolderItem) => {
    const next = window.prompt("Rename folder:", folder.name);
    if (!next || !next.trim()) return;
    await api.patch(`/api/folders/${folder.id}`, { name: next.trim() });
    loadData();
  };

  const handleDeleteFolder = async (folderId: number) => {
    await api.delete(`/api/folders/${folderId}`);
    if (selectedFolder === folderId) setSelectedFolder(null);
    loadData();
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFileObj) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("uploaded_file", uploadFileObj);
      if (uploadFolderId) form.append("folder_id", uploadFolderId);
      if (uploadCategory) form.append("category", uploadCategory);
      if (uploadDesc) form.append("description", uploadDesc);
      if (uploadTags) form.append("tags", uploadTags);

      await api.post("/api/files/upload", form);
      setShowUpload(false);
      setUploadFileObj(null);
      setUploadDesc("");
      setUploadTags("");
      setBanner("File encrypted with AES-256-GCM and stored securely.");
      loadData();
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (fileId: number, filename: string, version?: number) => {
    const res = await api.get(`/api/files/${fileId}/download`, {
      params: version ? { version } : undefined,
      responseType: "blob",
    });
    const url = window.URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  };

  const openEditModal = (file: FileItem) => {
    setEditingFile(file);
    setEditName(file.original_name);
    setEditCat(file.category);
    setEditFolder(file.folder_id ? String(file.folder_id) : "");
    setEditDesc(file.description || "");
    setEditTags(file.tags || "");
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFile) return;
    await api.patch(`/api/files/${editingFile.id}`, {
      original_name: editName,
      category: editCat,
      folder_id: editFolder ? Number(editFolder) : null,
      description: editDesc || null,
      tags: editTags || null,
    });
    setEditingFile(null);
    loadData();
  };

  const openVersionsModal = async (file: FileItem) => {
    setVersionFile(file);
    const res = await api.get<FileVersionItem[]>(`/api/files/${file.id}/versions`);
    setVersions(res.data);
  };

  const handleUploadNewVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionFile || !newVersionObj) return;
    const form = new FormData();
    form.append("uploaded_file", newVersionObj);
    await api.post(`/api/files/${versionFile.id}/versions`, form);
    setNewVersionObj(null);
    const res = await api.get<FileVersionItem[]>(`/api/files/${versionFile.id}/versions`);
    setVersions(res.data);
    loadData();
  };

  const openShareModal = (file: FileItem) => {
    setShareFile(file);
    setShareLabel("");
    setSharePerm("download");
    setShareAccess("public");
    setShareEmail("");
    setSharePassword("");
    setShareHours("24");
    setShareMaxDownloads("");
    setCreatedShareUrl("");
  };

  const handleCreateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareFile) return;
    const res = await api.post("/api/shares", {
      file_id: shareFile.id,
      label: shareLabel || null,
      permission: sharePerm,
      access_level: shareAccess,
      allowed_email: shareAccess === "specific_email" ? shareEmail : null,
      password: sharePassword || null,
      expires_in_hours: shareHours ? Number(shareHours) : null,
      max_downloads: shareMaxDownloads ? Number(shareMaxDownloads) : null,
    });
    setCreatedShareUrl(res.data.share_url);
  };

  const handleDeleteFile = async (fileId: number) => {
    await api.delete(`/api/files/${fileId}`);
    loadData();
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar: Folders & Categories */}
        <aside className="lg:col-span-3 space-y-6">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Folders</h2>
            <form onSubmit={handleCreateFolder} className="flex gap-2">
              <input
                type="text"
                placeholder="New folder..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                title="Create folder"
                className="p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
            </form>

            <ul className="space-y-1 text-sm">
              <li>
                <button
                  onClick={() => setSelectedFolder(null)}
                  className={`w-full text-left px-3 py-2 rounded-lg flex items-center gap-2 ${
                    selectedFolder === null
                      ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/30"
                      : "text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  <FolderIcon className="w-4 h-4" />
                  <span>All Files</span>
                </button>
              </li>
              {folders.map((folder) => (
                <li
                  key={folder.id}
                  className={`flex items-center justify-between px-2 py-1.5 rounded-lg ${
                    selectedFolder === folder.id
                      ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/30"
                      : "text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  <button
                    onClick={() => setSelectedFolder(folder.id)}
                    className="flex items-center gap-2 flex-1 text-left truncate"
                  >
                    <FolderIcon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{folder.name}</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleRenameFolder(folder)}
                      className="p-1 text-slate-400 hover:text-white"
                      title="Rename"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteFolder(folder.id)}
                      className="p-1 text-slate-400 hover:text-rose-400"
                      title="Delete folder"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Categories</h2>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded-md text-xs capitalize transition ${
                    category === cat
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Main Vault Area */}
        <section className="lg:col-span-9 space-y-4">
          {banner && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-sm flex justify-between items-center">
              <span>{banner}</span>
              <button onClick={() => setBanner("")} className="text-xs underline">
                Dismiss
              </button>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-slate-900 border border-slate-800 rounded-xl p-4">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Search by filename, description, or tags..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as "newest" | "name" | "size")}
                className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-200"
              >
                <option value="newest">Sort: Newest</option>
                <option value="name">Sort: Name</option>
                <option value="size">Sort: Size</option>
              </select>

              <button
                onClick={() => {
                  setUploadFolderId(selectedFolder ? String(selectedFolder) : "");
                  setShowUpload(true);
                }}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition"
              >
                <Upload className="w-4 h-4" />
                <span>Upload File</span>
              </button>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-slate-400 text-sm">Loading encrypted files...</div>
            ) : files.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-sm">
                No files found. Click <strong>Upload File</strong> to encrypt and store your first document.
              </div>
            ) : (
              <div className="divide-y divide-slate-800">
                {files.map((file) => (
                  <div
                    key={file.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-800/40 transition"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="p-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-white truncate">{file.original_name}</span>
                          <span className="px-2 py-0.5 rounded text-[11px] bg-slate-800 text-slate-300 capitalize">
                            {file.category}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[11px] bg-indigo-500/15 text-indigo-300">
                            v{file.current_version}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                            <Lock className="w-3 h-3" /> AES-256
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                          {formatBytes(file.size_bytes)}
                          {file.tags ? ` • Tags: ${file.tags}` : ""}
                          {file.description ? ` • ${file.description}` : ""}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleDownload(file.id, file.original_name)}
                        title="Download decrypted file"
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => openShareModal(file)}
                        title="Create secure share link"
                        className="p-2 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => openVersionsModal(file)}
                        title="Version history"
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => openEditModal(file)}
                        title="Edit metadata"
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteFile(file.id)}
                        title="Delete file"
                        className="p-2 rounded-lg bg-slate-800 hover:bg-rose-900/40 text-rose-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Upload Modal */}
      {showUpload && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Upload & Encrypt File</h2>
            <form onSubmit={handleUpload} className="space-y-3">
              <input
                type="file"
                required
                onChange={(e) => setUploadFileObj(e.target.files?.[0] || null)}
                className="w-full text-sm text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:text-white"
              />
              <select
                value={uploadFolderId}
                onChange={(e) => setUploadFolderId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="">Root Folder (No Folder)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <select
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="">Auto-detect Category</option>
                {CATEGORIES.filter((c) => c !== "all").map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Tags (comma-separated, e.g. exam, confidential)"
                value={uploadTags}
                onChange={(e) => setUploadTags(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <textarea
                placeholder="Description (optional)"
                value={uploadDesc}
                onChange={(e) => setUploadDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUpload(false)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white"
                >
                  {uploading ? "Encrypting..." : "Encrypt & Upload"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editingFile && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Edit File Metadata</h2>
            <form onSubmit={handleSaveMetadata} className="space-y-3">
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <select
                value={editCat}
                onChange={(e) => setEditCat(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {CATEGORIES.filter((c) => c !== "all").map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={editFolder}
                onChange={(e) => setEditFolder(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="">Root Folder</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Tags"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <textarea
                placeholder="Description"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingFile(null)}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-300"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-600 text-sm text-white">
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Version History Modal */}
      {versionFile && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">
              Versions — {versionFile.original_name}
            </h2>
            <form onSubmit={handleUploadNewVersion} className="flex items-center gap-2">
              <input
                type="file"
                required
                onChange={(e) => setNewVersionObj(e.target.files?.[0] || null)}
                className="flex-1 text-xs text-slate-300"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
              >
                Upload New Version
              </button>
            </form>

            <div className="max-h-60 overflow-y-auto divide-y divide-slate-800 border border-slate-800 rounded-lg">
              {versions.map((v) => (
                <div key={v.id} className="p-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-white">
                      Version v{v.version_num} ({formatBytes(v.size_bytes)})
                    </div>
                    <div className="text-slate-400 font-mono">
                      SHA-256: {v.sha256_hash.slice(0, 16)}... • Key {v.key_version}
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      handleDownload(versionFile.id, `v${v.version_num}_${versionFile.original_name}`, v.version_num)
                    }
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    Download v{v.version_num}
                  </button>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setVersionFile(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Share Link Modal */}
      {shareFile && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">
              Share &quot;{shareFile.original_name}&quot;
            </h2>

            {createdShareUrl ? (
              <div className="space-y-3">
                <p className="text-xs text-emerald-300">
                  Secure share link created! Copy it now (only its SHA-256 hash is stored on the server):
                </p>
                <input
                  readOnly
                  value={createdShareUrl}
                  onClick={(e) => (e.target as HTMLInputElement).select()}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-emerald-500/40 text-xs font-mono text-emerald-200"
                />
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => navigator.clipboard?.writeText(createdShareUrl)}
                    className="px-3 py-2 rounded-lg bg-indigo-600 text-xs font-medium text-white"
                  >
                    Copy Link
                  </button>
                  <button
                    onClick={() => setShareFile(null)}
                    className="px-4 py-2 rounded-lg bg-slate-800 text-xs text-slate-300"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateShare} className="space-y-3">
                <input
                  type="text"
                  placeholder="Label (optional, e.g. For HR Team)"
                  value={shareLabel}
                  onChange={(e) => setShareLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-slate-400">Permission</label>
                    <select
                      value={sharePerm}
                      onChange={(e) => setSharePerm(e.target.value as "download" | "view")}
                      className="w-full mt-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    >
                      <option value="download">Download</option>
                      <option value="view">View Only (Inline)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-slate-400">Access Level</label>
                    <select
                      value={shareAccess}
                      onChange={(e) =>
                        setShareAccess(e.target.value as "public" | "authenticated" | "specific_email")
                      }
                      className="w-full mt-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    >
                      <option value="public">Anyone with link</option>
                      <option value="authenticated">Logged-in users</option>
                      <option value="specific_email">Specific email</option>
                    </select>
                  </div>
                </div>

                {shareAccess === "specific_email" && (
                  <input
                    type="email"
                    required
                    placeholder="Recipient email address"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                  />
                )}

                <input
                  type="password"
                  minLength={4}
                  placeholder="Link password (optional)"
                  value={sharePassword}
                  onChange={(e) => setSharePassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                />

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-slate-400">Expires in (hours)</label>
                    <input
                      type="number"
                      min={1}
                      value={shareHours}
                      onChange={(e) => setShareHours(e.target.value)}
                      className="w-full mt-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400">Max Downloads</label>
                    <input
                      type="number"
                      min={1}
                      placeholder="Unlimited"
                      value={shareMaxDownloads}
                      onChange={(e) => setShareMaxDownloads(e.target.value)}
                      className="w-full mt-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShareFile(null)}
                    className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-300"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-600 text-sm text-white">
                    Generate Secure Link
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
