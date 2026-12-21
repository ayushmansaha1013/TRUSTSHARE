"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  FileArchive,
  FileCode,
  File as FileIcon,
  FileText,
  Folder as FolderIcon,
  FolderPlus,
  History,
  Image as ImageIcon,
  Lock,
  MoreHorizontal,
  Search,
  Share2,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Dropdown from "@/components/ui/Dropdown";
import EmptyState from "@/components/ui/EmptyState";
import Modal from "@/components/ui/Modal";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, {
  apiError,
  FileItem,
  FileVersionItem,
  FolderItem,
  formatBytes,
  getStoredUser,
  timeAgo,
  UserProfile,
} from "@/lib/api";

const CATEGORIES = ["all", "documents", "images", "archives", "code", "other"] as const;

type SharePreset = "quick" | "private" | "onetime";

function CategoryIcon({ category }: { category: string }) {
  switch (category) {
    case "documents":
      return (
        <div className="p-2.5 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-900 shrink-0">
          <FileText className="w-5 h-5" />
        </div>
      );
    case "images":
      return (
        <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/25 text-emerald-600 shrink-0">
          <ImageIcon className="w-5 h-5" />
        </div>
      );
    case "archives":
      return (
        <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/25 text-amber-600 shrink-0">
          <FileArchive className="w-5 h-5" />
        </div>
      );
    case "code":
      return (
        <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 shrink-0">
          <FileCode className="w-5 h-5" />
        </div>
      );
    default:
      return (
        <div className="p-2.5 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-700 shrink-0">
          <FileIcon className="w-5 h-5" />
        </div>
      );
  }
}

export default function DashboardPage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<number | null>(null);
  const [category, setCategory] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sort, setSort] = useState<"newest" | "name" | "size">("newest");
  const [loading, setLoading] = useState(true);

  // Folder create & inline rename
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<FolderItem | null>(null);

  // Upload modal (Progressive disclosure)
  const [showUpload, setShowUpload] = useState(false);
  const [uploadFileObj, setUploadFileObj] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [showUploadDetails, setShowUploadDetails] = useState(false);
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
  const [savingMeta, setSavingMeta] = useState(false);

  // Version modal
  const [versionFile, setVersionFile] = useState<FileItem | null>(null);
  const [versions, setVersions] = useState<FileVersionItem[]>([]);
  const [newVersionObj, setNewVersionObj] = useState<File | null>(null);
  const [uploadingVersion, setUploadingVersion] = useState(false);

  // Delete file confirmation
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<FileItem | null>(null);

  // Share modal (Hick's Law: 3 presets + collapsed advanced)
  const [shareFile, setShareFile] = useState<FileItem | null>(null);
  const [sharePreset, setSharePreset] = useState<SharePreset>("quick");
  const [showAdvancedShare, setShowAdvancedShare] = useState(false);
  const [shareLabel, setShareLabel] = useState("");
  const [sharePerm, setSharePerm] = useState<"download" | "view">("download");
  const [shareAccess, setShareAccess] = useState<"public" | "authenticated" | "specific_email">("public");
  const [shareEmail, setShareEmail] = useState("");
  const [sharePassword, setSharePassword] = useState("");
  const [shareHours, setShareHours] = useState("24");
  const [shareMaxDownloads, setShareMaxDownloads] = useState("");
  const [creatingShare, setCreatingShare] = useState(false);
  const [createdShareUrl, setCreatedShareUrl] = useState("");
  const [createdSummary, setCreatedSummary] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadData = useCallback(async () => {
    try {
      const [foldersRes, filesRes] = await Promise.all([
        api.get<FolderItem[]>("/api/folders"),
        api.get<FileItem[]>("/api/files", {
          params: {
            q: debouncedSearch || undefined,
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
  }, [category, debouncedSearch, router, selectedFolder, sort]);

  useEffect(() => {
    const token = localStorage.getItem("ts_access_token");
    if (!token) {
      router.replace("/login");
      return;
    }
    const stored = getStoredUser();
    if (stored?.role === "guest") {
      router.replace("/shared");
      return;
    }
    setUser(stored);
    loadData();
  }, [loadData, router]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await api.post("/api/folders", { name: newFolderName.trim() });
      setNewFolderName("");
      toast.success("Folder created.");
      loadData();
    } catch (err) {
      toast.error(apiError(err, "Could not create folder."));
    }
  };

  const handleSaveInlineRename = async (folderId: number) => {
    if (!renameValue.trim()) {
      setRenamingFolderId(null);
      return;
    }
    try {
      await api.patch(`/api/folders/${folderId}`, { name: renameValue.trim() });
      setRenamingFolderId(null);
      toast.success("Folder renamed.");
      loadData();
    } catch (err) {
      toast.error(apiError(err, "Could not rename folder."));
    }
  };

  const handleConfirmDeleteFolder = async () => {
    if (!confirmDeleteFolder) return;
    await api.delete(`/api/folders/${confirmDeleteFolder.id}`);
    if (selectedFolder === confirmDeleteFolder.id) setSelectedFolder(null);
    toast.info(`Folder "${confirmDeleteFolder.name}" removed. Files moved to All Files.`);
    loadData();
  };

  const openUploadModal = () => {
    setUploadFileObj(null);
    setShowUploadDetails(false);
    setUploadFolderId(selectedFolder ? String(selectedFolder) : "");
    setUploadCategory("");
    setUploadDesc("");
    setUploadTags("");
    setShowUpload(true);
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
      toast.success(`"${uploadFileObj.name}" encrypted with AES-256-GCM.`);
      loadData();
    } catch (err) {
      toast.error(apiError(err, "Upload failed."));
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (fileId: number, filename: string, version?: number) => {
    try {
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
      toast.success(`Decrypted "${filename}".`);
    } catch (err) {
      toast.error(apiError(err, "Failed to decrypt and download file."));
    }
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
    setSavingMeta(true);
    try {
      await api.patch(`/api/files/${editingFile.id}`, {
        original_name: editName,
        category: editCat,
        folder_id: editFolder ? Number(editFolder) : null,
        description: editDesc || null,
        tags: editTags || null,
      });
      setEditingFile(null);
      toast.success("File details updated.");
      loadData();
    } catch (err) {
      toast.error(apiError(err, "Could not update file details."));
    } finally {
      setSavingMeta(false);
    }
  };

  const openVersionsModal = async (file: FileItem) => {
    setVersionFile(file);
    setNewVersionObj(null);
    const res = await api.get<FileVersionItem[]>(`/api/files/${file.id}/versions`);
    setVersions(res.data);
  };

  const handleUploadNewVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionFile || !newVersionObj) return;
    setUploadingVersion(true);
    try {
      const form = new FormData();
      form.append("uploaded_file", newVersionObj);
      await api.post(`/api/files/${versionFile.id}/versions`, form);
      setNewVersionObj(null);
      const res = await api.get<FileVersionItem[]>(`/api/files/${versionFile.id}/versions`);
      setVersions(res.data);
      toast.success(`Uploaded v${res.data[0]?.version_num || ""} securely.`);
      loadData();
    } catch (err) {
      toast.error(apiError(err, "Version upload failed."));
    } finally {
      setUploadingVersion(false);
    }
  };

  const applySharePreset = (preset: SharePreset) => {
    setSharePreset(preset);
    if (preset === "quick") {
      setSharePerm("download");
      setShareAccess("public");
      setShareEmail("");
      setShareHours("24");
      setShareMaxDownloads("");
    } else if (preset === "private") {
      setSharePerm("download");
      setShareAccess("specific_email");
      setShareHours("168");
      setShareMaxDownloads("");
    } else {
      setSharePerm("download");
      setShareAccess("public");
      setShareEmail("");
      setShareHours("1");
      setShareMaxDownloads("1");
    }
  };

  const openShareModal = (file: FileItem) => {
    setShareFile(file);
    applySharePreset("quick");
    setShowAdvancedShare(false);
    setShareLabel("");
    setSharePassword("");
    setCreatedShareUrl("");
    setCreatedSummary("");
  };

  const handleCreateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareFile) return;
    setCreatingShare(true);
    try {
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
      const parts = [
        shareHours ? `Expires in ${shareHours}h` : "No expiry",
        shareMaxDownloads ? `${shareMaxDownloads} download max` : "Unlimited downloads",
        shareAccess === "specific_email" ? `Only ${shareEmail}` : shareAccess,
      ];
      setCreatedSummary(parts.join(" • "));
      toast.success("Secure share link created.");
    } catch (err) {
      toast.error(apiError(err, "Failed to create share link."));
    } finally {
      setCreatingShare(false);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!confirmDeleteFile) return;
    await api.delete(`/api/files/${confirmDeleteFile.id}`);
    toast.info(`Deleted "${confirmDeleteFile.original_name}".`);
    loadData();
  };

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6">
        <PageHeader
          title="My Files"
          subtitle="Encrypted at rest with per-file AES-256-GCM keys."
          action={
            <Button size="lg" icon={<Upload className="w-4 h-4" />} onClick={openUploadModal}>
              Upload
            </Button>
          }
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Folder Sidebar */}
          <aside className="lg:col-span-3">
            <div className="card p-4 space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Folders</h2>

              <form onSubmit={handleCreateFolder} className="flex gap-2">
                <input
                  type="text"
                  placeholder="New folder..."
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  className="flex-1 h-9 px-3 rounded-xl bg-white border border-neutral-300 text-xs text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900"
                />
                <Button type="submit" size="sm" variant="secondary" aria-label="Create folder">
                  <FolderPlus className="w-4 h-4" />
                </Button>
              </form>

              <ul className="space-y-1 text-sm">
                <li>
                  <button
                    onClick={() => setSelectedFolder(null)}
                    className={`w-full text-left px-3 py-2 rounded-xl flex items-center gap-2 transition ${
                      selectedFolder === null
                        ? "bg-neutral-900 text-white border border-neutral-900 font-semibold font-medium"
                        : "text-neutral-700 hover:bg-white"
                    }`}
                  >
                    <FolderIcon className="w-4 h-4 shrink-0" />
                    <span>All Files</span>
                  </button>
                </li>
                {folders.map((folder) => {
                  const isEditing = renamingFolderId === folder.id;
                  return (
                    <li
                      key={folder.id}
                      className={`group flex items-center justify-between px-2.5 py-1.5 rounded-xl transition ${
                        selectedFolder === folder.id
                          ? "bg-neutral-900 text-white border border-neutral-900 font-semibold"
                          : "text-neutral-700 hover:bg-white"
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-1 w-full">
                          <input
                            autoFocus
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleSaveInlineRename(folder.id);
                              if (e.key === "Escape") setRenamingFolderId(null);
                            }}
                            className="flex-1 h-7 px-2 rounded-lg bg-white border border-neutral-900 text-xs text-neutral-900 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveInlineRename(folder.id)}
                            className="p-1 text-emerald-600 hover:text-emerald-700"
                            aria-label="Save folder name"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingFolderId(null)}
                            className="p-1 text-neutral-500 hover:text-neutral-900"
                            aria-label="Cancel rename"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            onClick={() => setSelectedFolder(folder.id)}
                            className="flex items-center gap-2 flex-1 text-left truncate py-0.5"
                          >
                            <FolderIcon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{folder.name}</span>
                          </button>
                          <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition">
                            <button
                              onClick={() => {
                                setRenamingFolderId(folder.id);
                                setRenameValue(folder.name);
                              }}
                              className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-200/70/60"
                              title="Rename folder"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setConfirmDeleteFolder(folder)}
                              className="p-1.5 rounded-lg text-neutral-500 hover:text-rose-600 hover:bg-rose-50"
                              title="Delete folder"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>

          {/* Main Content */}
          <section className="lg:col-span-9 space-y-4">
            {/* Search + Sort + Category Chips */}
            <div className="card card-3d p-4 space-y-3">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    placeholder="Search files by name, tag, or note..."
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="input pl-10"
                  />
                </div>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as "newest" | "name" | "size")}
                  className="h-11 px-3.5 rounded-xl bg-white border border-neutral-300 text-sm text-neutral-800 focus:outline-none focus:border-neutral-900"
                >
                  <option value="newest">Sort: Newest</option>
                  <option value="name">Sort: Name</option>
                  <option value="size">Sort: Size</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setCategory(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize whitespace-nowrap transition ${
                      category === cat
                        ? "bg-neutral-900 text-white font-semibold"
                        : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200/70 hover:text-neutral-900"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* File List */}
            <div className="card card-3d overflow-visible">
              {loading ? (
                <div className="p-5 space-y-3">
                  <div className="h-14 skeleton" />
                  <div className="h-14 skeleton" />
                  <div className="h-14 skeleton" />
                </div>
              ) : files.length === 0 ? (
                <EmptyState
                  icon={<UploadCloud className="w-7 h-7" />}
                  title={debouncedSearch || category !== "all" ? "No matching files" : "No files yet"}
                  text={
                    debouncedSearch || category !== "all"
                      ? "Try clearing your search or switching category."
                      : "Upload your first file to encrypt it automatically with AES-256-GCM."
                  }
                  action={
                    debouncedSearch || category !== "all" ? (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setSearchInput("");
                          setCategory("all");
                        }}
                      >
                        Reset filters
                      </Button>
                    ) : (
                      <Button icon={<Upload className="w-4 h-4" />} onClick={openUploadModal}>
                        Upload your first file
                      </Button>
                    )
                  }
                />
              ) : (
                <div className="divide-y divide-neutral-200">
                  {files.map((file) => (
                    <div
                      key={file.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-neutral-50 transition"
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <CategoryIcon category={file.category} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-neutral-900 truncate">{file.original_name}</span>
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-neutral-100 text-neutral-800 border border-neutral-200">
                              v{file.current_version}
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Lock className="w-3 h-3" /> Encrypted
                            </span>
                          </div>
                          <p className="text-xs text-neutral-500 mt-1">
                            {formatBytes(file.size_bytes)} • Updated {timeAgo(file.updated_at)}
                            {file.tags ? ` • ${file.tags}` : ""}
                          </p>
                        </div>
                      </div>

                      {/* Hick's Law: 2 visible primary actions + 1 overflow menu */}
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Download className="w-3.5 h-3.5" />}
                          onClick={() => handleDownload(file.id, file.original_name)}
                        >
                          Download
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon={<Share2 className="w-3.5 h-3.5" />}
                          onClick={() => openShareModal(file)}
                        >
                          Share
                        </Button>
                        <Dropdown
                          trigger={() => (
                            <Button size="sm" variant="ghost" aria-label={`More actions for ${file.original_name}`}>
                              <MoreHorizontal className="w-4 h-4" />
                            </Button>
                          )}
                          items={[
                            {
                              label: "Version history",
                              icon: <History className="w-4 h-4 text-neutral-500" />,
                              onSelect: () => openVersionsModal(file),
                            },
                            {
                              label: "Edit details",
                              icon: <Edit3 className="w-4 h-4 text-neutral-500" />,
                              onSelect: () => openEditModal(file),
                            },
                            {
                              label: "Delete file",
                              icon: <Trash2 className="w-4 h-4" />,
                              onSelect: () => setConfirmDeleteFile(file),
                              danger: true,
                            },
                          ]}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>

      {/* Upload Modal (Progressive disclosure) */}
      <Modal
        open={showUpload}
        onClose={() => setShowUpload(false)}
        title="Upload & Encrypt File"
        description="Files are encrypted server-side with a unique AES-256-GCM key before saving."
      >
        <form onSubmit={handleUpload} className="space-y-4">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files?.[0];
              if (f) setUploadFileObj(f);
            }}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-7 text-center cursor-pointer transition ${
              dragActive
                ? "border-neutral-900 bg-white/10"
                : uploadFileObj
                ? "border-emerald-400 bg-emerald-50"
                : "border-neutral-200 bg-neutral-50 hover:border-slate-600"
            }`}
          >
            <UploadCloud className="w-8 h-8 text-neutral-900 mb-2" />
            {uploadFileObj ? (
              <>
                <span className="text-sm font-medium text-neutral-900 break-all">{uploadFileObj.name}</span>
                <span className="text-xs text-emerald-700 mt-1">
                  {formatBytes(uploadFileObj.size)} • Ready to encrypt
                </span>
              </>
            ) : (
              <>
                <span className="text-sm font-medium text-neutral-800">
                  Drag &amp; drop a file here, or click to browse
                </span>
                <span className="text-xs text-neutral-500 mt-1">Up to 25 MB per file</span>
              </>
            )}
            <input
              type="file"
              className="hidden"
              onChange={(e) => setUploadFileObj(e.target.files?.[0] || null)}
            />
          </label>

          {/* Progressive Disclosure for optional metadata */}
          <div>
            <button
              type="button"
              onClick={() => setShowUploadDetails((p) => !p)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-900"
            >
              {showUploadDetails ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              Add details (optional)
            </button>

            {showUploadDetails && (
              <div className="mt-3 space-y-3 pt-3 border-t border-neutral-200 animate-fade-in">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">Folder</label>
                    <select
                      value={uploadFolderId}
                      onChange={(e) => setUploadFolderId(e.target.value)}
                      className="input"
                    >
                      <option value="">All Files (Root)</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">Category</label>
                    <select
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value)}
                      className="input"
                    >
                      <option value="">Auto-detect</option>
                      {CATEGORIES.filter((c) => c !== "all").map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="label">Tags</label>
                  <input
                    type="text"
                    placeholder="e.g. lab, resume, confidential"
                    value={uploadTags}
                    onChange={(e) => setUploadTags(e.target.value)}
                    className="input"
                  />
                </div>
                <div>
                  <label className="label">Description</label>
                  <textarea
                    rows={2}
                    placeholder="Short note about this file..."
                    value={uploadDesc}
                    onChange={(e) => setUploadDesc(e.target.value)}
                    className="w-full p-3 rounded-xl bg-white border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:border-neutral-900"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setShowUpload(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={uploading} disabled={!uploadFileObj}>
              Encrypt &amp; Upload
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Details Modal */}
      <Modal
        open={Boolean(editingFile)}
        onClose={() => setEditingFile(null)}
        title="Edit File Details"
      >
        <form onSubmit={handleSaveMetadata} className="space-y-3">
          <div>
            <label className="label">Filename</label>
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="input"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Category</label>
              <select value={editCat} onChange={(e) => setEditCat(e.target.value)} className="input">
                {CATEGORIES.filter((c) => c !== "all").map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Folder</label>
              <select value={editFolder} onChange={(e) => setEditFolder(e.target.value)} className="input">
                <option value="">All Files (Root)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label">Tags</label>
            <input
              type="text"
              value={editTags}
              onChange={(e) => setEditTags(e.target.value)}
              className="input"
            />
          </div>
          <div>
            <label className="label">Description</label>
            <textarea
              rows={2}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              className="w-full p-3 rounded-xl bg-white border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:border-neutral-900"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setEditingFile(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingMeta}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Version History Modal */}
      <Modal
        open={Boolean(versionFile)}
        onClose={() => setVersionFile(null)}
        title={`Version History — ${versionFile?.original_name || ""}`}
        maxWidth="lg"
      >
        <div className="space-y-4">
          <form onSubmit={handleUploadNewVersion} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="file"
              required
              onChange={(e) => setNewVersionObj(e.target.files?.[0] || null)}
              className="flex-1 text-xs text-neutral-700 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-neutral-100 file:text-neutral-800 hover:file:bg-slate-700"
            />
            <Button type="submit" size="sm" loading={uploadingVersion} disabled={!newVersionObj}>
              Upload New Version
            </Button>
          </form>

          <div className="max-h-64 overflow-y-auto divide-y divide-neutral-200 border border-neutral-200 rounded-xl">
            {versions.map((v) => (
              <div key={v.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-neutral-900">
                    Version v{v.version_num} • {formatBytes(v.size_bytes)}
                  </div>
                  <div className="text-neutral-500 font-mono mt-0.5">
                    SHA-256: {v.sha256_hash.slice(0, 16)}... • Key {v.key_version} • {timeAgo(v.created_at)}
                  </div>
                </div>
                {versionFile && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      handleDownload(versionFile.id, `v${v.version_num}_${versionFile.original_name}`, v.version_num)
                    }
                  >
                    Download v{v.version_num}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      </Modal>

      {/* Share Modal (Hick's Law: 3 Preset Cards + Collapsed Advanced) */}
      <Modal
        open={Boolean(shareFile)}
        onClose={() => setShareFile(null)}
        title={`Share "${shareFile?.original_name || ""}"`}
        description={createdShareUrl ? "Your secure encrypted link is ready." : "Pick a sharing preset or customize access."}
        maxWidth="lg"
      >
        {createdShareUrl ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-200 text-xs text-emerald-200">
              {createdSummary}
            </div>
            <input
              readOnly
              value={createdShareUrl}
              onClick={(e) => (e.target as HTMLInputElement).select()}
              className="input font-mono text-xs text-neutral-900"
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setShareFile(null)}>
                Done
              </Button>
              <Button
                icon={<Copy className="w-4 h-4" />}
                onClick={() => {
                  navigator.clipboard?.writeText(createdShareUrl);
                  toast.success("Link copied to clipboard.");
                }}
              >
                Copy Link
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreateShare} className="space-y-4">
            {/* 3 Preset Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: "quick", title: "Quick link", desc: "Anyone • 24 hours" },
                  { id: "private", title: "Private", desc: "Specific email • 7 days" },
                  { id: "onetime", title: "One-time", desc: "1 download • 1 hour" },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applySharePreset(p.id)}
                  className={`p-3.5 rounded-xl border text-left transition ${
                    sharePreset === p.id
                      ? "bg-neutral-900 border-neutral-900 text-white"
                      : "bg-neutral-50 border-neutral-200 text-neutral-700 hover:border-neutral-400"
                  }`}
                >
                  <div className="text-sm font-semibold">{p.title}</div>
                  <div className={`text-xs mt-0.5 ${sharePreset === p.id ? "text-neutral-300" : "text-neutral-500"}`}>{p.desc}</div>
                </button>
              ))}
            </div>

            {shareAccess === "specific_email" && (
              <div>
                <label className="label">Recipient Email</label>
                <input
                  type="email"
                  required
                  placeholder="recipient@example.com"
                  value={shareEmail}
                  onChange={(e) => setShareEmail(e.target.value)}
                  className="input"
                />
              </div>
            )}

            {/* Progressive Disclosure: Advanced Options */}
            <div>
              <button
                type="button"
                onClick={() => setShowAdvancedShare((p) => !p)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-900"
              >
                {showAdvancedShare ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                Advanced options (password, limits, view-only)
              </button>

              {showAdvancedShare && (
                <div className="mt-3 space-y-3 pt-3 border-t border-neutral-200 animate-fade-in">
                  <input
                    type="text"
                    placeholder="Label (optional, e.g. For Finance Team)"
                    value={shareLabel}
                    onChange={(e) => setShareLabel(e.target.value)}
                    className="input"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="label">Permission</label>
                      <select
                        value={sharePerm}
                        onChange={(e) => setSharePerm(e.target.value as "download" | "view")}
                        className="input"
                      >
                        <option value="download">Download</option>
                        <option value="view">View Only (Inline)</option>
                      </select>
                    </div>
                    <div>
                      <label className="label">Access Level</label>
                      <select
                        value={shareAccess}
                        onChange={(e) =>
                          setShareAccess(e.target.value as "public" | "authenticated" | "specific_email")
                        }
                        className="input"
                      >
                        <option value="public">Anyone with link</option>
                        <option value="authenticated">Logged-in users</option>
                        <option value="specific_email">Specific email</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="label">Link Password (optional)</label>
                    <input
                      type="password"
                      minLength={4}
                      placeholder="Minimum 4 characters"
                      value={sharePassword}
                      onChange={(e) => setSharePassword(e.target.value)}
                      className="input"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="label">Expires in (hours)</label>
                      <input
                        type="number"
                        min={1}
                        value={shareHours}
                        onChange={(e) => setShareHours(e.target.value)}
                        className="input"
                      />
                    </div>
                    <div>
                      <label className="label">Max Downloads</label>
                      <input
                        type="number"
                        min={1}
                        placeholder="Unlimited"
                        value={shareMaxDownloads}
                        onChange={(e) => setShareMaxDownloads(e.target.value)}
                        className="input"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setShareFile(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={creatingShare}>
                Generate Link
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Confirm Delete File */}
      <ConfirmDialog
        open={Boolean(confirmDeleteFile)}
        onClose={() => setConfirmDeleteFile(null)}
        title="Delete encrypted file?"
        message={`This will permanently delete "${confirmDeleteFile?.original_name || ""}", all its encrypted versions, and any active share links.`}
        confirmLabel="Delete File"
        onConfirm={handleConfirmDeleteFile}
      />

      {/* Confirm Delete Folder */}
      <ConfirmDialog
        open={Boolean(confirmDeleteFolder)}
        onClose={() => setConfirmDeleteFolder(null)}
        title="Delete folder?"
        message={`Folder "${confirmDeleteFolder?.name || ""}" will be removed. Any files inside will safely move back to All Files.`}
        confirmLabel="Delete Folder"
        onConfirm={handleConfirmDeleteFolder}
      />
    </div>
  );
}
