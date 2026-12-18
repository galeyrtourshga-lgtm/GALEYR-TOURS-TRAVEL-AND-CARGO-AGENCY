import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Edit3, LogOut, Plus, Search, ShieldAlert, UserCheck, Users } from 'lucide-react';
import { authFetch, logOutFirebase } from '../lib/firebase.ts';
import type {
  AuthUserProfile,
  BranchRecord,
  RoleRecord,
  SessionRecord,
  UserRecord,
  UserStatus,
} from '../types/phase1.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface UsersPageProps {
  currentUser: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

export const UsersPage: React.FC<UsersPageProps> = ({ currentUser, onToast }) => {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'users' | 'sessions'>('users');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<UserRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<UserRecord | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<SessionRecord | null>(null);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  const isSuperAdmin = currentUser.roleSlug === 'super_admin';
  const isEditingSelf = Boolean(editing && editing.id === currentUser.id);

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    roleId: 0,
    branchId: 0,
    hasAllBranches: false,
    status: 'ACTIVE' as UserStatus,
  });

  const usersQuery = useQuery({
    queryKey: ['users', search, statusFilter],
    queryFn: () =>
      authFetch<{ items: UserRecord[]; total: number }>(
        `/api/users?search=${encodeURIComponent(search)}&status=${encodeURIComponent(statusFilter)}&pageSize=50`
      ),
  });

  const rolesQuery = useQuery({
    queryKey: ['roles', 'select'],
    queryFn: () => authFetch<{ items: RoleRecord[] }>('/api/roles'),
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'select'],
    queryFn: () => authFetch<{ items: BranchRecord[] }>('/api/branches?pageSize=50'),
  });

  const sessionsQuery = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: () => authFetch<{ items: SessionRecord[] }>('/api/auth/sessions'),
    enabled: tab === 'sessions',
  });

  const saveUserMutation = useMutation({
    mutationFn: async () => {
      if (editing) {
        return authFetch(`/api/users/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: form.fullName,
            phone: form.phone,
            roleId: form.roleId,
            branchId: form.branchId || null,
            hasAllBranches: form.hasAllBranches,
            status: form.status,
            version: editing.version,
          }),
        });
      }
      return authFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName: form.fullName,
          email: form.email,
          phone: form.phone,
          roleId: form.roleId || rolesQuery.data?.items[0]?.id,
          branchId: form.branchId || branchesQuery.data?.items[0]?.id || null,
          hasAllBranches: form.hasAllBranches,
          status: form.status,
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      setShowForm(false);
      setEditing(null);
      onToast(editing ? 'Staff account updated.' : 'Staff account registered.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to save staff', true),
  });

  const deleteUserMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      setConfirmDelete(null);
      onToast('Staff account deactivated and soft-deleted.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Delete failed', true),
  });

  const revokeSessionMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/auth/sessions/${id}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['auth-sessions'] });
      setConfirmRevoke(null);
      onToast('Session revoked.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to revoke session', true),
  });

  const logoutAllMutation = useMutation({
    mutationFn: () => authFetch<{ ok: boolean }>('/api/auth/logout-all', { method: 'POST' }),
    onSuccess: async () => {
      setConfirmLogoutAll(false);
      await logOutFirebase();
      qc.clear();
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to revoke sessions', true),
  });

  const startEdit = (u: UserRecord) => {
    setEditing(u);
    setForm({
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      roleId: u.roleId,
      branchId: u.branchId || 0,
      hasAllBranches: u.hasAllBranches,
      status: u.status,
    });
    setShowForm(true);
  };

  const rolesList = (rolesQuery.data?.items || []).filter((r) =>
    isSuperAdmin ? true : r.slug !== 'super_admin' && r.slug !== 'admin'
  );
  const branchesList = branchesQuery.data?.items || [];
  const usersList = usersQuery.data?.items || [];
  const canManageTargetUser = (u: UserRecord) =>
    isSuperAdmin || (u.roleSlug !== 'super_admin' && u.roleSlug !== 'admin');

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-[#0F294A] dark:text-amber-400" />
            <span>Users &amp; Active Sessions</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Provision staff Google emails, assign roles and branches, enforce ACTIVE/SUSPENDED status, and revoke sessions
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg border ${
              tab === 'users'
                ? 'bg-[#0F294A] text-white border-[#0F294A]'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          >
            Staff Directory
          </button>
          <button
            type="button"
            onClick={() => setTab('sessions')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg border ${
              tab === 'sessions'
                ? 'bg-[#0F294A] text-white border-[#0F294A]'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          >
            Active Sessions
          </button>
          {tab === 'users' && (
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setForm({
                  fullName: '',
                  email: '',
                  phone: '',
                  roleId: rolesList[0]?.id || 0,
                  branchId: branchesList[0]?.id || 0,
                  hasAllBranches: false,
                  status: 'ACTIVE',
                });
                setShowForm(!showForm);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white"
            >
              <Plus className="w-4 h-4" />
              <span>{showForm ? 'Close' : 'Add Staff'}</span>
            </button>
          )}
        </div>
      </div>

      {tab === 'users' && (
        <>
          {showForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveUserMutation.mutate();
              }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {editing ? `Edit Staff (${editing.employeeCode})` : 'Register Staff Account'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div>
                  <label htmlFor="usr-name" className="block font-medium mb-1">Full Name *</label>
                  <input
                    id="usr-name"
                    required
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="usr-email" className="block font-medium mb-1">Corporate Email *</label>
                  <input
                    id="usr-email"
                    type="email"
                    required
                    disabled={Boolean(editing)}
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label htmlFor="usr-phone" className="block font-medium mb-1">Phone</label>
                  <input
                    id="usr-phone"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label htmlFor="usr-role" className="block font-medium mb-1">Role *</label>
                  <select
                    id="usr-role"
                    disabled={isEditingSelf}
                    value={form.roleId}
                    onChange={(e) => setForm({ ...form, roleId: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    {(isEditingSelf ? rolesQuery.data?.items || [] : rolesList).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="usr-branch" className="block font-medium mb-1">Assigned Branch</label>
                  <select
                    id="usr-branch"
                    disabled={isEditingSelf || !isSuperAdmin}
                    value={form.branchId}
                    onChange={(e) => setForm({ ...form, branchId: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    <option value={0}>Unassigned</option>
                    {branchesList.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="usr-status" className="block font-medium mb-1">Status</label>
                  <select
                    id="usr-status"
                    disabled={isEditingSelf}
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as UserStatus })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isEditingSelf || !isSuperAdmin}
                    checked={form.hasAllBranches}
                    onChange={(e) => setForm({ ...form, hasAllBranches: e.target.checked })}
                  />
                  <span>Grant Cross-Branch Access (overrides branch scope)</span>
                </label>
                <button
                  type="submit"
                  disabled={saveUserMutation.isPending}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white disabled:opacity-60"
                >
                  {saveUserMutation.isPending ? 'Saving...' : editing ? 'Update Staff' : 'Register Staff'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="search"
                aria-label="Search staff"
                placeholder="Search by name, email, code, or phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="INACTIVE">INACTIVE</option>
              <option value="SUSPENDED">SUSPENDED</option>
            </select>
          </div>

          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0F294A] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">Code</th>
                  <th className="px-4 py-3 font-semibold">Staff Member</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Branch Scope</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {usersQuery.isLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      Loading staff...
                    </td>
                  </tr>
                ) : usersList.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No matching staff accounts.
                    </td>
                  </tr>
                ) : (
                  usersList.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3 font-mono font-semibold">{u.employeeCode}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{u.fullName}</div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="px-4 py-3">{u.roleName}</td>
                      <td className="px-4 py-3">
                        {u.hasAllBranches ? 'All Branches' : u.branchName || 'Unassigned'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                            u.status === 'ACTIVE'
                              ? 'bg-emerald-100 text-emerald-700'
                              : u.status === 'SUSPENDED'
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {u.status === 'ACTIVE' ? (
                            <UserCheck className="w-3 h-3" />
                          ) : (
                            <ShieldAlert className="w-3 h-3" />
                          )}
                          <span>{u.status}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {canManageTargetUser(u) && (
                          <button
                            type="button"
                            onClick={() => startEdit(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        )}
                        {u.id !== currentUser.id && canManageTargetUser(u) && (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="md:hidden space-y-3">
            {usersList.map((u) => (
              <div
                key={u.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold">{u.employeeCode}</span>
                  <span className="font-semibold">{u.status}</span>
                </div>
                <div className="font-semibold text-sm">{u.fullName}</div>
                <div className="text-slate-500">{u.email}</div>
                <div className="text-slate-500">
                  {u.roleName} · {u.hasAllBranches ? 'All Branches' : u.branchName || 'Unassigned'}
                </div>
                <div className="flex gap-2 pt-2">
                  {canManageTargetUser(u) && (
                    <button
                      type="button"
                      onClick={() => startEdit(u)}
                      className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700"
                    >
                      Edit
                    </button>
                  )}
                  {u.id !== currentUser.id && canManageTargetUser(u) && (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(u)}
                      className="px-3 py-1.5 rounded border border-rose-300 text-rose-700"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'sessions' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setConfirmLogoutAll(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out All Devices</span>
            </button>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0F294A] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">Staff</th>
                  <th className="px-4 py-3 font-semibold">IP Address</th>
                  <th className="px-4 py-3 font-semibold">Created</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(sessionsQuery.data?.items || []).map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{s.userFullName}</div>
                      <div className="text-[11px] text-slate-500">{s.userEmail}</div>
                    </td>
                    <td className="px-4 py-3 font-mono">{s.ipAddress || '—'}</td>
                    <td className="px-4 py-3 font-mono">{new Date(s.createdAt).toLocaleString()}</td>
                    <td className="px-4 py-3">
                      {s.revokedAt ? (
                        <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[11px]">
                          Revoked
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[11px]">
                          Active
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!s.revokedAt && (
                        <button
                          type="button"
                          onClick={() => setConfirmRevoke(s)}
                          className="px-2.5 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Remove Staff Account"
        message={`Deactivate and soft-delete ${confirmDelete?.fullName} (${confirmDelete?.email})? All active sessions will be revoked immediately.`}
        confirmLabel="Remove Staff"
        busy={deleteUserMutation.isPending}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && deleteUserMutation.mutate(confirmDelete.id)}
      />

      <ConfirmDialog
        open={Boolean(confirmRevoke)}
        title="Revoke Session"
        message={`Immediately revoke active session #${confirmRevoke?.id} for ${confirmRevoke?.userEmail}?`}
        confirmLabel="Revoke Session"
        busy={revokeSessionMutation.isPending}
        onCancel={() => setConfirmRevoke(null)}
        onConfirm={() => confirmRevoke && revokeSessionMutation.mutate(confirmRevoke.id)}
      />

      <ConfirmDialog
        open={confirmLogoutAll}
        title="Sign Out All Devices"
        message="This will immediately revoke every active session for your account and sign you out now."
        confirmLabel="Revoke All & Sign Out"
        busy={logoutAllMutation.isPending}
        onCancel={() => setConfirmLogoutAll(false)}
        onConfirm={() => logoutAllMutation.mutate()}
      />
    </div>
  );
};
