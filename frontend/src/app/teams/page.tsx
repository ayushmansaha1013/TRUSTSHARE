"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  FileText,
  Plus,
  Share2,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import Modal from "@/components/ui/Modal";
import PageHeader from "@/components/ui/PageHeader";
import { useToast } from "@/components/ui/Toast";
import api, {
  apiError,
  FileItem,
  formatBytes,
  getStoredUser,
  OrgFileItem,
  OrgItem,
  OrgMemberItem,
  timeAgo,
  UserProfile,
} from "@/lib/api";

export default function TeamsPage() {
  const router = useRouter();
  const toast = useToast();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [orgs, setOrgs] = useState<OrgItem[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<number | null>(null);
  const [members, setMembers] = useState<OrgMemberItem[]>([]);
  const [orgFiles, setOrgFiles] = useState<OrgFileItem[]>([]);
  const [myFiles, setMyFiles] = useState<FileItem[]>([]);
  const [tab, setTab] = useState<"files" | "members">("files");
  const [loading, setLoading] = useState(true);

  // Create org modal
  const [showCreate, setShowCreate] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [orgDesc, setOrgDesc] = useState("");
  const [creating, setCreating] = useState(false);

  // Add member modal
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<"admin" | "member" | "guest">("member");

  // Share vault file with team modal
  const [showShareFile, setShowShareFile] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState("");
  const [sharePerm, setSharePerm] = useState<"download" | "view">("download");

  // Confirm dialogs
  const [confirmDeleteOrg, setConfirmDeleteOrg] = useState<OrgItem | null>(null);
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<OrgMemberItem | null>(null);
  const [confirmUnshareFile, setConfirmUnshareFile] = useState<OrgFileItem | null>(null);

  const loadOrgs = useCallback(async () => {
    try {
      const res = await api.get<OrgItem[]>("/api/teams");
      setOrgs(res.data);
      if (res.data.length > 0 && (selectedOrgId === null || !res.data.some((o) => o.id === selectedOrgId))) {
        setSelectedOrgId(res.data[0].id);
      }
    } catch {
      router.push("/login");
    } finally {
      setLoading(false);
    }
  }, [router, selectedOrgId]);

  const loadOrgDetails = useCallback(async (orgId: number) => {
    try {
      const [mRes, fRes] = await Promise.all([
        api.get<OrgMemberItem[]>(`/api/teams/${orgId}/members`),
        api.get<OrgFileItem[]>(`/api/teams/${orgId}/files`),
      ]);
      setMembers(mRes.data);
      setOrgFiles(fRes.data);
    } catch (err) {
      toast.error(apiError(err, "Failed to load team details."));
    }
  }, [toast]);

  useEffect(() => {
    if (!localStorage.getItem("ts_access_token")) {
      router.replace("/login");
      return;
    }
    setUser(getStoredUser());
    loadOrgs();
  }, [loadOrgs, router]);

  useEffect(() => {
    if (selectedOrgId !== null) loadOrgDetails(selectedOrgId);
  }, [selectedOrgId, loadOrgDetails]);

  const selectedOrg = orgs.find((o) => o.id === selectedOrgId) || null;
  const canCreateOrg = user?.role === "organization" || user?.role === "admin";
  const canManageTeam =
    user?.role === "admin" || selectedOrg?.my_role === "owner" || selectedOrg?.my_role === "admin";
  const isGuest = user?.role === "guest";

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await api.post<OrgItem>("/api/teams", {
        name: orgName.trim(),
        description: orgDesc.trim() || null,
      });
      setShowCreate(false);
      setOrgName("");
      setOrgDesc("");
      setSelectedOrgId(res.data.id);
      toast.success(`Team "${res.data.name}" created.`);
      loadOrgs();
    } catch (err) {
      toast.error(apiError(err, "Could not create team."));
    } finally {
      setCreating(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg) return;
    try {
      await api.post(`/api/teams/${selectedOrg.id}/members`, {
        email: memberEmail.trim(),
        role: memberRole,
      });
      setShowAddMember(false);
      setMemberEmail("");
      toast.success("Member added to team.");
      loadOrgDetails(selectedOrg.id);
      loadOrgs();
    } catch (err) {
      toast.error(apiError(err, "Could not add member."));
    }
  };

  const handleChangeMemberRole = async (member: OrgMemberItem, role: "admin" | "member" | "guest") => {
    if (!selectedOrg) return;
    try {
      await api.patch(`/api/teams/${selectedOrg.id}/members/${member.id}`, { role });
      toast.success(`Updated ${member.email} to ${role}.`);
      loadOrgDetails(selectedOrg.id);
    } catch (err) {
      toast.error(apiError(err, "Failed to update role."));
    }
  };

  const openShareModal = async () => {
    const res = await api.get<FileItem[]>("/api/files");
    setMyFiles(res.data);
    setSelectedFileId(res.data[0] ? String(res.data[0].id) : "");
    setSharePerm("download");
    setShowShareFile(true);
  };

  const handleShareFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !selectedFileId) return;
    try {
      await api.post(`/api/teams/${selectedOrg.id}/files`, {
        file_id: Number(selectedFileId),
        permission: sharePerm,
      });
      setShowShareFile(false);
      toast.success("Encrypted file shared with team.");
      loadOrgDetails(selectedOrg.id);
      loadOrgs();
    } catch (err) {
      toast.error(apiError(err, "Could not share file."));
    }
  };

  const handleDownloadOrgFile = async (f: OrgFileItem) => {
    if (!selectedOrg) return;
    try {
      const res = await api.get(`/api/teams/${selectedOrg.id}/files/${f.id}/download`, {
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = f.original_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Decrypted "${f.original_name}".`);
    } catch (err) {
      toast.error(apiError(err, "Download failed."));
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-neutral-900">
      <Navbar user={user} />

      <main className="max-w-7xl mx-auto px-4 py-6">
        <PageHeader
          title={user?.role === "organization" ? "Organization Workspaces" : user?.role === "admin" ? "All Organizations" : "Invited Teams"}
          subtitle={
            canCreateOrg
              ? "Create workspaces, assign member/guest roles, and share encrypted team documents."
              : "Collaborate inside teams you have been invited to."
          }
          action={
            canCreateOrg && (
              <Button icon={<Plus className="w-4 h-4" />} onClick={() => setShowCreate(true)}>
                New Team
              </Button>
            )
          }
        />

        {isGuest && (
          <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
            You are signed in as an <strong>External User</strong>. You can view and download files shared with your teams, but cannot create organizations or upload files.
          </div>
        )}

        {user?.role === "user" && (
          <div className="mb-5 p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs">
            You are signed in as an <strong>Individual User</strong>. Join workspaces invited by an Organization account, or register an Organization account to create new teams.
          </div>
        )}

        {loading ? (
          <div className="space-y-3">
            <div className="h-20 skeleton" />
            <div className="h-20 skeleton" />
          </div>
        ) : orgs.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Users className="w-7 h-7" />}
              title="No teams yet"
              text={
                !canCreateOrg
                  ? "Ask an Organization or Admin account to invite your email address."
                  : "Create your first team or organization to share encrypted files with members and guests."
              }
              action={
                canCreateOrg && (
                  <Button icon={<Plus className="w-4 h-4" />} onClick={() => setShowCreate(true)}>
                    Create your first team
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Team List */}
            <aside className="lg:col-span-4 space-y-2.5">
              {orgs.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setSelectedOrgId(o.id)}
                  className={`w-full text-left p-4 rounded-2xl border transition ${
                    selectedOrgId === o.id
                      ? "bg-neutral-900 border-neutral-900 text-white"
                      : "bg-white border-neutral-200 text-neutral-700 hover:border-neutral-400"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">{o.name}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] uppercase font-semibold bg-neutral-100 text-neutral-800">
                      {o.my_role}
                    </span>
                  </div>
                  <p className={`text-xs mt-1 ${selectedOrgId === o.id ? "text-neutral-300" : "text-neutral-500"}`}>
                    {o.member_count} members • {o.file_count} shared files
                  </p>
                </button>
              ))}
            </aside>

            {/* Team Workspace */}
            {selectedOrg && (
              <section className="lg:col-span-8 card p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold text-neutral-900">{selectedOrg.name}</h2>
                    {selectedOrg.description && (
                      <p className="text-sm text-neutral-500 mt-1">{selectedOrg.description}</p>
                    )}
                  </div>
                  {(user?.role === "admin" || selectedOrg.my_role === "owner") && (
                    <Button
                      size="sm"
                      variant="danger"
                      icon={<Trash2 className="w-3.5 h-3.5" />}
                      onClick={() => setConfirmDeleteOrg(selectedOrg)}
                    >
                      Delete Team
                    </Button>
                  )}
                </div>

                {/* Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-3">
                  <div className="inline-flex gap-1 p-1 rounded-xl bg-neutral-50 border border-neutral-200">
                    <button
                      onClick={() => setTab("files")}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                        tab === "files" ? "bg-neutral-900 text-white font-semibold" : "text-neutral-500 hover:text-neutral-900"
                      }`}
                    >
                      Shared Files ({orgFiles.length})
                    </button>
                    <button
                      onClick={() => setTab("members")}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                        tab === "members" ? "bg-neutral-900 text-white font-semibold" : "text-neutral-500 hover:text-neutral-900"
                      }`}
                    >
                      Members ({members.length})
                    </button>
                  </div>

                  {tab === "files" && !isGuest && selectedOrg.my_role !== "guest" && (
                    <Button size="sm" icon={<Share2 className="w-3.5 h-3.5" />} onClick={openShareModal}>
                      Share File
                    </Button>
                  )}
                  {tab === "members" && canManageTeam && (
                    <Button size="sm" icon={<UserPlus className="w-3.5 h-3.5" />} onClick={() => setShowAddMember(true)}>
                      Add Member
                    </Button>
                  )}
                </div>

                {tab === "files" ? (
                  orgFiles.length === 0 ? (
                    <p className="text-sm text-neutral-500 py-8 text-center">
                      No encrypted files shared with this team yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-neutral-200">
                      {orgFiles.map((f) => (
                        <div key={f.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="p-2 rounded-xl bg-white/15 text-neutral-900 shrink-0">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-neutral-900 truncate">
                                {f.original_name}{" "}
                                <span className="text-xs text-neutral-800 font-normal">v{f.current_version}</span>
                              </div>
                              <div className="text-xs text-neutral-500">
                                {formatBytes(f.size_bytes)} • {f.permission} • Shared by {f.shared_by_email || "member"} • {timeAgo(f.created_at)}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<Download className="w-3.5 h-3.5" />}
                              onClick={() => handleDownloadOrgFile(f)}
                            >
                              Download
                            </Button>
                            {canManageTeam && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmUnshareFile(f)}
                                aria-label="Remove file"
                              >
                                <Trash2 className="w-4 h-4 text-rose-600" />
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : (
                  <div className="divide-y divide-neutral-200">
                    {members.map((m) => (
                      <div key={m.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                        <div>
                          <div className="font-medium text-neutral-900">{m.full_name}</div>
                          <div className="text-xs text-neutral-500">{m.email}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          {canManageTeam && m.role !== "owner" ? (
                            <select
                              value={m.role}
                              onChange={(e) =>
                                handleChangeMemberRole(m, e.target.value as "admin" | "member" | "guest")
                              }
                              className="h-8 px-2.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-800"
                            >
                              <option value="admin">admin</option>
                              <option value="member">member</option>
                              <option value="guest">guest</option>
                            </select>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded text-xs uppercase font-semibold bg-neutral-100 text-neutral-800">
                              {m.role}
                            </span>
                          )}
                          {canManageTeam && m.role !== "owner" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmRemoveMember(m)}
                              aria-label="Remove member"
                            >
                              <Trash2 className="w-4 h-4 text-rose-600" />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </main>

      {/* Create Team Modal */}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Create Team / Organization">
        <form onSubmit={handleCreateOrg} className="space-y-3">
          <div>
            <label className="label">Team Name</label>
            <input
              type="text"
              required
              minLength={2}
              placeholder="e.g. Engineering Ops"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="input"
            />
          </div>
          <div>
            <label className="label">Description (optional)</label>
            <textarea
              rows={2}
              placeholder="What files does this team collaborate on?"
              value={orgDesc}
              onChange={(e) => setOrgDesc(e.target.value)}
              className="w-full p-3 rounded-xl bg-white border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:border-neutral-900"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Create Team
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Member Modal */}
      <Modal
        open={showAddMember}
        onClose={() => setShowAddMember(false)}
        title="Add Team Member"
        description="Invite any registered user (Individual or Guest) by email."
      >
        <form onSubmit={handleAddMember} className="space-y-3">
          <div>
            <label className="label">User Email</label>
            <input
              type="email"
              required
              placeholder="colleague@example.com"
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              className="input"
            />
          </div>
          <div>
            <label className="label">Team Role</label>
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as "admin" | "member" | "guest")}
              className="input"
            >
              <option value="member">Member (view, download &amp; share files)</option>
              <option value="admin">Admin (manage members &amp; files)</option>
              <option value="guest">Guest / External (read-only access)</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setShowAddMember(false)}>
              Cancel
            </Button>
            <Button type="submit">Add Member</Button>
          </div>
        </form>
      </Modal>

      {/* Share File With Team Modal */}
      <Modal open={showShareFile} onClose={() => setShowShareFile(false)} title="Share File with Team">
        {myFiles.length === 0 ? (
          <p className="text-sm text-neutral-500">Upload a file in your Vault first before sharing it here.</p>
        ) : (
          <form onSubmit={handleShareFile} className="space-y-3">
            <div>
              <label className="label">Select File</label>
              <select
                value={selectedFileId}
                onChange={(e) => setSelectedFileId(e.target.value)}
                className="input"
              >
                {myFiles.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.original_name} ({formatBytes(f.size_bytes)})
                  </option>
                ))}
              </select>
            </div>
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
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setShowShareFile(false)}>
                Cancel
              </Button>
              <Button type="submit">Share with Team</Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDeleteOrg)}
        onClose={() => setConfirmDeleteOrg(null)}
        title="Delete team?"
        message={`Team "${confirmDeleteOrg?.name || ""}" will be removed. Original files remain safely in their owners' vaults.`}
        confirmLabel="Delete Team"
        onConfirm={async () => {
          if (!confirmDeleteOrg) return;
          await api.delete(`/api/teams/${confirmDeleteOrg.id}`);
          setSelectedOrgId(null);
          toast.info("Team deleted.");
          loadOrgs();
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmRemoveMember)}
        onClose={() => setConfirmRemoveMember(null)}
        title="Remove member?"
        message={`${confirmRemoveMember?.email || ""} will lose access to this team's shared files.`}
        confirmLabel="Remove"
        onConfirm={async () => {
          if (!selectedOrg || !confirmRemoveMember) return;
          await api.delete(`/api/teams/${selectedOrg.id}/members/${confirmRemoveMember.id}`);
          toast.info("Member removed.");
          loadOrgDetails(selectedOrg.id);
          loadOrgs();
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmUnshareFile)}
        onClose={() => setConfirmUnshareFile(null)}
        title="Unshare file from team?"
        message={`"${confirmUnshareFile?.original_name || ""}" will be removed from this team workspace.`}
        confirmLabel="Remove File"
        onConfirm={async () => {
          if (!selectedOrg || !confirmUnshareFile) return;
          await api.delete(`/api/teams/${selectedOrg.id}/files/${confirmUnshareFile.id}`);
          toast.info("File removed from team.");
          loadOrgDetails(selectedOrg.id);
          loadOrgs();
        }}
      />
    </div>
  );
}
