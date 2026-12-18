import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Edit3, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile, BranchRecord } from '../types/phase1.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface BranchesPageProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

export const BranchesPage: React.FC<BranchesPageProps> = ({ user, onToast }) => {
  const qc = useQueryClient();
  const canManage = hasPermission(
    {
      roleSlug: user.roleSlug,
      status: user.status,
      branchId: user.branchId,
      hasAllBranches: user.hasAllBranches,
      permissions: user.permissions,
    },
    'branches.manage'
  );

  const [search, setSearch] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<BranchRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<BranchRecord | null>(null);

  const [form, setForm] = useState({
    code: '',
    name: '',
    city: '',
    region: '',
    country: 'Somaliland',
    phone: '',
    email: '',
    address: '',
    managerName: '',
    isMain: false,
    isActive: true,
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', search, includeDeleted],
    queryFn: () =>
      authFetch<{ items: BranchRecord[]; total: number }>(
        `/api/branches?search=${encodeURIComponent(search)}&includeDeleted=${includeDeleted}&pageSize=50`
      ),
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing) {
        return authFetch<{ branch: BranchRecord }>(`/api/branches/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...form, version: editing.version }),
        });
      }
      return authFetch<{ branch: BranchRecord }>('/api/branches', {
        method: 'POST',
        body: JSON.stringify(form),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['branches'] });
      onToast(editing ? 'Branch updated successfully.' : 'Branch created successfully.');
      setShowForm(false);
      setEditing(null);
      setForm({
        code: '',
        name: '',
        city: '',
        region: '',
        country: 'Somaliland',
        phone: '',
        email: '',
        address: '',
        managerName: '',
        isMain: false,
        isActive: true,
      });
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to save branch', true),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/branches/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['branches'] });
      setConfirmDelete(null);
      onToast('Branch moved to recycle bin.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to delete branch', true),
  });

  const restoreMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/branches/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['branches'] });
      onToast('Branch restored.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Restore failed', true),
  });

  const startEdit = (b: BranchRecord) => {
    setEditing(b);
    setForm({
      code: b.code,
      name: b.name,
      city: b.city,
      region: b.region,
      country: b.country,
      phone: b.phone,
      email: b.email,
      address: b.address,
      managerName: b.managerName || '',
      isMain: b.isMain,
      isActive: b.isActive,
    });
    setShowForm(true);
  };

  const items = branchesQuery.data?.items || [];

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#0F294A] dark:text-amber-400" />
            <span>Branches &amp; Regional Hubs</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Branch isolation scope, head office configuration, and soft-delete recovery
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setForm({
                code: '',
                name: '',
                city: '',
                region: '',
                country: 'Somaliland',
                phone: '',
                email: '',
                address: '',
                managerName: '',
                isMain: false,
                isActive: true,
              });
              setShowForm(!showForm);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white"
          >
            <Plus className="w-4 h-4" />
            <span>{showForm ? 'Close Form' : 'Add Branch'}</span>
          </button>
        )}
      </div>

      {showForm && canManage && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            {editing ? `Edit Branch (${editing.code})` : 'Create New Branch'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label htmlFor="br-code" className="block font-medium mb-1">Branch Code *</label>
              <input
                id="br-code"
                required
                placeholder="e.g. BBO-01"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label htmlFor="br-name" className="block font-medium mb-1">Branch Name *</label>
              <input
                id="br-name"
                required
                placeholder="Berbera Port Hub"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="br-city" className="block font-medium mb-1">City *</label>
              <input
                id="br-city"
                required
                placeholder="Berbera"
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="br-country" className="block font-medium mb-1">Country</label>
              <input
                id="br-country"
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="br-region" className="block font-medium mb-1">Region</label>
              <input
                id="br-region"
                value={form.region}
                onChange={(e) => setForm({ ...form, region: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="br-phone" className="block font-medium mb-1">Phone</label>
              <input
                id="br-phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="br-email" className="block font-medium mb-1">Email</label>
              <input
                id="br-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="br-address" className="block font-medium mb-1">Street Address</label>
              <input
                id="br-address"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="br-manager" className="block font-medium mb-1">Branch Manager</label>
              <input
                id="br-manager"
                placeholder="e.g. Xasan Cabdi"
                value={form.managerName}
                onChange={(e) => setForm({ ...form, managerName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                <span>Active Branch</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isMain}
                  onChange={(e) => setForm({ ...form, isMain: e.target.checked })}
                />
                <span>Main Head Office</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white disabled:opacity-60"
            >
              {saveMutation.isPending ? 'Saving...' : editing ? 'Update Branch' : 'Create Branch'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="search"
            aria-label="Search branches"
            placeholder="Search by code, name, or city..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={includeDeleted}
            onChange={(e) => setIncludeDeleted(e.target.checked)}
          />
          <span>Show Deleted Branches</span>
        </label>
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#0F294A] text-white">
            <tr>
              <th className="px-4 py-3 font-semibold">Code</th>
              <th className="px-4 py-3 font-semibold">Branch Name</th>
              <th className="px-4 py-3 font-semibold">City / Country</th>
              <th className="px-4 py-3 font-semibold">Manager / Phone</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              {canManage && <th className="px-4 py-3 font-semibold text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {branchesQuery.isLoading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  Loading branches...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  No branches match your search.
                </td>
              </tr>
            ) : (
              items.map((b) => (
                <tr key={b.id} className={b.deletedAt ? 'opacity-60 bg-rose-50/40 dark:bg-rose-950/10' : ''}>
                  <td className="px-4 py-3 font-mono font-semibold">{b.code}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {b.name}{' '}
                      {b.isMain && (
                        <span className="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800 font-semibold">
                          HQ
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{b.address}</div>
                  </td>
                  <td className="px-4 py-3">
                    {b.city}, {b.country}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-800 dark:text-slate-200">
                      {b.managerName || '—'}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{b.phone || '—'}</div>
                  </td>
                  <td className="px-4 py-3">
                    {b.deletedAt ? (
                      <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[11px] font-medium">
                        Deleted
                      </span>
                    ) : b.isActive ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[11px] font-medium">
                        Active
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[11px] font-medium">
                        Inactive
                      </span>
                    )}
                  </td>
                  {canManage && (
                    <td className="px-4 py-3 text-right space-x-2">
                      {b.deletedAt ? (
                        <button
                          type="button"
                          onClick={() => restoreMutation.mutate(b.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => startEdit(b)}
                            aria-label={`Edit ${b.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          {!b.isMain && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(b)}
                              aria-label={`Delete ${b.name}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Card List */}
      <div className="md:hidden space-y-3">
        {items.map((b) => (
          <div
            key={b.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono font-bold text-[#0F294A] dark:text-amber-400">{b.code}</span>
              <span className="text-[11px] font-medium">
                {b.deletedAt ? 'Deleted' : b.isActive ? 'Active' : 'Inactive'}
              </span>
            </div>
            <div className="font-semibold text-sm text-slate-900 dark:text-white">{b.name}</div>
            <div className="text-slate-500">
              {b.city}, {b.country} · {b.managerName ? `${b.managerName} · ` : ''}
              {b.phone || 'No phone'}
            </div>
            {canManage && (
              <div className="flex gap-2 pt-2">
                {b.deletedAt ? (
                  <button
                    type="button"
                    onClick={() => restoreMutation.mutate(b.id)}
                    className="px-3 py-1.5 rounded border border-emerald-300 text-emerald-700"
                  >
                    Restore
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => startEdit(b)}
                      className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700"
                    >
                      Edit
                    </button>
                    {!b.isMain && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(b)}
                        className="px-3 py-1.5 rounded border border-rose-300 text-rose-700"
                      >
                        Delete
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete Branch"
        message={`Move branch "${confirmDelete?.name}" (${confirmDelete?.code}) to the recycle bin? You can restore it later.`}
        confirmLabel="Delete Branch"
        busy={deleteMutation.isPending}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && deleteMutation.mutate(confirmDelete.id)}
      />
    </div>
  );
};
