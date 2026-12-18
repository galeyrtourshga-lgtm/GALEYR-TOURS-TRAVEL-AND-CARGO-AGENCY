import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText, Hash, Save, Settings } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  CompanySettingsRecord,
  DocumentSettingsRecord,
  NumberingEntity,
  NumberingSettingRecord,
} from '../types/phase1.ts';
import { formatAutoNumber } from '../utils/phase1Logic.ts';

interface SettingsPageProps {
  onToast: (msg: string, isError?: boolean) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ onToast }) => {
  const qc = useQueryClient();
  const [companyForm, setCompanyForm] = useState<CompanySettingsRecord | null>(null);
  const [docForm, setDocForm] = useState<DocumentSettingsRecord | null>(null);
  const [concurrencyResult, setConcurrencyResult] = useState<{
    entity: string;
    requested: number;
    uniqueCount: number;
    duplicatesDetected: number;
    sampleFirst: string;
    sampleLast: string;
  } | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings', 'all'],
    queryFn: () =>
      authFetch<{
        company: CompanySettingsRecord;
        documents: DocumentSettingsRecord;
        numbering: NumberingSettingRecord[];
      }>('/api/settings'),
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setCompanyForm(settingsQuery.data.company);
      setDocForm(settingsQuery.data.documents);
    }
  }, [settingsQuery.data]);

  const saveCompanyMutation = useMutation({
    mutationFn: () => {
      if (!companyForm) throw new Error('Settings not loaded');
      return authFetch('/api/settings/company', {
        method: 'PATCH',
        body: JSON.stringify(companyForm),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['auth-me'] });
      onToast('Company settings saved.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to save company', true),
  });

  const saveDocsMutation = useMutation({
    mutationFn: () => {
      if (!docForm) throw new Error('Document settings not loaded');
      return authFetch('/api/settings/documents', {
        method: 'PATCH',
        body: JSON.stringify(docForm),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      onToast('Document settings saved.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Failed to save document settings', true),
  });

  const updateNumberingMutation = useMutation({
    mutationFn: (seq: NumberingSettingRecord) =>
      authFetch(`/api/settings/numbering/${seq.entity}`, {
        method: 'PATCH',
        body: JSON.stringify({
          prefix: seq.prefix,
          padding: Number(seq.padding),
          nextNumber: Number(seq.nextNumber),
          resetYearly: seq.resetYearly,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      onToast('Numbering configuration updated.');
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Update failed', true),
  });

  const concurrencyCheckMutation = useMutation({
    mutationFn: (entity: NumberingEntity) =>
      authFetch<{
        report: {
          entity: string;
          requested: number;
          uniqueCount: number;
          duplicatesDetected: number;
          sampleFirst: string;
          sampleLast: string;
        };
      }>(`/api/settings/numbering/${entity}/concurrency-check`, {
        method: 'POST',
        body: JSON.stringify({ count: 50 }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      setConcurrencyResult(res.report);
      onToast(`50 parallel ${res.report.entity} numbers issued with ${res.report.duplicatesDetected} duplicates.`);
    },
    onError: (err) => onToast(err instanceof Error ? err.message : 'Concurrency test failed', true),
  });

  const [numberingDrafts, setNumberingDrafts] = useState<Record<string, NumberingSettingRecord>>({});
  const numberingList = settingsQuery.data?.numbering || [];
  const getRow = (row: NumberingSettingRecord) => numberingDrafts[row.entity] || row;

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Settings className="w-5 h-5 text-[#0F294A] dark:text-amber-400" />
          <span>Company, Documents &amp; Numbering Settings</span>
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          All receipts, invoices, waybills, and sequential record prefixes load dynamically from these settings.
        </p>
      </div>

      {/* Company Settings Singleton */}
      {companyForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveCompanyMutation.mutate();
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Company Identity &amp; Defaults
            </h2>
            <button
              type="submit"
              disabled={saveCompanyMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveCompanyMutation.isPending ? 'Saving...' : 'Save Company Settings'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label htmlFor="cmp-name" className="block font-medium mb-1">Company Name</label>
              <input
                id="cmp-name"
                value={companyForm.companyName}
                onChange={(e) => setCompanyForm({ ...companyForm, companyName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="cmp-tag" className="block font-medium mb-1">Tagline</label>
              <input
                id="cmp-tag"
                value={companyForm.tagline}
                onChange={(e) => setCompanyForm({ ...companyForm, tagline: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="cmp-curr" className="block font-medium mb-1">Default Currency</label>
              <select
                id="cmp-curr"
                value={companyForm.defaultCurrency}
                onChange={(e) => setCompanyForm({ ...companyForm, defaultCurrency: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              >
                <option value="USD">USD</option>
                <option value="SOS">SOS</option>
                <option value="KES">KES</option>
                <option value="AED">AED</option>
              </select>
            </div>
            <div>
              <label htmlFor="cmp-phone1" className="block font-medium mb-1">Primary Phone</label>
              <input
                id="cmp-phone1"
                value={companyForm.phonePrimary}
                onChange={(e) => setCompanyForm({ ...companyForm, phonePrimary: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="cmp-wa" className="block font-medium mb-1">WhatsApp</label>
              <input
                id="cmp-wa"
                value={companyForm.whatsapp}
                onChange={(e) => setCompanyForm({ ...companyForm, whatsapp: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="cmp-email" className="block font-medium mb-1">Company Email</label>
              <input
                id="cmp-email"
                type="email"
                value={companyForm.email}
                onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="cmp-addr" className="block font-medium mb-1">Head Office Address</label>
              <input
                id="cmp-addr"
                value={companyForm.address}
                onChange={(e) => setCompanyForm({ ...companyForm, address: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="cmp-tax" className="block font-medium mb-1">Default Tax Rate (%)</label>
              <input
                id="cmp-tax"
                value={companyForm.taxRate}
                onChange={(e) => setCompanyForm({ ...companyForm, taxRate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label htmlFor="cmp-lang" className="block font-medium mb-1">Default UI Language</label>
              <select
                id="cmp-lang"
                value={companyForm.defaultLanguage}
                onChange={(e) => setCompanyForm({ ...companyForm, defaultLanguage: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="en">English (Default)</option>
                <option value="so">Somali (Soomaali)</option>
              </select>
            </div>
          </div>
        </form>
      )}

      {/* Document Settings Singleton */}
      {docForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveDocsMutation.mutate();
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
              <span>Document &amp; Receipt Settings</span>
            </h2>
            <button
              type="submit"
              disabled={saveDocsMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveDocsMutation.isPending ? 'Saving...' : 'Save Document Settings'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label htmlFor="doc-rf-en" className="block font-medium mb-1">Receipt Footer (English)</label>
              <input
                id="doc-rf-en"
                value={docForm.receiptFooterEn}
                onChange={(e) => setDocForm({ ...docForm, receiptFooterEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="doc-rf-so" className="block font-medium mb-1">Receipt Footer (Somali)</label>
              <input
                id="doc-rf-so"
                value={docForm.receiptFooterSo}
                onChange={(e) => setDocForm({ ...docForm, receiptFooterSo: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="doc-if-en" className="block font-medium mb-1">Invoice Footer (English)</label>
              <input
                id="doc-if-en"
                value={docForm.invoiceFooterEn}
                onChange={(e) => setDocForm({ ...docForm, invoiceFooterEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="doc-paper" className="block font-medium mb-1">Receipt Paper Size</label>
              <select
                id="doc-paper"
                value={docForm.receiptPaperSize}
                onChange={(e) =>
                  setDocForm({ ...docForm, receiptPaperSize: e.target.value as 'A5' | 'A4' })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="A5">A5 (Standard Receipt)</option>
                <option value="A4">A4 (Full Page)</option>
              </select>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={docForm.showSomaliLabels}
              onChange={(e) => setDocForm({ ...docForm, showSomaliLabels: e.target.checked })}
            />
            <span>Include Somali labels on printed Receipts &amp; Invoices</span>
          </label>
        </form>
      )}

      {/* Server-Side Row-Locked Numbering Settings */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Hash className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
              <span>Server-Side Sequential Numbering</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Row-locked sequential counters inside database transactions prevent duplicates under parallel load.
            </p>
          </div>
          <button
            type="button"
            disabled={concurrencyCheckMutation.isPending}
            onClick={() => concurrencyCheckMutation.mutate('CARGO')}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#0F294A] text-[#0F294A] dark:border-amber-400 dark:text-amber-400 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {concurrencyCheckMutation.isPending ? 'Running 50 Parallel Tx...' : 'Run 50-Parallel CARGO Concurrency Test'}
          </button>
        </div>

        {concurrencyResult && (
          <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Issued <strong>{concurrencyResult.requested}</strong> concurrent {concurrencyResult.entity} numbers:{' '}
              <strong>{concurrencyResult.uniqueCount}</strong> unique,{' '}
              <strong>{concurrencyResult.duplicatesDetected}</strong> duplicates ({concurrencyResult.sampleFirst} →{' '}
              {concurrencyResult.sampleLast}).
            </span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Entity</th>
                <th className="px-3 py-2.5 font-semibold">Prefix</th>
                <th className="px-3 py-2.5 font-semibold">Padding</th>
                <th className="px-3 py-2.5 font-semibold">Next Sequence</th>
                <th className="px-3 py-2.5 font-semibold">Next Formatted</th>
                <th className="px-3 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {numberingList.map((row) => {
                const draft = getRow(row);
                return (
                  <tr key={row.entity}>
                    <td className="px-3 py-2.5 font-semibold">{row.entity}</td>
                    <td className="px-3 py-2.5">
                      <input
                        aria-label={`${row.entity} prefix`}
                        value={draft.prefix}
                        onChange={(e) =>
                          setNumberingDrafts({
                            ...numberingDrafts,
                            [row.entity]: { ...draft, prefix: e.target.value },
                          })
                        }
                        className="w-24 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        aria-label={`${row.entity} padding`}
                        type="number"
                        min={3}
                        max={10}
                        value={draft.padding}
                        onChange={(e) =>
                          setNumberingDrafts({
                            ...numberingDrafts,
                            [row.entity]: { ...draft, padding: Number(e.target.value) },
                          })
                        }
                        className="w-16 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        aria-label={`${row.entity} next number`}
                        type="number"
                        min={1}
                        value={draft.nextNumber}
                        onChange={(e) =>
                          setNumberingDrafts({
                            ...numberingDrafts,
                            [row.entity]: { ...draft, nextNumber: Number(e.target.value) },
                          })
                        }
                        className="w-24 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-[#0F294A] dark:text-amber-400">
                      {formatAutoNumber(draft.prefix, draft.nextNumber, draft.padding)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => updateNumberingMutation.mutate(draft)}
                        className="px-3 py-1 rounded bg-[#0F294A] text-white hover:bg-[#173b69]"
                      >
                        Save
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
