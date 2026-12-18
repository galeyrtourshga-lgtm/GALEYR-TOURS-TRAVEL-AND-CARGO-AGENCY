import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save, ShieldCheck } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile, PermissionRecord, RoleRecord } from '../types/phase1.ts';

const PRIVILEGED_PERMISSION_CODES = new Set([
  'roles.manage',
  'users.manage',
  'settings.manage',
  'audit.view',
  'branches.manage',
]);

interface RolesPageProps {
  currentUser: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

export const RolesPage: React.FC<RolesPageProps> = ({ currentUser, onToast }) => {
  const qc = useQueryClient();
  const isSuperAdmin = currentUser.roleSlug === 'super_admin';
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [newRoleAllBranches, setNewRoleAllBranches] = useState(false);
  const [draftPerms, setDraftPerms] = useState<string[]>([]);

  const rolesQuery = useQuery({
    queryKey: ['roles', 'full'],
    queryFn: () => authFetch<{ items: RoleRecord[]; allPermissions: PermissionRecord[] }>('/api/roles'),
  });

  const roles = rolesQuery.data?.items || [];
  const allPerms = rolesQuery.data?.allPermissions || [];

  const activeRole = roles.find((r) => r.id === selectedRoleId) || roles[0] || null;
  const activePerms = creating ? draftPerms : selectedRoleId ? draftPerms : activeRole?.permissions || [];

  const selectRole = (role: RoleRecord) => {
    setCreating(false);
    setSelectedRoleId(role.id);
    setDraftPerms(role.permissions);
  };

  const isRoleLocked =
    !creating &&
    (activeRole?.slug === 'super_admin' ||
      (!isSuperAdmin && activeRole?.slug === 'admin'));

  const togglePerm = (code: string) => {
    if (isRoleLocked) return;
    if (!isSuperAdmin && PRIVILEGED_PERMISSION_CODES.has(code)) return;
    const base = creating || selectedRoleId ? draftPerms : activeRole?.permissions || [];
    if (base.includes(code)) {
      setDraftPerms(base.filter((p) => p !== code));
    } else {
      setDraftPerms([...base, code]);
    }
    if (!creating && activeRole && !selectedRoleId) {
      setSelectedRoleId(activeRole.id);
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (creating) {
        return authFetch('/api/roles', {
          method: 'POST',
          body: JSON.stringify({
            name: newRoleName,
            description: newRoleDesc,
            hasAllBranches: newRoleAllBranches,
            permissionCodes: draftPerms,
          }),
        });
      }
      if (!activeRole) throw new Error('No role selected');
      return authFetch(`/api/roles/${activeRole.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          permissionCodes: activePerms,
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      setCreating(false);
      setNewRoleName('');
      setNewRoleDesc('');
      onToast(creating ? 'Custom role created.' : 'Role permissions updated.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to save role', true),
  });

  const groupedPerms = allPerms.reduce<Record<string, PermissionRecord[]>>((acc, perm) => {
    acc[perm.module] = acc[perm.module] || [];
    acc[perm.module].push(perm);
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#0F294A] dark:text-amber-400" />
            <span>Roles &amp; Granular Permissions</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Enforced server-side on every endpoint. Admins can customize roles or create new roles.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setCreating(true);
            setSelectedRoleId(null);
            setDraftPerms(['customers.view', 'shipments.view']);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white"
        >
          <Plus className="w-4 h-4" />
          <span>Create Custom Role</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 px-2">
            System &amp; Custom Roles
          </div>
          {roles.map((role) => {
            const isSelected = !creating && activeRole?.id === role.id;
            return (
              <button
                key={role.id}
                type="button"
                onClick={() => selectRole(role)}
                className={`w-full text-left p-3 rounded-lg border transition-colors ${
                  isSelected
                    ? 'bg-[#0F294A] text-white border-[#0F294A]'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>{role.name}</span>
                  <span className={`font-mono text-[11px] ${isSelected ? 'text-amber-300' : 'text-slate-500'}`}>
                    {role.permissions.length} perms
                  </span>
                </div>
                <div className={`text-[11px] mt-1 ${isSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                  {role.description}
                </div>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {creating ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <label htmlFor="new-role-name" className="block font-medium mb-1">Custom Role Name *</label>
                <input
                  id="new-role-name"
                  required
                  placeholder="e.g. Customs Auditor"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label htmlFor="new-role-desc" className="block font-medium mb-1">Description</label>
                <input
                  id="new-role-desc"
                  placeholder="Purpose and scope"
                  value={newRoleDesc}
                  onChange={(e) => setNewRoleDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <label className="sm:col-span-2 inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newRoleAllBranches}
                  onChange={(e) => setNewRoleAllBranches(e.target.checked)}
                />
                <span>Allow All-Branches Read/Operations Scope</span>
              </label>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {activeRole?.name || 'Select a role'}
                </h2>
                <p className="text-xs text-slate-500">
                  {activeRole?.slug === 'super_admin'
                    ? 'Super Admin retains unrestricted access to all permissions.'
                    : isRoleLocked
                      ? 'Only a Super Admin can modify privileged administrative roles.'
                      : 'Select permissions enabled for this role.'}
                </p>
              </div>
              {activeRole && !isRoleLocked && (
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saveMutation.isPending ? 'Saving...' : 'Save Permissions'}</span>
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {Object.entries(groupedPerms).map(([modName, perms]) => (
              <div
                key={modName}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2"
              >
                <div className="text-xs font-bold uppercase tracking-wider text-[#0F294A] dark:text-amber-400">
                  {modName}
                </div>
                <div className="space-y-1.5">
                  {perms.map((p) => {
                    const checked = activePerms.includes(p.code);
                    const permLocked =
                      isRoleLocked || (!isSuperAdmin && PRIVILEGED_PERMISSION_CODES.has(p.code));
                    return (
                      <label key={p.code} className="flex items-start gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={permLocked}
                          onChange={() => togglePerm(p.code)}
                          className="mt-0.5 disabled:opacity-50"
                        />
                        <span>
                          <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                            {p.code}
                          </span>
                          <span className="block text-[11px] text-slate-500">{p.description}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {creating && (
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!newRoleName.trim() || saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] text-white disabled:opacity-50"
              >
                {saveMutation.isPending ? 'Creating...' : 'Create Role'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
