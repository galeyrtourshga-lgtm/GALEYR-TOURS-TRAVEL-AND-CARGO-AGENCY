import React, { useState } from 'react';
import { Building2, History, KeyRound, MonitorDown, Settings, ShieldCheck, Users } from 'lucide-react';
import type { AuthUserProfile } from '../types/phase1.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { SettingsPage } from './SettingsPage.tsx';
import { BranchesPage } from './BranchesPage.tsx';
import { UsersPage } from './UsersPage.tsx';
import { RolesPage } from './RolesPage.tsx';
import { AuditLogsPage } from './AuditLogsPage.tsx';
import { SecuritySettingsCard } from './SecuritySettingsCard.tsx';
import { DesktopAppInstallCard } from './DesktopAppInstallCard.tsx';

interface SettingsWorkspaceProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

export const SettingsWorkspace: React.FC<SettingsWorkspaceProps> = ({ user, onToast }) => {
  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };

  const tabs = [
    {
      id: 'security',
      label: 'My Security & MFA',
      icon: KeyRound,
      allowed: true,
    },
    {
      id: 'desktop-app',
      label: 'Desktop App',
      icon: MonitorDown,
      allowed: true,
    },
    {
      id: 'company',
      label: 'Company & Numbering',
      icon: Settings,
      allowed: hasPermission(rbacSubject, 'settings.manage'),
    },
    { id: 'branches', label: 'Branches', icon: Building2, allowed: true },
    {
      id: 'users',
      label: 'Users & Sessions',
      icon: Users,
      allowed: hasPermission(rbacSubject, 'users.manage'),
    },
    {
      id: 'roles',
      label: 'Roles & Permissions',
      icon: ShieldCheck,
      allowed: hasPermission(rbacSubject, 'roles.manage'),
    },
    {
      id: 'audit',
      label: 'Audit Logs',
      icon: History,
      allowed: hasPermission(rbacSubject, 'audit.view'),
    },
  ].filter((t) => t.allowed);

  const [activeTab, setActiveTab] = useState(tabs[0]?.id || 'security');

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 flex flex-wrap gap-1.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#0F294A] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'security' && <SecuritySettingsCard currentUser={user} onToast={onToast} />}
      {activeTab === 'desktop-app' && <DesktopAppInstallCard />}
      {activeTab === 'company' && <SettingsPage onToast={onToast} />}
      {activeTab === 'branches' && <BranchesPage user={user} onToast={onToast} />}
      {activeTab === 'users' && <UsersPage currentUser={user} onToast={onToast} />}
      {activeTab === 'roles' && <RolesPage currentUser={user} onToast={onToast} />}
      {activeTab === 'audit' && <AuditLogsPage />}
    </div>
  );
};
