import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History, Search } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuditLogRecord } from '../types/phase1.ts';

export const AuditLogsPage: React.FC = () => {
  const [moduleFilter, setModuleFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const auditQuery = useQuery({
    queryKey: ['audit-logs', moduleFilter, actionFilter, search, page],
    queryFn: () =>
      authFetch<{ items: AuditLogRecord[]; total: number; page: number; pageSize: number }>(
        `/api/audit-logs?module=${encodeURIComponent(moduleFilter)}&action=${encodeURIComponent(
          actionFilter
        )}&search=${encodeURIComponent(search)}&page=${page}&pageSize=${pageSize}`
      ),
  });

  const items = auditQuery.data?.items || [];
  const total = auditQuery.data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <History className="w-5 h-5 text-[#0F294A] dark:text-amber-400" />
          <span>Immutable Security Audit Log</span>
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Filter administrative actions, authentication events, role updates, and numbering checks.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="search"
            aria-label="Search audit logs"
            placeholder="Search module, action, entity..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <select
          aria-label="Filter by module"
          value={moduleFilter}
          onChange={(e) => {
            setModuleFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="">All Modules</option>
          <option value="auth">auth</option>
          <option value="users">users</option>
          <option value="roles">roles</option>
          <option value="branches">branches</option>
          <option value="settings">settings</option>
        </select>
        <input
          aria-label="Filter by action"
          placeholder="Action code..."
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
      </div>

      <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#0F294A] text-white">
            <tr>
              <th className="px-4 py-3 font-semibold">Timestamp</th>
              <th className="px-4 py-3 font-semibold">Actor</th>
              <th className="px-4 py-3 font-semibold">Module / Action</th>
              <th className="px-4 py-3 font-semibold">Entity</th>
              <th className="px-4 py-3 font-semibold">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {auditQuery.isLoading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  Loading audit logs...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  No audit events match your filter.
                </td>
              </tr>
            ) : (
              items.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-3 font-mono whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold">{log.userFullName || 'System'}</div>
                    <div className="text-[11px] text-slate-500">{log.userEmail || log.ipAddress}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px] mr-1.5">
                      {log.module}
                    </span>
                    <span className="font-semibold">{log.action}</span>
                  </td>
                  <td className="px-4 py-3 font-mono">
                    {log.entityType}
                    {log.entityId ? ` #${log.entityId}` : ''}
                  </td>
                  <td className="px-4 py-3 max-w-xs truncate font-mono text-[11px] text-slate-500">
                    {log.newValues ? JSON.stringify(log.newValues) : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="md:hidden space-y-3">
        {items.map((log) => (
          <div
            key={log.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5 text-xs"
          >
            <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
              <span>{log.module}</span>
              <span>{new Date(log.createdAt).toLocaleString()}</span>
            </div>
            <div className="font-bold text-slate-900 dark:text-white">{log.action}</div>
            <div className="text-slate-500">{log.userFullName || log.userEmail || 'System'}</div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>
          Page {page} of {totalPages} ({total} events)
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
};
