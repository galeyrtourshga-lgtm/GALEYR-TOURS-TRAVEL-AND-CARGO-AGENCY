import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, Hash, History, ShieldCheck, Users } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  AuditLogRecord,
  AuthUserProfile,
  BranchRecord,
  CompanySettingsRecord,
  NumberingSettingRecord,
  RoleRecord,
  UserRecord,
} from '../types/phase1.ts';
import { formatAutoNumber, hasPermission } from '../utils/phase1Logic.ts';

interface OverviewPageProps {
  user: AuthUserProfile;
  company?: CompanySettingsRecord;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ user, company }) => {
  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };

  const canManageUsers = hasPermission(rbacSubject, 'users.manage');
  const canManageRoles = hasPermission(rbacSubject, 'roles.manage');
  const canManageSettings = hasPermission(rbacSubject, 'settings.manage');
  const canViewAudit = hasPermission(rbacSubject, 'audit.view');

  const branchesQuery = useQuery({
    queryKey: ['branches', 'overview'],
    queryFn: () => authFetch<{ items: BranchRecord[]; total: number }>('/api/branches?pageSize=50'),
  });

  const usersQuery = useQuery({
    queryKey: ['users', 'overview'],
    queryFn: () => authFetch<{ items: UserRecord[]; total: number }>('/api/users?pageSize=50'),
    enabled: canManageUsers,
  });

  const rolesQuery = useQuery({
    queryKey: ['roles', 'overview'],
    queryFn: () => authFetch<{ items: RoleRecord[] }>('/api/roles'),
    enabled: canManageRoles,
  });

  const settingsQuery = useQuery({
    queryKey: ['settings', 'overview'],
    queryFn: () => authFetch<{ numbering: NumberingSettingRecord[] }>('/api/settings'),
    enabled: canManageSettings,
  });

  const auditQuery = useQuery({
    queryKey: ['audit-logs', 'overview'],
    queryFn: () => authFetch<{ items: AuditLogRecord[]; total: number }>('/api/audit-logs?pageSize=8'),
    enabled: canViewAudit,
  });

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            Phase 1 Foundation Active
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
            {company?.companyName || 'GALEYR Tours & Travel Agency LTD'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Signed in as <strong>{user.fullName}</strong> ({user.roleName}) ·{' '}
            {user.hasAllBranches ? 'All Branches Access' : user.branchName || 'Unassigned Branch'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canManageSettings && (
            <Link
              to="/settings"
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white"
            >
              Configure Settings &amp; Numbering
            </Link>
          )}
          {canManageUsers && (
            <Link
              to="/users"
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Manage Staff
            </Link>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Branches</span>
            <Building2 className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
          </div>
          <div className="text-2xl font-bold mt-2 font-mono">
            {branchesQuery.isLoading ? '...' : branchesQuery.data?.total ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Regional operational hubs</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Registered Staff</span>
            <Users className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
          </div>
          <div className="text-2xl font-bold mt-2 font-mono">
            {!canManageUsers ? 'Restricted' : usersQuery.isLoading ? '...' : usersQuery.data?.total ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Status-enforced user accounts</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>RBAC Roles</span>
            <ShieldCheck className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
          </div>
          <div className="text-2xl font-bold mt-2 font-mono">
            {!canManageRoles ? user.permissions.length : rolesQuery.data?.items.length ?? '...'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {canManageRoles ? 'Granular role definitions' : 'Your active permissions'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Default Currency</span>
            <Hash className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
          </div>
          <div className="text-2xl font-bold mt-2 font-mono">
            {company?.defaultCurrency || 'USD'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Configured in Company Settings</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {canManageSettings && (
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Server-Side Numbering Sequences
            </h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {(settingsQuery.data?.numbering || []).map((seq) => (
                <div key={seq.entity} className="py-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">{seq.entity}</span>
                  <span className="font-mono font-semibold text-[#0F294A] dark:text-amber-400">
                    {formatAutoNumber(seq.prefix, seq.nextNumber, seq.padding)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div
          className={`${
            canManageSettings ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3`}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
              <span>Recent Audit Activity</span>
            </h2>
            {canViewAudit && (
              <Link to="/audit-logs" className="text-xs font-medium text-[#0F294A] dark:text-amber-400 hover:underline">
                View All
              </Link>
            )}
          </div>

          {!canViewAudit ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Audit log inspection is restricted to authorized administrators.
            </p>
          ) : auditQuery.isLoading ? (
            <p className="text-xs text-slate-500 py-6 text-center">Loading audit trail...</p>
          ) : (auditQuery.data?.items || []).length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No audit events recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditQuery.data?.items.map((log) => (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{log.action}</span>{' '}
                    <span className="text-slate-500">in {log.module}</span>
                    <div className="text-[11px] text-slate-500">
                      {log.userFullName || log.userEmail || 'System'}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 shrink-0">
                    {new Date(log.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
