import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  Info,
  MessageSquare,
  Paperclip,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Webhook,
  X,
} from 'lucide-react';
import { authBlobFetch, authFetch, authUploadFetch } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import { hasPermission } from '../utils/phase1Logic.ts';

interface WhatsAppDashboardViewProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

interface ServiceWindowInfo {
  active: boolean;
  expiresAt: string | null;
  remainingMinutes: number;
}

interface ConversationItem {
  id: number;
  waId: string;
  phoneNumber: string;
  customerName: string;
  customerId: number | null;
  branchId: number | null;
  status: 'OPEN' | 'PENDING' | 'RESOLVED';
  unreadCount: number;
  lastMessagePreview: string;
  lastMessageDirection: string;
  lastInboundAt: string | null;
  lastMessageAt: string;
  notes: string;
  tags: string[];
  serviceWindow: ServiceWindowInfo;
}

interface MessageItem {
  id: number;
  conversationId: number;
  waMessageId: string | null;
  direction: 'INBOUND' | 'OUTBOUND';
  messageType: string;
  body: string;
  mediaId: string;
  mediaUrl: string;
  mediaMimeType: string;
  mediaFilename: string;
  caption: string;
  templateName: string;
  templateLanguage: string;
  isAutoReply: boolean;
  status: string;
  errorCode: string;
  errorMessage: string;
  sentByName: string;
  waTimestamp: string;
}

interface LinkedCustomerInfo {
  id: number;
  customerCode: string;
  name: string;
  phone: string;
  city: string;
}

interface TemplateItem {
  id: number;
  metaTemplateId: string;
  name: string;
  language: string;
  category: 'UTILITY' | 'AUTHENTICATION' | 'MARKETING';
  status: string;
  headerText: string;
  bodyText: string;
  footerText: string;
  lastSyncedAt: string | null;
}

interface WhatsAppSettingsRecord {
  id: number;
  businessName: string;
  businessPhoneNumber: string;
  defaultPhoneNumberId: string;
  graphApiVersion: string;
  autoReplyEnabled: boolean;
  autoReplyCooldownMinutes: number;
  autoSendReadReceipts: boolean;
  greetingMessage: string;
  cargoServicesReply: string;
  travelTicketsReply: string;
  flightInfoReply: string;
  cargoTrackingReply: string;
  customerSupportReply: string;
  version: number;
}

interface ConnectionStatus {
  hasAccessToken: boolean;
  hasVerifyToken: boolean;
  hasAppSecret: boolean;
  hasBusinessAccountId: boolean;
  phoneNumberId: string;
  businessPhoneNumber: string;
  graphApiVersion: string;
  webhookPath: string;
  readyToSend: boolean;
  readyForWebhook: boolean;
}

interface WebhookEventLog {
  id: number;
  dedupeKey: string;
  eventType: string;
  waObjectId: string;
  phoneNumberId: string;
  signatureValid: boolean;
  processed: boolean;
  processingError: string;
  receivedAt: string;
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderStatusTicks(status: string) {
  const up = status.toUpperCase();
  if (up === 'READ') {
    return <CheckCheck className="w-3.5 h-3.5 text-sky-500 inline shrink-0" aria-label="Read" />;
  }
  if (up === 'DELIVERED') {
    return (
      <CheckCheck className="w-3.5 h-3.5 text-slate-400 inline shrink-0" aria-label="Delivered" />
    );
  }
  if (up === 'FAILED') {
    return (
      <AlertTriangle className="w-3.5 h-3.5 text-rose-500 inline shrink-0" aria-label="Failed" />
    );
  }
  return <Check className="w-3.5 h-3.5 text-slate-400 inline shrink-0" aria-label="Sent" />;
}

const MediaAttachmentPreview: React.FC<{
  mediaId: string;
  mediaUrl: string;
  mimeType: string;
  filename: string;
  messageType: string;
}> = ({ mediaId, mediaUrl, mimeType, filename, messageType }) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isImage = messageType === 'image' || mimeType.startsWith('image/');

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (isImage && mediaId) {
      setLoading(true);
      authBlobFetch(`/api/whatsapp/media/${encodeURIComponent(mediaId)}`)
        .then((blob) => {
          if (!active) return;
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
        })
        .catch(() => {
          // leave button fallback
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [isImage, mediaId]);

  const handleDownload = async () => {
    try {
      if (mediaId) {
        const blob = await authBlobFetch(`/api/whatsapp/media/${encodeURIComponent(mediaId)}`);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename || `whatsapp-${mediaId}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } else if (mediaUrl) {
        window.open(mediaUrl, '_blank', 'noopener,noreferrer');
      }
    } catch {
      // handled cleanly
    }
  };

  if (isImage && (blobUrl || mediaUrl)) {
    return (
      <div className="mb-1.5">
        <img
          src={blobUrl || mediaUrl}
          alt={filename || 'WhatsApp image attachment'}
          className="max-w-[260px] max-h-[220px] rounded-lg border border-black/10 object-cover"
        />
      </div>
    );
  }

  return (
    <div className="mb-1.5 flex items-center gap-2 px-2.5 py-2 rounded-lg bg-black/5 dark:bg-white/10 text-xs">
      {isImage ? <ImageIcon className="w-4 h-4 shrink-0" /> : <FileText className="w-4 h-4 shrink-0" />}
      <span className="truncate max-w-[180px] font-medium">
        {loading ? 'Loading media...' : filename || `${messageType.toUpperCase()} attachment`}
      </span>
      {(mediaId || mediaUrl) && (
        <button
          type="button"
          onClick={handleDownload}
          className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0F294A] text-white text-[10px] font-semibold hover:bg-[#173b69]"
        >
          <Download className="w-3 h-3" />
          <span>Save</span>
        </button>
      )}
    </div>
  );
};

export const WhatsAppDashboardView: React.FC<WhatsAppDashboardViewProps> = ({ user, onToast }) => {
  const qc = useQueryClient();
  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };

  const canView = hasPermission(rbacSubject, 'whatsapp.view');
  const canSend = hasPermission(rbacSubject, 'whatsapp.send');
  const canManage = hasPermission(rbacSubject, 'whatsapp.manage');

  const [subTab, setSubTab] = useState<'inbox' | 'autoreply' | 'templates' | 'webhooks'>('inbox');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'PENDING' | 'RESOLVED'>('ALL');
  const [selectedConvId, setSelectedConvId] = useState<number | null>(null);
  const [showDetailsPanel, setShowDetailsPanel] = useState(true);

  const [messageText, setMessageText] = useState('');
  const [pendingMedia, setPendingMedia] = useState<{
    messageType: 'image' | 'document';
    mediaId: string;
    filename: string;
    mimeType: string;
  } | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');

  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | ''>('');
  const [templateParamsText, setTemplateParamsText] = useState('');

  const [notesDraft, setNotesDraft] = useState('');
  const [settingsForm, setSettingsForm] = useState<WhatsAppSettingsRecord | null>(null);
  const [newTemplateForm, setNewTemplateForm] = useState({
    name: '',
    language: 'en_US',
    category: 'UTILITY' as 'UTILITY' | 'AUTHENTICATION' | 'MARKETING',
    headerText: '',
    bodyText: '',
    footerText: '',
    submitToMeta: false,
  });

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['whatsapp-settings'],
    queryFn: () =>
      authFetch<{ settings: WhatsAppSettingsRecord; connection: ConnectionStatus }>(
        '/api/whatsapp/settings'
      ),
    enabled: canView,
  });

  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setSettingsForm(settingsQuery.data.settings);
    }
  }, [settingsQuery.data?.settings]);

  const summaryQuery = useQuery({
    queryKey: ['whatsapp-summary'],
    queryFn: () =>
      authFetch<{ totalConversations: number; openConversations: number; unreadMessages: number }>(
        '/api/whatsapp/summary'
      ),
    enabled: canView,
    refetchInterval: 6000,
  });

  const conversationsQuery = useQuery({
    queryKey: ['whatsapp-conversations', search, statusFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      return authFetch<{ items: ConversationItem[] }>(
        `/api/whatsapp/conversations?${qs.toString()}`
      );
    },
    enabled: canView,
    refetchInterval: subTab === 'inbox' ? 4000 : 15000,
  });

  useEffect(() => {
    const items = conversationsQuery.data?.items || [];
    if (!selectedConvId && items.length > 0) {
      setSelectedConvId(items[0].id);
    }
  }, [conversationsQuery.data?.items, selectedConvId]);

  const detailQuery = useQuery({
    queryKey: ['whatsapp-conversation-detail', selectedConvId],
    queryFn: () =>
      authFetch<{
        conversation: ConversationItem;
        linkedCustomer: LinkedCustomerInfo | null;
        messages: MessageItem[];
      }>(`/api/whatsapp/conversations/${selectedConvId}`),
    enabled: canView && Boolean(selectedConvId),
    refetchInterval: subTab === 'inbox' ? 4000 : false,
  });

  useEffect(() => {
    if (detailQuery.data?.conversation) {
      setNotesDraft(detailQuery.data.conversation.notes || '');
    }
  }, [detailQuery.data?.conversation?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detailQuery.data?.messages.length]);

  const templatesQuery = useQuery({
    queryKey: ['whatsapp-templates'],
    queryFn: () => authFetch<{ items: TemplateItem[] }>('/api/whatsapp/templates'),
    enabled: canView,
  });

  const webhookLogsQuery = useQuery({
    queryKey: ['whatsapp-webhook-events'],
    queryFn: () => authFetch<{ items: WebhookEventLog[] }>('/api/whatsapp/webhook-events?limit=30'),
    enabled: canManage && subTab === 'webhooks',
  });

  const createConversationMut = useMutation({
    mutationFn: (payload: { phoneNumber: string; customerName?: string }) =>
      authFetch<{ conversation: ConversationItem }>('/api/whatsapp/conversations', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      qc.invalidateQueries({ queryKey: ['whatsapp-summary'] });
      setSelectedConvId(res.conversation.id);
      setShowNewChatModal(false);
      setNewPhone('');
      setNewName('');
      onToast('WhatsApp conversation ready.');
    },
    onError: (err: Error) => onToast(err.message, true),
  });

  const updateMetaMut = useMutation({
    mutationFn: (payload: { status?: 'OPEN' | 'PENDING' | 'RESOLVED'; notes?: string }) =>
      authFetch(`/api/whatsapp/conversations/${selectedConvId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      qc.invalidateQueries({ queryKey: ['whatsapp-conversation-detail', selectedConvId] });
      onToast('Conversation updated.');
    },
    onError: (err: Error) => onToast(err.message, true),
  });

  const sendMessageMut = useMutation({
    mutationFn: (payload: {
      messageType: 'text' | 'image' | 'document';
      text?: string;
      mediaId?: string;
      mediaMimeType?: string;
      mediaFilename?: string;
      caption?: string;
    }) =>
      authFetch(`/api/whatsapp/conversations/${selectedConvId}/messages`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setMessageText('');
      setPendingMedia(null);
      qc.invalidateQueries({ queryKey: ['whatsapp-conversation-detail', selectedConvId] });
      qc.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      qc.invalidateQueries({ queryKey: ['whatsapp-summary'] });
    },
    onError: (err: Error) => onToast(err.message, true),
  });

  const sendTemplateMut = useMutation({
    mutationFn: (payload: { templateId: number; bodyParameters?: string[] }) =>
      authFetch(`/api/whatsapp/conversations/${selectedConvId}/template`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setShowTemplateModal(false);
      setTemplateParamsText('');
      qc.invalidateQueries({ queryKey: ['whatsapp-conversation-detail', selectedConvId] });
      qc.invalidateQueries({ queryKey: ['whatsapp-conversations'] });
      onToast('Approved WhatsApp template sent.');
    },
    onError: (err: Error) => onToast(err.message, true),
  });

  const saveSettingsMut = useMutation({
    mutationFn: (payload: WhatsAppSettingsRecord) =>
      authFetch<{ settings: WhatsAppSettingsRecord }>('/api/whatsapp/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setSettingsForm(res.settings);
      qc.invalidateQueries({ queryKey: ['whatsapp-settings'] });
      onToast('WhatsApp auto-reply and Cloud API settings saved.');
    },
    onError: (err: Error) => onToast(err.message, true),
  });

  const syncTemplatesMut = useMutation({
    mutationFn: () =>
      authFetch<{ syncedCount: number }>('/api/whatsapp/templates/sync', { method: 'POST' }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['whatsapp-templates'] });
      onToast(`Synced ${res.syncedCount} template(s) from Meta.`);
    },
    onError: (err: Error) => onToast(err.message, true),
  });

  const createTemplateMut = useMutation({
    mutationFn: (payload: typeof newTemplateForm) =>
      authFetch('/api/whatsapp/templates', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['whatsapp-templates'] });
      setNewTemplateForm({
        name: '',
        language: 'en_US',
        category: 'UTILITY',
        headerText: '',
        bodyText: '',
        footerText: '',
        submitToMeta: false,
      });
      onToast('Template saved. Only Meta-approved templates can be dispatched to customers.');
    },
    onError: (err: Error) => onToast(err.message, true),
  });

  const approvedTemplates = useMemo(
    () => (templatesQuery.data?.items || []).filter((t) => t.status === 'APPROVED'),
    [templatesQuery.data?.items]
  );

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingMedia(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const uploaded = await authUploadFetch<{
        mediaId: string;
        mimeType: string;
        filename: string;
      }>('/api/whatsapp/media/upload', form);
      setPendingMedia({
        messageType: uploaded.mimeType.startsWith('image/') ? 'image' : 'document',
        mediaId: uploaded.mediaId,
        filename: uploaded.filename,
        mimeType: uploaded.mimeType,
      });
      onToast(`Media uploaded to Meta (${uploaded.filename}). Press Send to deliver.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Media upload failed', true);
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleSendSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConvId || !canSend) return;
    if (pendingMedia) {
      sendMessageMut.mutate({
        messageType: pendingMedia.messageType,
        mediaId: pendingMedia.mediaId,
        mediaMimeType: pendingMedia.mimeType,
        mediaFilename: pendingMedia.filename,
        caption: messageText.trim() || undefined,
      });
      return;
    }
    if (!messageText.trim()) return;
    sendMessageMut.mutate({
      messageType: 'text',
      text: messageText.trim(),
    });
  };

  if (!canView) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-600 dark:text-slate-300">
        Your role does not include permission to access the WhatsApp Customer Service Dashboard (`whatsapp.view`).
      </div>
    );
  }

  const connection = settingsQuery.data?.connection;
  const activeConv = detailQuery.data?.conversation;
  const activeMessages = detailQuery.data?.messages || [];
  const linkedCustomer = detailQuery.data?.linkedCustomer;
  const callbackUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/webhook/whatsapp`
      : '/webhook/whatsapp';

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0B6E5B] text-white flex items-center justify-center shrink-0">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-extrabold text-[#0F294A] dark:text-white flex items-center gap-2">
              <span>GALEYR WhatsApp Customer Service</span>
              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-mono font-bold">
                {connection?.businessPhoneNumber || '+252674222042'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Phone ID: <span className="font-mono">{connection?.phoneNumberId || '1503235312875389'}</span> ·
              Graph API <span className="font-mono">{connection?.graphApiVersion || 'v22.0'}</span> ·{' '}
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {summaryQuery.data?.openConversations ?? 0} Open
              </span>{' '}
              ·{' '}
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                {summaryQuery.data?.unreadMessages ?? 0} Unread
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'inbox', label: 'Inbox', icon: MessageSquare, allowed: true },
            { id: 'autoreply', label: 'Auto-Replies & Setup', icon: Bot, allowed: true },
            { id: 'templates', label: 'Templates', icon: FileText, allowed: true },
            { id: 'webhooks', label: 'Webhook Logs', icon: Webhook, allowed: canManage },
          ]
            .filter((t) => t.allowed)
            .map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id as typeof subTab)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    active
                      ? 'bg-[#0F294A] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          {canSend && (
            <button
              type="button"
              onClick={() => setShowNewChatModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Chat</span>
            </button>
          )}
        </div>
      </div>

      {/* Honest Server Env Readiness Notice */}
      {connection && (!connection.readyToSend || !connection.readyForWebhook) && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <div>
              <strong>Meta WhatsApp Cloud API credentials required on server:</strong>{' '}
              {!connection.hasAccessToken && <span className="font-mono">WHATSAPP_ACCESS_TOKEN </span>}
              {!connection.hasVerifyToken && <span className="font-mono">WHATSAPP_VERIFY_TOKEN </span>}
              {!connection.hasAppSecret && <span className="font-mono">META_APP_SECRET </span>}
              {!connection.hasBusinessAccountId && (
                <span className="font-mono">WHATSAPP_BUSINESS_ACCOUNT_ID </span>
              )}
              — add these secrets in your server environment variables to activate live Meta sending and webhook verification.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('autoreply')}
            className="px-2.5 py-1 rounded bg-amber-200/80 dark:bg-amber-900/50 font-bold text-[11px] hover:bg-amber-300"
          >
            View Setup Guide
          </button>
        </div>
      )}

      {/* SUB-TAB 1: WHATSAPP CUSTOMER SERVICE INBOX */}
      {subTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[620px]">
          {/* Left Pane: Conversation List */}
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden max-h-[720px]">
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 bg-slate-50 dark:bg-slate-950/40">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search phone, customer, or message..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div className="flex items-center gap-1">
                {(['ALL', 'OPEN', 'PENDING', 'RESOLVED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`flex-1 py-1 rounded text-[10px] font-bold transition-colors ${
                      statusFilter === st
                        ? 'bg-[#0F294A] text-white'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {conversationsQuery.isLoading ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Loading WhatsApp conversations...
                </div>
              ) : (conversationsQuery.data?.items || []).length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                  <div>No WhatsApp conversations yet.</div>
                  <div className="text-[11px] text-slate-400">
                    Incoming customer WhatsApp messages sent to{' '}
                    <span className="font-mono">+252674222042</span> will appear here automatically
                    once your Meta webhook is configured.
                  </div>
                </div>
              ) : (
                (conversationsQuery.data?.items || []).map((c) => {
                  const isSelected = c.id === selectedConvId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedConvId(c.id)}
                      className={`w-full text-left px-3.5 py-3 transition-colors flex items-start gap-2.5 ${
                        isSelected
                          ? 'bg-[#0B6E5B]/10 dark:bg-[#0B6E5B]/20 border-l-4 border-[#0B6E5B]'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="w-9 h-9 rounded-full bg-[#0F294A] text-white font-bold text-xs flex items-center justify-center shrink-0">
                        {(c.customerName || c.phoneNumber).slice(0, 2).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {c.customerName || c.phoneNumber}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {formatShortTime(c.lastMessageAt)}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {c.phoneNumber}
                        </div>
                        <div className="flex items-center justify-between gap-1 mt-1">
                          <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                            {c.lastMessagePreview || 'No messages'}
                          </span>
                          {c.unreadCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-[#0B6E5B] text-white text-[10px] font-bold shrink-0">
                              {c.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Active Thread & Details */}
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden max-h-[720px]">
            {!activeConv ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 space-y-2">
                <MessageSquare className="w-10 h-10 text-slate-300" />
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Select a WhatsApp conversation
                </div>
                <p className="text-xs max-w-md text-slate-500">
                  View customer messages, live delivery &amp; read receipts, attach cargo documents
                  or photos, and send Meta-approved templates.
                </p>
              </div>
            ) : (
              <>
                {/* Conversation Top Header */}
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-[#0F294A] text-white flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-[#0B6E5B] text-white font-bold text-xs flex items-center justify-center shrink-0">
                      {(activeConv.customerName || activeConv.phoneNumber).slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-bold truncate">
                        {activeConv.customerName || activeConv.phoneNumber}
                      </div>
                      <div className="text-[11px] text-slate-300 font-mono flex items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3" />
                          {activeConv.phoneNumber}
                        </span>
                        {linkedCustomer && (
                          <span className="inline-flex items-center gap-1 text-amber-300">
                            <UserCheck className="w-3 h-3" />
                            {linkedCustomer.customerCode}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold ${
                        activeConv.serviceWindow.active
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                          : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                      {activeConv.serviceWindow.active
                        ? `24h Window (${Math.floor(activeConv.serviceWindow.remainingMinutes / 60)}h ${activeConv.serviceWindow.remainingMinutes % 60}m)`
                        : '24h Closed — Template Only'}
                    </span>

                    {canSend && (
                      <select
                        aria-label="Conversation status"
                        value={activeConv.status}
                        onChange={(e) =>
                          updateMetaMut.mutate({
                            status: e.target.value as 'OPEN' | 'PENDING' | 'RESOLVED',
                          })
                        }
                        className="px-2 py-1 rounded bg-white/10 border border-white/20 text-white text-[11px] font-semibold"
                      >
                        <option value="OPEN" className="text-slate-900">
                          OPEN
                        </option>
                        <option value="PENDING" className="text-slate-900">
                          PENDING
                        </option>
                        <option value="RESOLVED" className="text-slate-900">
                          RESOLVED
                        </option>
                      </select>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowDetailsPanel(!showDetailsPanel)}
                      className="p-1.5 rounded bg-white/10 hover:bg-white/20 text-white"
                      title="Toggle conversation details"
                    >
                      <Info className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Body: Messages + Optional Details Sidebar */}
                <div className="flex-1 flex min-h-0 overflow-hidden">
                  <div className="flex-1 flex flex-col min-w-0">
                    {/* Message Stream */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#EFEAE2] dark:bg-slate-950">
                      {activeMessages.length === 0 ? (
                        <div className="text-center text-xs text-slate-500 py-8">
                          No messages in this conversation yet.
                        </div>
                      ) : (
                        activeMessages.map((m) => {
                          const isOutbound = m.direction === 'OUTBOUND';
                          return (
                            <div
                              key={m.id}
                              className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}
                            >
                              <div
                                className={`max-w-[80%] sm:max-w-[70%] rounded-xl px-3.5 py-2 shadow-xs text-xs space-y-1 ${
                                  isOutbound
                                    ? 'bg-[#D9FDD3] dark:bg-[#0B6E5B]/40 text-slate-900 dark:text-white rounded-tr-none'
                                    : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-tl-none'
                                }`}
                              >
                                {(m.isAutoReply || m.templateName || m.sentByName) && isOutbound && (
                                  <div className="text-[10px] font-bold text-[#0B6E5B] dark:text-emerald-300 flex items-center gap-1">
                                    {m.isAutoReply && <Bot className="w-3 h-3" />}
                                    <span>
                                      {m.isAutoReply
                                        ? 'Auto-Reply'
                                        : m.templateName
                                          ? `Template: ${m.templateName}`
                                          : m.sentByName}
                                    </span>
                                  </div>
                                )}

                                {(m.mediaId || m.mediaUrl) && (
                                  <MediaAttachmentPreview
                                    mediaId={m.mediaId}
                                    mediaUrl={m.mediaUrl}
                                    mimeType={m.mediaMimeType}
                                    filename={m.mediaFilename}
                                    messageType={m.messageType}
                                  />
                                )}

                                {m.body && (
                                  <div className="whitespace-pre-wrap break-words leading-relaxed">
                                    {m.body}
                                  </div>
                                )}

                                {m.status === 'FAILED' && m.errorMessage && (
                                  <div className="text-[10px] text-rose-700 dark:text-rose-300 font-semibold bg-rose-50 dark:bg-rose-950/50 px-2 py-1 rounded">
                                    Delivery failed: {m.errorMessage}
                                  </div>
                                )}

                                <div className="flex items-center justify-end gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                                  <span>{formatShortTime(m.waTimestamp)}</span>
                                  {isOutbound && renderStatusTicks(m.status)}
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                      <div ref={messagesEndRef} />
                    </div>

                    {/* Composer */}
                    {canSend && (
                      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                        {pendingMedia && (
                          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs">
                            <span className="font-semibold text-emerald-800 dark:text-emerald-200 truncate">
                              Attached {pendingMedia.messageType}: {pendingMedia.filename}
                            </span>
                            <button
                              type="button"
                              onClick={() => setPendingMedia(null)}
                              className="text-slate-500 hover:text-rose-600"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {!activeConv.serviceWindow.active ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                            <span>
                              Meta 24-hour free-form reply window has expired (or customer has not
                              messaged yet). Send an approved template instead.
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowTemplateModal(true)}
                              className="px-3 py-1.5 rounded-lg bg-[#0F294A] text-white font-bold text-xs hover:bg-[#173b69]"
                            >
                              Send Approved Template
                            </button>
                          </div>
                        ) : (
                          <form onSubmit={handleSendSubmit} className="flex items-end gap-2">
                            <div className="relative">
                              <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/jpeg,image/png,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,audio/*,video/mp4"
                                onChange={handleFileSelected}
                                className="hidden"
                              />
                              <button
                                type="button"
                                disabled={uploadingMedia}
                                onClick={() => fileInputRef.current?.click()}
                                title="Attach image or PDF/document"
                                className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50"
                              >
                                <Paperclip className="w-4 h-4" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => setShowTemplateModal(true)}
                              title="Send Meta-approved Template"
                              className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                            >
                              <Sparkles className="w-4 h-4" />
                            </button>

                            <input
                              value={messageText}
                              onChange={(e) => setMessageText(e.target.value)}
                              placeholder={
                                pendingMedia
                                  ? 'Optional caption for attachment...'
                                  : 'Type a WhatsApp reply...'
                              }
                              className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            />

                            <button
                              type="submit"
                              disabled={
                                sendMessageMut.isPending ||
                                uploadingMedia ||
                                (!messageText.trim() && !pendingMedia)
                              }
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold disabled:opacity-50"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>{sendMessageMut.isPending ? 'Sending...' : 'Send'}</span>
                            </button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Conversation Details Drawer */}
                  {showDetailsPanel && (
                    <aside className="hidden md:flex w-64 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 flex-col gap-3 overflow-y-auto text-xs">
                      <div className="font-bold text-[#0F294A] dark:text-amber-300 uppercase text-[10px] tracking-wider">
                        Conversation Details
                      </div>
                      <div className="space-y-1.5 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                        <div>
                          <span className="text-slate-400 text-[10px] block">WhatsApp ID</span>
                          <span className="font-mono font-semibold">{activeConv.waId}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 text-[10px] block">Last Inbound</span>
                          <span>{formatShortTime(activeConv.lastInboundAt) || 'None yet'}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 text-[10px] block">Linked ERP Customer</span>
                          <span>
                            {linkedCustomer
                              ? `${linkedCustomer.name} (${linkedCustomer.customerCode})`
                              : 'Unlinked contact'}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-slate-500 uppercase block">
                          Staff Notes
                        </label>
                        <textarea
                          rows={4}
                          value={notesDraft}
                          onChange={(e) => setNotesDraft(e.target.value)}
                          placeholder="Internal notes about cargo or ticket request..."
                          className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                        />
                        {canSend && (
                          <button
                            type="button"
                            onClick={() => updateMetaMut.mutate({ notes: notesDraft })}
                            disabled={updateMetaMut.isPending}
                            className="w-full py-1.5 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-[11px] font-bold"
                          >
                            Save Notes
                          </button>
                        )}
                      </div>
                    </aside>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: AUTO-REPLIES & META CLOUD API SETUP */}
      {subTab === 'autoreply' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-[#0B6E5B]" />
                <h2 className="text-sm font-extrabold text-[#0F294A] dark:text-white">
                  Automatic Replies &amp; Customer Service Responses
                </h2>
              </div>
              {settingsForm && (
                <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={settingsForm.autoReplyEnabled}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, autoReplyEnabled: e.target.checked })
                    }
                    className="rounded border-slate-300 text-[#0B6E5B]"
                  />
                  <span>{settingsForm.autoReplyEnabled ? 'Auto-Reply Enabled' : 'Disabled'}</span>
                </label>
              )}
            </div>

            {settingsForm && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveSettingsMut.mutate(settingsForm);
                }}
                className="space-y-3 text-xs"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                      Business Phone Number
                    </label>
                    <input
                      disabled={!canManage}
                      value={settingsForm.businessPhoneNumber}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, businessPhoneNumber: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                      Default Phone Number ID
                    </label>
                    <input
                      disabled={!canManage}
                      value={settingsForm.defaultPhoneNumberId}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, defaultPhoneNumberId: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
                      Cooldown (Minutes)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      disabled={!canManage}
                      value={settingsForm.autoReplyCooldownMinutes}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          autoReplyCooldownMinutes: Number(e.target.value) || 60,
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={settingsForm.autoSendReadReceipts}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, autoSendReadReceipts: e.target.checked })
                    }
                  />
                  <span>Automatically send WhatsApp read receipts when inbound messages arrive</span>
                </label>

                {[
                  { key: 'greetingMessage', label: 'Welcome Greeting (First Message / Asc)' },
                  { key: 'cargoServicesReply', label: 'Cargo Services Response' },
                  { key: 'travelTicketsReply', label: 'Travel & Ticket Bookings Response' },
                  { key: 'flightInfoReply', label: 'Flight Information Response' },
                  {
                    key: 'cargoTrackingReply',
                    label: 'Cargo Tracking Response (appends live CRG/GTC status if detected)',
                  },
                  { key: 'customerSupportReply', label: 'General Customer Support Response' },
                ].map((field) => (
                  <div key={field.key}>
                    <label className="text-[11px] font-bold text-slate-700 dark:text-slate-200 block mb-1">
                      {field.label}
                    </label>
                    <textarea
                      rows={2}
                      disabled={!canManage}
                      value={String(settingsForm[field.key as keyof WhatsAppSettingsRecord] || '')}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, [field.key]: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                ))}

                {canManage && (
                  <button
                    type="submit"
                    disabled={saveSettingsMut.isPending}
                    className="px-4 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold"
                  >
                    {saveSettingsMut.isPending ? 'Saving...' : 'Save Auto-Reply Configuration'}
                  </button>
                )}
              </form>
            )}
          </div>

          {/* Right Column: Meta Webhook & Env Status */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
                <ShieldCheck className="w-4 h-4 text-[#0B6E5B]" />
                <h3 className="text-sm font-extrabold text-[#0F294A] dark:text-white">
                  Meta Webhook &amp; Cloud API Status
                </h3>
              </div>

              <div className="space-y-2">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Webhook Callback URL (Meta Developer Dashboard)
                  </div>
                  <div className="font-mono text-[11px] font-semibold break-all text-[#0F294A] dark:text-amber-300 mt-0.5">
                    {callbackUrl}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Subscribed Webhook Field: <span className="font-mono font-bold">messages</span>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {[
                    { key: 'WHATSAPP_ACCESS_TOKEN', ok: connection?.hasAccessToken },
                    { key: 'WHATSAPP_PHONE_NUMBER_ID', ok: Boolean(connection?.phoneNumberId) },
                    { key: 'WHATSAPP_BUSINESS_ACCOUNT_ID', ok: connection?.hasBusinessAccountId },
                    { key: 'WHATSAPP_VERIFY_TOKEN', ok: connection?.hasVerifyToken },
                    { key: 'META_APP_SECRET', ok: connection?.hasAppSecret },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="font-mono text-[11px]">{item.key}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          item.ok
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {item.ok ? 'Configured' : 'Missing in Env'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: MESSAGE TEMPLATES */}
      {subTab === 'templates' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-extrabold text-[#0F294A] dark:text-white">
                  WhatsApp Message Templates
                </h2>
                <p className="text-[11px] text-slate-500">
                  Required outside the 24h customer window. Only templates with Meta status{' '}
                  <strong>APPROVED</strong> can be dispatched.
                </p>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => syncTemplatesMut.mutate()}
                  disabled={syncTemplatesMut.isPending}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{syncTemplatesMut.isPending ? 'Syncing...' : 'Sync from Meta'}</span>
                </button>
              )}
            </div>

            {(templatesQuery.data?.items || []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No templates synced yet. Click <strong>Sync from Meta</strong> after configuring{' '}
                <span className="font-mono">WHATSAPP_ACCESS_TOKEN</span> and{' '}
                <span className="font-mono">WHATSAPP_BUSINESS_ACCOUNT_ID</span>.
              </div>
            ) : (
              <div className="space-y-2.5">
                {(templatesQuery.data?.items || []).map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono font-bold text-[#0F294A] dark:text-white">
                        {t.name}{' '}
                        <span className="text-[10px] font-normal text-slate-500">
                          ({t.language} · {t.category})
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          t.status === 'APPROVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : t.status === 'REJECTED'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                      {t.bodyText}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canManage && (
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
              <h3 className="text-sm font-extrabold text-[#0F294A] dark:text-white">
                Create / Submit Template
              </h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  createTemplateMut.mutate(newTemplateForm);
                }}
                className="space-y-2.5"
              >
                <div>
                  <label className="text-[11px] font-bold block mb-1">
                    Template Name (lowercase_with_underscores)
                  </label>
                  <input
                    required
                    value={newTemplateForm.name}
                    onChange={(e) =>
                      setNewTemplateForm({ ...newTemplateForm, name: e.target.value })
                    }
                    placeholder="galeyr_cargo_arrived"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold block mb-1">Language</label>
                    <input
                      required
                      value={newTemplateForm.language}
                      onChange={(e) =>
                        setNewTemplateForm({ ...newTemplateForm, language: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold block mb-1">Category</label>
                    <select
                      value={newTemplateForm.category}
                      onChange={(e) =>
                        setNewTemplateForm({
                          ...newTemplateForm,
                          category: e.target.value as 'UTILITY' | 'AUTHENTICATION' | 'MARKETING',
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="UTILITY">UTILITY</option>
                      <option value="AUTHENTICATION">AUTHENTICATION</option>
                      <option value="MARKETING">MARKETING</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-bold block mb-1">Body Text</label>
                  <textarea
                    required
                    rows={4}
                    value={newTemplateForm.bodyText}
                    onChange={(e) =>
                      setNewTemplateForm({ ...newTemplateForm, bodyText: e.target.value })
                    }
                    placeholder="Asc {{1}}, alaabtaada {{2}} waa soo gaartay xafiiska GALEYR."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={newTemplateForm.submitToMeta}
                    onChange={(e) =>
                      setNewTemplateForm({ ...newTemplateForm, submitToMeta: e.target.checked })
                    }
                  />
                  <span>Submit directly to Meta Business Account for review</span>
                </label>
                <button
                  type="submit"
                  disabled={createTemplateMut.isPending}
                  className="w-full py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white font-bold"
                >
                  {createTemplateMut.isPending ? 'Submitting...' : 'Save / Submit Template'}
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: WEBHOOK EVENT LOGS */}
      {subTab === 'webhooks' && canManage && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-[#0F294A] dark:text-white">
              Recent Webhook Deliveries
            </h2>
            <button
              type="button"
              onClick={() => webhookLogsQuery.refetch()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Object ID</th>
                  <th className="py-2 pr-3">Signature</th>
                  <th className="py-2 pr-3">Processed</th>
                  <th className="py-2">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(webhookLogsQuery.data?.items || []).map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatShortTime(ev.receivedAt)}</td>
                    <td className="py-2 pr-3 font-mono font-bold">{ev.eventType}</td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{ev.waObjectId || '—'}</td>
                    <td className="py-2 pr-3">
                      {ev.signatureValid ? 'Valid' : 'Invalid'}
                    </td>
                    <td className="py-2 pr-3">{ev.processed ? 'Yes' : 'No'}</td>
                    <td className="py-2 text-rose-600">{ev.processingError || '—'}</td>
                  </tr>
                ))}
                {(webhookLogsQuery.data?.items || []).length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No webhook events received yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* NEW CONVERSATION MODAL */}
      {showNewChatModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#0F294A] dark:text-white">
                Open WhatsApp Customer Chat
              </h3>
              <button
                type="button"
                onClick={() => setShowNewChatModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createConversationMut.mutate({
                  phoneNumber: newPhone,
                  customerName: newName || undefined,
                });
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="font-bold block mb-1">Customer WhatsApp Phone (with country code)</label>
                <input
                  required
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="+252634421100"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">Customer Name (Optional)</label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Hodan Cabdi"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewChatModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createConversationMut.isPending}
                  className="px-4 py-1.5 rounded-lg bg-[#0B6E5B] text-white font-bold"
                >
                  {createConversationMut.isPending ? 'Opening...' : 'Open Chat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SEND APPROVED TEMPLATE MODAL */}
      {showTemplateModal && selectedConvId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#0F294A] dark:text-white">
                Send Meta-Approved Template
              </h3>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {approvedTemplates.length === 0 ? (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                No Meta-approved templates found. Sync approved templates under the{' '}
                <strong>Templates</strong> tab first.
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!selectedTemplateId) return;
                  const params = templateParamsText
                    .split('|')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  sendTemplateMut.mutate({
                    templateId: Number(selectedTemplateId),
                    bodyParameters: params.length ? params : undefined,
                  });
                }}
                className="space-y-3"
              >
                <div>
                  <label className="font-bold block mb-1">Approved Template</label>
                  <select
                    required
                    value={selectedTemplateId}
                    onChange={(e) =>
                      setSelectedTemplateId(e.target.value ? Number(e.target.value) : '')
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="">Select approved template...</option>
                    {approvedTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.language})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-bold block mb-1">
                    Body Parameters (optional, separate multiple values with | )
                  </label>
                  <input
                    value={templateParamsText}
                    onChange={(e) => setTemplateParamsText(e.target.value)}
                    placeholder="Hodan | CRG-1001"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTemplateModal(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={sendTemplateMut.isPending || !selectedTemplateId}
                    className="px-4 py-1.5 rounded-lg bg-[#0B6E5B] text-white font-bold"
                  >
                    {sendTemplateMut.isPending ? 'Sending...' : 'Send Template'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
