"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  FileText,
  KeyRound,
  Plus,
  Share2,
  ShieldCheck,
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
  OrgRoleItem,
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
  const [orgRoles, setOrgRoles] = useState<OrgRoleItem[]>([]);
  const [myFiles, setMyFiles] = useState<FileItem[]>([]);
  const [tab, setTab] = useState<"files" | "members" | "roles">("files");
  const [loading, setLoading] = useState(true);

  // Create org modal
  const [showCreate, setShowCreate] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [orgDesc, setOrgDesc] = useState("");
  const [creating, setCreating] = useState(false);

  // Add member modal
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<string>("member");

  // Create custom role modal (Option B)
  const [showCreateRole, setShowCreateRole] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [roleCanShare, setRoleCanShare] = useState(true);
  const [roleCanManageFiles, setRoleCanManageFiles] = useState(false);
  const [roleCanManageMembers, setRoleCanManageMembers] = useState(false);
  const [roleCanPromote, setRoleCanPromote] = useState(false);
  const [roleRequireMfa, setRoleRequireMfa] = useState(false);
  const [savingRole, setSavingRole] = useState(false);

  // Share vault file with team modal
  const [showShareFile, setShowShareFile] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState("");
  const [sharePerm, setSharePerm] = useState<"download" | "view">("download");

  // Confirm dialogs
  const [confirmDeleteOrg, setConfirmDeleteOrg] = useState<OrgItem | null>(null);
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<OrgMemberItem | null>(null);
  const [confirmUnshareFile, setConfirmUnshareFile] = useState<OrgFileItem | null>(null);
  const [confirmDeleteRole, setConfirmDeleteRole] = useState<OrgRoleItem | null>(null);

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
      const [mRes, fRes, rRes] = await Promise.all([
        api.get<OrgMemberItem[]>(`/api/teams/${orgId}/members`),
        api.get<OrgFileItem[]>(`/api/teams/${orgId}/files`),
        api.get<OrgRoleItem[]>(`/api/teams/${orgId}/roles`),
      ]);
      setMembers(mRes.data);
      setOrgFiles(fRes.data);
      setOrgRoles(rRes.data);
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
  const perms = selectedOrg?.my_permissions || {};
  const mfaBlocked = Boolean(selectedOrg?.mfa_blocked);
  const canCreateOrg = user?.role === "organization" || user?.role === "admin";
  const isTopAdmin = user?.role === "admin" || selectedOrg?.my_role === "owner";
  const canManageRoles = user?.role === "admin" || selectedOrg?.my_role === "owner" || selectedOrg?.my_role === "admin";
  const canShareFiles = !mfaBlocked && Boolean(perms.can_share_files);
  const canManageFiles = !mfaBlocked && Boolean(perms.can_manage_files);
  const canManageMembers = !mfaBlocked && Boolean(perms.can_manage_members);
  const canPromoteMembers = !mfaBlocked && Boolean(perms.can_promote_members);
  const isGuest = user?.role === "guest";

  const assignableRoles = orgRoles.filter(
    (r) => r.key !== "owner" && (r.key !== "admin" || isTopAdmin)
  );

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

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg) return;
    setSavingRole(true);
    try {
      const res = await api.post<OrgRoleItem>(`/api/teams/${selectedOrg.id}/roles`, {
        name: roleName.trim(),
        can_share_files: roleCanShare,
        can_manage_files: roleCanManageFiles,
        can_manage_members: roleCanManageMembers,
        can_promote_members: roleCanPromote,
        require_mfa: roleRequireMfa,
      });
      setShowCreateRole(false);
      setRoleName("");
      setRoleCanShare(true);
      setRoleCanManageFiles(false);
      setRoleCanManageMembers(false);
      setRoleCanPromote(false);
      setRoleRequireMfa(false);
      toast.success(`Custom role "${res.data.name}" created.`);
      loadOrgDetails(selectedOrg.id);
    } catch (err) {
      toast.error(apiError(err, "Could not create custom role."));
    } finally {
      setSavingRole(false);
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
      setMemberRole("member");
      toast.success("Member added to team.");
      loadOrgDetails(selectedOrg.id);
      loadOrgs();
    } catch (err) {
      toast.error(apiError(err, "Could not add member."));
    }
  };

  const handleChangeMemberRole = async (member: OrgMemberItem, role: string) => {
    if (!selectedOrg) return;
    try {
      const res = await api.patch<OrgMemberItem>(`/api/teams/${selectedOrg.id}/members/${member.id}`, { role });
      toast.success(`Updated ${member.email} to ${res.data.role_label || role}.`);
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
              ? "Create workspaces, define custom roles (e.g. Manager, Auditor), and enforce 2FA."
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
                    <span className="px-2 py-0.5 rounded text-[10px] uppercase font-semibold bg-neutral-100 text-neutral-800 shrink-0">
                      {o.my_role_label || o.my_role}
                    </span>
                  </div>
                  <p className={`text-xs mt-1 ${selectedOrgId === o.id ? "text-neutral-300" : "text-neutral-500"}`}>
                    {o.member_count} members • {o.file_count} shared files
                    {o.mfa_blocked ? " • 2FA Required" : ""}
                  </p>
                </button>
              ))}
            </aside>

            {/* Team Workspace */}
            {selectedOrg && (
              <section className="lg:col-span-8 card p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-xl font-bold text-neutral-900">{selectedOrg.name}</h2>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-neutral-100 text-neutral-800 border border-neutral-200">
                        Your level: {selectedOrg.my_role_label || selectedOrg.my_role}
                      </span>
                    </div>
                    {selectedOrg.description && (
                      <p className="text-sm text-neutral-500 mt-1">{selectedOrg.description}</p>
                    )}
                  </div>
                  {isTopAdmin && (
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

                {/* Role-level 2FA enforcement banner */}
                {mfaBlocked && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-amber-900">
                      <KeyRound className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          Two-Factor Authentication Required for {selectedOrg.my_role_label || selectedOrg.my_role}
                        </div>
                        <p className="text-amber-800 mt-0.5">
                          Enable free Authenticator App 2FA in Security Settings to download files or manage this workspace.
                        </p>
                      </div>
                    </div>
                    <Button size="sm" onClick={() => router.push("/settings")}>
                      Enable 2FA Now
                    </Button>
                  </div>
                )}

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
                    <button
                      onClick={() => setTab("roles")}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                        tab === "roles" ? "bg-neutral-900 text-white font-semibold" : "text-neutral-500 hover:text-neutral-900"
                      }`}
                    >
                      Roles ({orgRoles.length})
                    </button>
                  </div>

                  {tab === "files" && !isGuest && canShareFiles && (
                    <Button size="sm" icon={<Share2 className="w-3.5 h-3.5" />} onClick={openShareModal}>
                      Share File
                    </Button>
                  )}
                  {tab === "members" && canManageMembers && (
                    <Button size="sm" icon={<UserPlus className="w-3.5 h-3.5" />} onClick={() => setShowAddMember(true)}>
                      Add Member
                    </Button>
                  )}
                  {tab === "roles" && canManageRoles && !mfaBlocked && (
                    <Button size="sm" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setShowCreateRole(true)}>
                      New Custom Role
                    </Button>
                  )}
                </div>

                {tab === "files" && (
                  orgFiles.length === 0 ? (
                    <p className="text-sm text-neutral-500 py-8 text-center">
                      No encrypted files shared with this team yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-neutral-200">
                      {orgFiles.map((f) => (
                        <div key={f.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="p-2 rounded-xl bg-neutral-100 text-neutral-900 shrink-0">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-neutral-900 truncate">
                                {f.original_name}{" "}
                                <span className="text-xs text-neutral-500 font-normal">v{f.current_version}</span>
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
                              disabled={mfaBlocked}
                              icon={<Download className="w-3.5 h-3.5" />}
                              onClick={() => handleDownloadOrgFile(f)}
                            >
                              Download
                            </Button>
                            {canManageFiles && (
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
                )}

                {tab === "members" && (
                  <div className="divide-y divide-neutral-200">
                    {members.map((m) => {
                      const canEditThisMember =
                        canPromoteMembers && m.role !== "owner" && (m.role !== "admin" || isTopAdmin);
                      const canRemoveThisMember =
                        canManageMembers && m.role !== "owner" && (m.role !== "admin" || isTopAdmin);
                      return (
                        <div key={m.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-neutral-900">{m.full_name}</span>
                              {m.mfa_enabled && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold">
                                  <ShieldCheck className="w-3 h-3" /> 2FA
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-neutral-500">{m.email}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            {canEditThisMember ? (
                              <select
                                value={m.role}
                                onChange={(e) => handleChangeMemberRole(m, e.target.value)}
                                className="h-8 px-2.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs text-neutral-800"
                              >
                                {assignableRoles.map((r) => (
                                  <option key={r.key} value={r.key}>
                                    {r.name}{r.require_mfa ? " (2FA)" : ""}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded text-xs font-semibold bg-neutral-100 text-neutral-800">
                                {m.role_label || m.role}
                              </span>
                            )}
                            {canRemoveThisMember && (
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
                      );
                    })}
                  </div>
                )}

                {tab === "roles" && (
                  <div className="space-y-2.5">
                    {orgRoles.map((r) => (
                      <div
                        key={r.key}
                        className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-neutral-900">{r.name}</span>
                            <span className="px-2 py-0.5 rounded text-[10px] uppercase font-semibold bg-white border border-neutral-200 text-neutral-600">
                              {r.is_builtin ? "Built-in" : "Custom"}
                            </span>
                            {r.require_mfa && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 border border-amber-200 text-amber-800">
                                2FA Required
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5 text-[11px]">
                            {r.can_share_files && (
                              <span className="px-2 py-0.5 rounded bg-white border border-neutral-200 text-neutral-700">Share files</span>
                            )}
                            {r.can_manage_files && (
                              <span className="px-2 py-0.5 rounded bg-white border border-neutral-200 text-neutral-700">Manage files</span>
                            )}
                            {r.can_manage_members && (
                              <span className="px-2 py-0.5 rounded bg-white border border-neutral-200 text-neutral-700">Invite/remove members</span>
                            )}
                            {r.can_promote_members && (
                              <span className="px-2 py-0.5 rounded bg-white border border-neutral-200 text-neutral-700">Promote roles</span>
                            )}
                            {!r.can_share_files && !r.can_manage_files && !r.can_manage_members && !r.can_promote_members && (
                              <span className="px-2 py-0.5 rounded bg-white border border-neutral-200 text-neutral-500">Read &amp; download only</span>
                            )}
                          </div>
                        </div>
                        {!r.is_builtin && canManageRoles && !mfaBlocked && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirmDeleteRole(r)}
                            aria-label={`Delete role ${r.name}`}
                          >
                            <Trash2 className="w-4 h-4 text-rose-600" />
                          </Button>
                        )}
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

      {/* Create Custom Role Modal (Option B) */}
      <Modal
        open={showCreateRole}
        onClose={() => setShowCreateRole(false)}
        title="Create Custom Workspace Role"
        description="Define any role title (e.g. Security Manager, HR Lead, Auditor) and pick its permissions."
      >
        <form onSubmit={handleCreateRole} className="space-y-4">
          <div>
            <label className="label">Role Title</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={48}
              placeholder="e.g. Security Manager"
              value={roleName}
              onChange={(e) => setRoleName(e.target.value)}
              className="input"
            />
          </div>

          <div className="space-y-2.5 text-xs text-neutral-800">
            <div className="font-semibold text-neutral-700">Permissions</div>
            {[
              { label: "Can share vault files to workspace", checked: roleCanShare, set: setRoleCanShare },
              { label: "Can remove / manage workspace files", checked: roleCanManageFiles, set: setRoleCanManageFiles },
              { label: "Can invite & remove workspace members", checked: roleCanManageMembers, set: setRoleCanManageMembers },
              { label: "Can promote / change member roles", checked: roleCanPromote, set: setRoleCanPromote },
              { label: "Require Two-Factor Authentication (2FA) to access workspace actions", checked: roleRequireMfa, set: setRoleRequireMfa },
            ].map((item) => (
              <label key={item.label} className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => item.set(e.target.checked)}
                  className="w-4 h-4 rounded border-neutral-300 accent-neutral-900"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setShowCreateRole(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingRole}>
              Create Role
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Member Modal */}
      <Modal
        open={showAddMember}
        onClose={() => setShowAddMember(false)}
        title="Add Team Member"
        description="Invite any registered user by email and assign a built-in or custom role."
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
            <label className="label">Workspace Role</label>
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value)}
              className="input"
            >
              {assignableRoles.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}{r.require_mfa ? " (Requires 2FA)" : ""}
                </option>
              ))}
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

      <ConfirmDialog
        open={Boolean(confirmDeleteRole)}
        onClose={() => setConfirmDeleteRole(null)}
        title="Delete custom role?"
        message={`Members currently assigned "${confirmDeleteRole?.name || ""}" will be reset to standard Member.`}
        confirmLabel="Delete Role"
        onConfirm={async () => {
          if (!selectedOrg || !confirmDeleteRole?.id) return;
          await api.delete(`/api/teams/${selectedOrg.id}/roles/${confirmDeleteRole.id}`);
          toast.info(`Deleted role "${confirmDeleteRole.name}".`);
          loadOrgDetails(selectedOrg.id);
        }}
      />
    </div>
  );
}
