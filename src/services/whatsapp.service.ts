import type { Request } from 'express';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  customers,
  shipments,
  whatsappConversations,
  whatsappMessages,
  whatsappMessageStatuses,
  whatsappSettings,
  whatsappTemplates,
  whatsappWebhookEvents,
} from '../db/schema.ts';
import { ensurePhase1Seeded } from '../db/seed.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';
import { writeAuditLog, writeSecurityEvent } from './audit.service.ts';
import { AppError } from './phase1.service.ts';
import { timingSafeEqualStr, validateSafeWebsiteUrl } from '../utils/security.ts';
import {
  buildWebhookDedupeKey,
  canSendTemplateStatus,
  classifyAutoReplyIntent,
  computeCustomerServiceWindowStatus,
  extractInboundWhatsAppMessage,
  formatE164Display,
  normalizeWhatsAppPhone,
  shouldAdvanceMessageStatus,
  shouldSendAutoReply,
  validateGraphApiVersion,
  verifyMetaWebhookSignature,
  WHATSAPP_ALLOWED_UPLOAD_MIMES,
} from '../utils/whatsappLogic.ts';

export interface WhatsAppRuntimeConfig {
  accessToken: string;
  phoneNumberId: string;
  businessAccountId: string;
  verifyToken: string;
  appSecret: string;
  graphApiVersion: string;
}

export async function getWhatsAppSettingsRow() {
  await ensurePhase1Seeded();
  const [row] = await db
    .select()
    .from(whatsappSettings)
    .where(eq(whatsappSettings.singletonKey, 'DEFAULT'))
    .limit(1);
  if (row) return row;

  const [created] = await db
    .insert(whatsappSettings)
    .values({
      singletonKey: 'DEFAULT',
      businessName: 'GALEYR TOURS TRAVEL AND CARGO AGENCY',
      businessPhoneNumber: '+252674222042',
      defaultPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '1503235312875389',
      graphApiVersion: 'v22.0',
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const [fallback] = await db
    .select()
    .from(whatsappSettings)
    .where(eq(whatsappSettings.singletonKey, 'DEFAULT'))
    .limit(1);
  return fallback;
}

export async function getWhatsAppRuntimeConfig(): Promise<WhatsAppRuntimeConfig> {
  const settings = await getWhatsAppSettingsRow();
  const rawPhoneId =
    process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ||
    settings?.defaultPhoneNumberId ||
    '1503235312875389';
  const rawVersion = settings?.graphApiVersion || 'v22.0';
  let graphApiVersion = 'v22.0';
  try {
    graphApiVersion = validateGraphApiVersion(rawVersion);
  } catch {
    graphApiVersion = 'v22.0';
  }
  return {
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '',
    phoneNumberId: rawPhoneId.replace(/[^\d]/g, '') || '1503235312875389',
    businessAccountId: (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() || '').replace(/[^\d]/g, ''),
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '',
    appSecret: process.env.META_APP_SECRET?.trim() || '',
    graphApiVersion,
  };
}

export async function getWhatsAppAdminSettingsAndStatus() {
  const settings = await getWhatsAppSettingsRow();
  const cfg = await getWhatsAppRuntimeConfig();
  return {
    settings,
    connection: {
      hasAccessToken: Boolean(cfg.accessToken),
      hasVerifyToken: Boolean(cfg.verifyToken),
      hasAppSecret: Boolean(cfg.appSecret),
      hasBusinessAccountId: Boolean(cfg.businessAccountId),
      phoneNumberId: cfg.phoneNumberId,
      businessPhoneNumber: settings.businessPhoneNumber,
      graphApiVersion: cfg.graphApiVersion,
      webhookPath: '/webhook/whatsapp',
      readyToSend: Boolean(cfg.accessToken && cfg.phoneNumberId),
      readyForWebhook: Boolean(cfg.verifyToken && cfg.appSecret),
    },
  };
}

function assertValidMetaId(id: string, label: string): string {
  const cleaned = id.trim();
  if (!/^[A-Za-z0-9_-]{3,128}$/.test(cleaned)) {
    throw new AppError(400, `Invalid ${label} format.`);
  }
  return cleaned;
}

async function callMetaGraphJson<T = Record<string, unknown>>(
  cfg: WhatsAppRuntimeConfig,
  pathSegment: string,
  init: RequestInit = {}
): Promise<T> {
  if (!cfg.accessToken) {
    throw new AppError(
      503,
      'WHATSAPP_ACCESS_TOKEN is not configured on the server. Add your Meta Cloud API token in environment variables before sending WhatsApp messages.'
    );
  }
  const cleanSegment = pathSegment.replace(/^\/+/, '');
  const url = `https://graph.facebook.com/${cfg.graphApiVersion}/${cleanSegment}`;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${cfg.accessToken}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error reaching Meta Graph API';
    throw new AppError(502, `Meta Graph API connection error: ${msg}`);
  }

  const rawText = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
  } catch {
    throw new AppError(502, `Unexpected non-JSON response from Meta Graph API (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const metaErr = parsed.error as
      | { message?: string; code?: number; error_subcode?: number; error_user_msg?: string }
      | undefined;
    const detail =
      metaErr?.error_user_msg ||
      metaErr?.message ||
      `Meta Graph API request failed (HTTP ${response.status})`;
    throw new AppError(response.status >= 400 && response.status < 500 ? 400 : 502, detail);
  }

  return parsed as T;
}

export async function uploadWhatsAppMediaToMeta(params: {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}): Promise<{ mediaId: string }> {
  if (!WHATSAPP_ALLOWED_UPLOAD_MIMES.has(params.mimeType)) {
    throw new AppError(400, `Unsupported WhatsApp media file type: ${params.mimeType}`);
  }
  const cfg = await getWhatsAppRuntimeConfig();
  if (!cfg.accessToken) {
    throw new AppError(
      503,
      'WHATSAPP_ACCESS_TOKEN is not configured on the server. Configure Meta Cloud API credentials to upload media.'
    );
  }
  const phoneNumberId = assertValidMetaId(cfg.phoneNumberId, 'Phone Number ID');

  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', params.mimeType);
  const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
  form.append('file', blob, params.filename || 'attachment');

  const result = await callMetaGraphJson<{ id?: string }>(cfg, `${phoneNumberId}/media`, {
    method: 'POST',
    body: form,
  });

  if (!result.id) {
    throw new AppError(502, 'Meta Media Upload API did not return a media ID.');
  }
  return { mediaId: result.id };
}

export async function fetchWhatsAppMediaBinary(mediaIdRaw: string): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  const mediaId = assertValidMetaId(mediaIdRaw, 'Media ID');
  const cfg = await getWhatsAppRuntimeConfig();
  const metaInfo = await callMetaGraphJson<{ url?: string; mime_type?: string }>(cfg, mediaId, {
    method: 'GET',
  });
  if (!metaInfo.url) {
    throw new AppError(404, 'Media download URL not available from Meta.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(metaInfo.url);
  } catch {
    throw new AppError(502, 'Invalid media URL returned by Meta.');
  }
  const host = parsedUrl.hostname.toLowerCase();
  if (
    parsedUrl.protocol !== 'https:' ||
    !(
      host.endsWith('.fbsbx.com') ||
      host.endsWith('.facebook.com') ||
      host.endsWith('.whatsapp.net') ||
      host.endsWith('.fbcdn.net')
    )
  ) {
    throw new AppError(502, 'Blocked unexpected media download host.');
  }

  const binRes = await fetch(parsedUrl.toString(), {
    headers: { Authorization: `Bearer ${cfg.accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!binRes.ok) {
    throw new AppError(502, `Failed to download media from Meta (HTTP ${binRes.status}).`);
  }
  const arr = await binRes.arrayBuffer();
  return {
    buffer: Buffer.from(arr),
    contentType: metaInfo.mime_type || binRes.headers.get('content-type') || 'application/octet-stream',
  };
}

async function findMatchingCustomerForWaId(waId: string): Promise<{
  id: number;
  name: string;
  branchId: number | null;
} | null> {
  const tail = waId.slice(-8);
  if (tail.length < 6) return null;
  const [match] = await db
    .select({
      id: customers.id,
      name: customers.fullName,
      branchId: customers.branchId,
    })
    .from(customers)
    .where(and(isNull(customers.deletedAt), ilike(customers.phone, `%${tail}%`)))
    .limit(1);
  return match || null;
}

export async function verifyMetaWebhookChallenge(query: {
  mode?: string;
  token?: string;
  challenge?: string;
}): Promise<{ ok: boolean; statusCode: number; body: string }> {
  const cfg = await getWhatsAppRuntimeConfig();
  if (!cfg.verifyToken) {
    return {
      ok: false,
      statusCode: 503,
      body: 'WHATSAPP_VERIFY_TOKEN is not configured on the server.',
    };
  }
  if (
    query.mode === 'subscribe' &&
    typeof query.token === 'string' &&
    typeof query.challenge === 'string' &&
    timingSafeEqualStr(query.token, cfg.verifyToken)
  ) {
    return {
      ok: true,
      statusCode: 200,
      body: query.challenge,
    };
  }
  return {
    ok: false,
    statusCode: 403,
    body: 'Forbidden: Webhook verification token mismatch.',
  };
}

async function sendReadReceiptIfConfigured(cfg: WhatsAppRuntimeConfig, waMessageId: string) {
  if (!cfg.accessToken || !waMessageId) return;
  try {
    await callMetaGraphJson(cfg, `${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: waMessageId,
      }),
    });
  } catch (err) {
    console.warn('WhatsApp read receipt failed:', err instanceof Error ? err.message : err);
  }
}

async function lookupTrackingSummaryForAutoReply(code: string): Promise<string | null> {
  const [ship] = await db
    .select({
      cargoNumber: shipments.cargoNumber,
      originCity: shipments.originCity,
      destinationCity: shipments.destinationCity,
      goodsStatus: shipments.goodsStatus,
      totalWeight: shipments.totalWeight,
      balanceDue: shipments.balanceDue,
    })
    .from(shipments)
    .where(and(eq(shipments.cargoNumber, code), isNull(shipments.deletedAt)))
    .limit(1);
  if (!ship) return null;
  const bal = Number(ship.balanceDue || 0);
  const balText = bal > 0 ? `$${bal.toFixed(2)} balance due` : 'Paid / Clear';
  return `Live Status for ${ship.cargoNumber}: ${ship.goodsStatus} (${ship.originCity} → ${ship.destinationCity}, ${Number(ship.totalWeight).toFixed(1)} KG, ${balText}).`;
}

export async function processMetaWebhookPayload(params: {
  rawBody: Buffer | string;
  signatureHeader: string | undefined;
  payload: Record<string, unknown>;
  req?: Request;
}): Promise<{
  processedMessages: number;
  processedStatuses: number;
  skippedDuplicates: number;
}> {
  const cfg = await getWhatsAppRuntimeConfig();
  const sigCheck = verifyMetaWebhookSignature(
    params.rawBody,
    params.signatureHeader,
    cfg.appSecret
  );
  if (!sigCheck.valid) {
    await writeSecurityEvent({
      module: 'whatsapp',
      action: 'WHATSAPP_WEBHOOK_INVALID_SIGNATURE',
      entityType: 'whatsapp_webhook_events',
      newValues: { reason: sigCheck.reason },
      req: params.req,
    });
    throw new AppError(
      cfg.appSecret ? 401 : 503,
      sigCheck.reason || 'Invalid WhatsApp webhook signature.'
    );
  }

  const settings = await getWhatsAppSettingsRow();
  const entries = Array.isArray(params.payload.entry)
    ? (params.payload.entry as Array<Record<string, unknown>>)
    : [];

  let processedMessages = 0;
  let processedStatuses = 0;
  let skippedDuplicates = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes)
      ? (entry.changes as Array<Record<string, unknown>>)
      : [];

    for (const change of changes) {
      if (change.field !== 'messages') continue;
      const value = (change.value || {}) as Record<string, unknown>;
      const metadata = (value.metadata || {}) as { phone_number_id?: string };
      const phoneNumberId = String(metadata.phone_number_id || cfg.phoneNumberId);
      const contacts = Array.isArray(value.contacts)
        ? (value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>)
        : [];
      const contactNameByWaId = new Map<string, string>();
      for (const c of contacts) {
        if (c.wa_id) {
          contactNameByWaId.set(c.wa_id.replace(/\D/g, ''), c.profile?.name || '');
        }
      }

      // 1) Process incoming messages
      const messages = Array.isArray(value.messages)
        ? (value.messages as Array<Record<string, unknown>>)
        : [];
      for (const rawMsg of messages) {
        const dedupeKey = buildWebhookDedupeKey('message', rawMsg);
        const [eventRow] = await db
          .insert(whatsappWebhookEvents)
          .values({
            dedupeKey,
            eventType: 'MESSAGE',
            waObjectId: String(rawMsg.id || ''),
            phoneNumberId,
            signatureValid: true,
            processed: false,
            payload: rawMsg,
          })
          .onConflictDoNothing()
          .returning();

        if (!eventRow) {
          skippedDuplicates += 1;
          continue;
        }

        try {
          const parsed = extractInboundWhatsAppMessage(rawMsg);
          if (!parsed.fromWaId) {
            throw new Error('Missing sender wa_id on inbound WhatsApp message');
          }

          const now = new Date();
          const profileName = contactNameByWaId.get(parsed.fromWaId) || '';
          const matchedCustomer = await findMatchingCustomerForWaId(parsed.fromWaId);

          let [conv] = await db
            .select()
            .from(whatsappConversations)
            .where(eq(whatsappConversations.waId, parsed.fromWaId))
            .limit(1);

          const isNewConversation = !conv;

          if (!conv) {
            const [createdConv] = await db
              .insert(whatsappConversations)
              .values({
                waId: parsed.fromWaId,
                phoneNumber: formatE164Display(parsed.fromWaId),
                customerName: profileName || matchedCustomer?.name || formatE164Display(parsed.fromWaId),
                customerId: matchedCustomer?.id ?? null,
                branchId: matchedCustomer?.branchId ?? null,
                status: 'OPEN',
                unreadCount: 1,
                lastMessagePreview: parsed.body.slice(0, 200),
                lastMessageDirection: 'INBOUND',
                lastInboundAt: parsed.waTimestamp,
                lastMessageAt: parsed.waTimestamp,
              })
              .returning();
            conv = createdConv;
          } else {
            const [updatedConv] = await db
              .update(whatsappConversations)
              .set({
                customerName:
                  conv.customerName && !conv.customerName.startsWith('+')
                    ? conv.customerName
                    : profileName || matchedCustomer?.name || conv.customerName,
                customerId: conv.customerId ?? matchedCustomer?.id ?? null,
                branchId: conv.branchId ?? matchedCustomer?.branchId ?? null,
                status: 'OPEN',
                unreadCount: conv.unreadCount + 1,
                lastMessagePreview: parsed.body.slice(0, 200),
                lastMessageDirection: 'INBOUND',
                lastInboundAt: parsed.waTimestamp,
                lastMessageAt: parsed.waTimestamp,
                updatedAt: now,
              })
              .where(eq(whatsappConversations.id, conv.id))
              .returning();
            conv = updatedConv;
          }

          await db
            .insert(whatsappMessages)
            .values({
              conversationId: conv.id,
              waMessageId: parsed.waMessageId || null,
              direction: 'INBOUND',
              messageType: parsed.messageType,
              body: parsed.body,
              mediaId: parsed.mediaId,
              mediaMimeType: parsed.mediaMimeType,
              mediaFilename: parsed.mediaFilename,
              caption: parsed.caption,
              status: 'RECEIVED',
              rawPayload: rawMsg,
              waTimestamp: parsed.waTimestamp,
            })
            .onConflictDoNothing();

          if (settings.autoSendReadReceipts && parsed.waMessageId) {
            void sendReadReceiptIfConfigured(cfg, parsed.waMessageId);
          }

          // Optional Auto-Reply Engine inside the active 24h inbound window
          if (parsed.messageType === 'text' && parsed.body.trim()) {
            const classification = classifyAutoReplyIntent(
              parsed.body,
              settings,
              isNewConversation
            );
            const allowAuto = shouldSendAutoReply({
              autoReplyEnabled: settings.autoReplyEnabled,
              lastAutoReplyAt: conv.lastAutoReplyAt,
              cooldownMinutes: settings.autoReplyCooldownMinutes,
              now,
              isNewConversation,
              explicitKeyword: classification.explicitKeyword,
            });

            if (allowAuto && cfg.accessToken) {
              let finalReply = classification.replyText;
              if (classification.detectedTrackingCode) {
                const liveTrack = await lookupTrackingSummaryForAutoReply(
                  classification.detectedTrackingCode
                );
                if (liveTrack) {
                  finalReply = `${finalReply}\n\n${liveTrack}`;
                }
              }

              try {
                const metaRes = await callMetaGraphJson<{
                  messages?: Array<{ id?: string }>;
                }>(cfg, `${cfg.phoneNumberId}/messages`, {
                  method: 'POST',
                  body: JSON.stringify({
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to: parsed.fromWaId,
                    type: 'text',
                    text: { preview_url: false, body: finalReply },
                  }),
                });
                const autoWaMsgId = metaRes.messages?.[0]?.id || null;

                await db.insert(whatsappMessages).values({
                  conversationId: conv.id,
                  waMessageId: autoWaMsgId,
                  direction: 'OUTBOUND',
                  messageType: 'text',
                  body: finalReply,
                  isAutoReply: true,
                  status: 'SENT',
                  sentByName: 'GALEYR Auto-Reply',
                  waTimestamp: new Date(),
                });

                await db
                  .update(whatsappConversations)
                  .set({
                    lastAutoReplyAt: now,
                    lastMessagePreview: finalReply.slice(0, 200),
                    lastMessageDirection: 'OUTBOUND',
                    lastMessageAt: now,
                    updatedAt: now,
                  })
                  .where(eq(whatsappConversations.id, conv.id));
              } catch (autoErr) {
                console.warn(
                  'WhatsApp auto-reply send failed:',
                  autoErr instanceof Error ? autoErr.message : autoErr
                );
              }
            }
          }

          await db
            .update(whatsappWebhookEvents)
            .set({ processed: true, processedAt: new Date() })
            .where(eq(whatsappWebhookEvents.id, eventRow.id));

          processedMessages += 1;
        } catch (err) {
          await db
            .update(whatsappWebhookEvents)
            .set({
              processed: false,
              processingError: err instanceof Error ? err.message : 'Processing failed',
            })
            .where(eq(whatsappWebhookEvents.id, eventRow.id));
        }
      }

      // 2) Process message delivery / read / failure statuses
      const statuses = Array.isArray(value.statuses)
        ? (value.statuses as Array<Record<string, unknown>>)
        : [];
      for (const rawStatus of statuses) {
        const dedupeKey = buildWebhookDedupeKey('status', rawStatus);
        const [eventRow] = await db
          .insert(whatsappWebhookEvents)
          .values({
            dedupeKey,
            eventType: 'STATUS',
            waObjectId: String(rawStatus.id || ''),
            phoneNumberId,
            signatureValid: true,
            processed: false,
            payload: rawStatus,
          })
          .onConflictDoNothing()
          .returning();

        if (!eventRow) {
          skippedDuplicates += 1;
          continue;
        }

        try {
          const waMessageId = String(rawStatus.id || '').trim();
          const statusVal = String(rawStatus.status || '').trim().toLowerCase();
          const recipientId = String(rawStatus.recipient_id || '').replace(/\D/g, '');
          const tsNum = Number(rawStatus.timestamp);
          const statusTimestamp =
            Number.isFinite(tsNum) && tsNum > 0 ? new Date(tsNum * 1000) : new Date();

          const errs = Array.isArray(rawStatus.errors)
            ? (rawStatus.errors as Array<{ code?: number; title?: string; message?: string }>)
            : [];
          const firstErr = errs[0];

          const [msgRow] = waMessageId
            ? await db
                .select()
                .from(whatsappMessages)
                .where(eq(whatsappMessages.waMessageId, waMessageId))
                .limit(1)
            : [];

          await db.insert(whatsappMessageStatuses).values({
            messageId: msgRow?.id ?? null,
            waMessageId,
            recipientId,
            status: statusVal,
            statusTimestamp,
            errorCode: firstErr?.code ? String(firstErr.code) : '',
            errorTitle: firstErr?.title || '',
            errorMessage: firstErr?.message || '',
            rawStatus,
          });

          const normalizedUpper = statusVal.toUpperCase();
          if (msgRow && shouldAdvanceMessageStatus(msgRow.status, normalizedUpper)) {
            await db
              .update(whatsappMessages)
              .set({
                status: normalizedUpper,
                errorCode: firstErr?.code ? String(firstErr.code) : msgRow.errorCode,
                errorMessage: firstErr?.message || firstErr?.title || msgRow.errorMessage,
                statusUpdatedAt: statusTimestamp,
              })
              .where(eq(whatsappMessages.id, msgRow.id));
          }

          await db
            .update(whatsappWebhookEvents)
            .set({ processed: true, processedAt: new Date() })
            .where(eq(whatsappWebhookEvents.id, eventRow.id));

          processedStatuses += 1;
        } catch (err) {
          await db
            .update(whatsappWebhookEvents)
            .set({
              processed: false,
              processingError: err instanceof Error ? err.message : 'Status processing failed',
            })
            .where(eq(whatsappWebhookEvents.id, eventRow.id));
        }
      }
    }
  }

  return { processedMessages, processedStatuses, skippedDuplicates };
}

export async function listWhatsAppConversations(
  actor: AuthContextUser,
  filters: { search?: string; status?: string }
) {
  await ensurePhase1Seeded();
  const conds = [];
  if (filters.status && filters.status !== 'ALL') {
    conds.push(eq(whatsappConversations.status, filters.status));
  }
  if (!actor.hasAllBranches && actor.roleSlug !== 'super_admin' && actor.branchId) {
    conds.push(
      or(
        eq(whatsappConversations.branchId, actor.branchId),
        isNull(whatsappConversations.branchId)
      )
    );
  }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`;
    conds.push(
      or(
        ilike(whatsappConversations.customerName, q),
        ilike(whatsappConversations.phoneNumber, q),
        ilike(whatsappConversations.waId, q),
        ilike(whatsappConversations.lastMessagePreview, q)
      )
    );
  }

  const rows = await db
    .select()
    .from(whatsappConversations)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(whatsappConversations.lastMessageAt))
    .limit(100);

  const now = new Date();
  return rows.map((c) => ({
    ...c,
    serviceWindow: computeCustomerServiceWindowStatus(c.lastInboundAt, now),
  }));
}

export async function getWhatsAppConversationDetail(
  actor: AuthContextUser,
  conversationId: number,
  markRead = true
) {
  const [conv] = await db
    .select()
    .from(whatsappConversations)
    .where(eq(whatsappConversations.id, conversationId))
    .limit(1);
  if (!conv) throw new AppError(404, 'WhatsApp conversation not found.');

  if (
    !actor.hasAllBranches &&
    actor.roleSlug !== 'super_admin' &&
    conv.branchId &&
    actor.branchId &&
    conv.branchId !== actor.branchId
  ) {
    throw new AppError(403, 'Forbidden: Conversation belongs to another branch.');
  }

  let updatedConv = conv;
  if (markRead && conv.unreadCount > 0) {
    const [cleared] = await db
      .update(whatsappConversations)
      .set({ unreadCount: 0, updatedAt: new Date() })
      .where(eq(whatsappConversations.id, conv.id))
      .returning();
    if (cleared) updatedConv = cleared;
  }

  const messages = await db
    .select()
    .from(whatsappMessages)
    .where(eq(whatsappMessages.conversationId, conv.id))
    .orderBy(whatsappMessages.waTimestamp, whatsappMessages.id)
    .limit(250);

  const linkedCustomer = conv.customerId
    ? (
        await db
          .select({
            id: customers.id,
            customerCode: customers.customerNumber,
            name: customers.fullName,
            phone: customers.phone,
            city: customers.city,
          })
          .from(customers)
          .where(eq(customers.id, conv.customerId))
          .limit(1)
      )[0] || null
    : null;

  return {
    conversation: {
      ...updatedConv,
      serviceWindow: computeCustomerServiceWindowStatus(updatedConv.lastInboundAt, new Date()),
    },
    linkedCustomer,
    messages,
  };
}

export async function startOrOpenWhatsAppConversation(
  actor: AuthContextUser,
  input: { phoneNumber: string; customerName?: string; customerId?: number | null },
  req: Request
) {
  const waId = normalizeWhatsAppPhone(input.phoneNumber);
  const formattedPhone = formatE164Display(waId);

  const [existing] = await db
    .select()
    .from(whatsappConversations)
    .where(eq(whatsappConversations.waId, waId))
    .limit(1);

  if (existing) {
    return {
      ...existing,
      serviceWindow: computeCustomerServiceWindowStatus(existing.lastInboundAt, new Date()),
    };
  }

  const matchedCustomer = input.customerId
    ? (
        await db
          .select({ id: customers.id, name: customers.fullName, branchId: customers.branchId })
          .from(customers)
          .where(eq(customers.id, input.customerId))
          .limit(1)
      )[0] || null
    : await findMatchingCustomerForWaId(waId);

  const [created] = await db
    .insert(whatsappConversations)
    .values({
      waId,
      phoneNumber: formattedPhone,
      customerName:
        input.customerName?.trim() || matchedCustomer?.name || formattedPhone,
      customerId: matchedCustomer?.id ?? null,
      branchId: matchedCustomer?.branchId ?? actor.branchId ?? null,
      assignedUserId: actor.id,
      status: 'OPEN',
      lastMessagePreview: 'Conversation created — send an approved template to initiate chat',
      lastMessageDirection: 'OUTBOUND',
    })
    .returning();

  await writeAuditLog(db, {
    userId: actor.id,
    branchId: actor.branchId,
    module: 'whatsapp',
    action: 'CREATE_CONVERSATION',
    entityType: 'whatsapp_conversations',
    entityId: created.id,
    newValues: { waId, phoneNumber: formattedPhone },
    req,
  });

  return {
    ...created,
    serviceWindow: computeCustomerServiceWindowStatus(created.lastInboundAt, new Date()),
  };
}

export async function updateWhatsAppConversationMeta(
  actor: AuthContextUser,
  conversationId: number,
  input: {
    status?: 'OPEN' | 'PENDING' | 'RESOLVED';
    customerName?: string;
    notes?: string;
    tags?: string[];
  },
  req: Request
) {
  const [existing] = await db
    .select()
    .from(whatsappConversations)
    .where(eq(whatsappConversations.id, conversationId))
    .limit(1);
  if (!existing) throw new AppError(404, 'Conversation not found.');

  const [updated] = await db
    .update(whatsappConversations)
    .set({
      status: input.status ?? existing.status,
      customerName: input.customerName?.trim() || existing.customerName,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      tags: input.tags !== undefined ? input.tags : existing.tags,
      updatedAt: new Date(),
    })
    .where(eq(whatsappConversations.id, conversationId))
    .returning();

  await writeAuditLog(db, {
    userId: actor.id,
    branchId: actor.branchId,
    module: 'whatsapp',
    action: 'UPDATE_CONVERSATION',
    entityType: 'whatsapp_conversations',
    entityId: conversationId,
    oldValues: { status: existing.status, notes: existing.notes },
    newValues: { status: updated.status, notes: updated.notes },
    req,
  });

  return updated;
}

export async function sendWhatsAppMessageFromDashboard(
  actor: AuthContextUser,
  input: {
    conversationId: number;
    messageType: 'text' | 'image' | 'document' | 'audio' | 'video';
    text?: string;
    mediaId?: string;
    mediaUrl?: string;
    mediaMimeType?: string;
    mediaFilename?: string;
    caption?: string;
  },
  req: Request
) {
  const [conv] = await db
    .select()
    .from(whatsappConversations)
    .where(eq(whatsappConversations.id, input.conversationId))
    .limit(1);
  if (!conv) throw new AppError(404, 'Conversation not found.');

  const windowStatus = computeCustomerServiceWindowStatus(conv.lastInboundAt, new Date());
  if (!windowStatus.active) {
    throw new AppError(
      400,
      'Outside Meta 24-hour customer service window. Please wait for the customer to message or send a Meta-approved WhatsApp message template instead.'
    );
  }

  const cfg = await getWhatsAppRuntimeConfig();
  let metaPayload: Record<string, unknown>;
  let preview = '';

  if (input.messageType === 'text') {
    const bodyText = (input.text || '').trim();
    if (!bodyText) throw new AppError(400, 'Message text cannot be empty.');
    metaPayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: conv.waId,
      type: 'text',
      text: { preview_url: false, body: bodyText },
    };
    preview = bodyText;
  } else {
    const hasMediaId = Boolean(input.mediaId?.trim());
    const safeUrl = input.mediaUrl?.trim() ? validateSafeWebsiteUrl(input.mediaUrl) : '';
    if (!hasMediaId && !safeUrl) {
      throw new AppError(400, 'Provide an uploaded media file or valid HTTPS media URL.');
    }
    if (safeUrl && !safeUrl.startsWith('https://')) {
      throw new AppError(400, 'External WhatsApp media URLs must use HTTPS.');
    }

    const mediaObj: Record<string, unknown> = hasMediaId
      ? { id: assertValidMetaId(input.mediaId!, 'Media ID') }
      : { link: safeUrl };
    if (input.caption?.trim() && input.messageType !== 'audio') {
      mediaObj.caption = input.caption.trim();
    }
    if (input.messageType === 'document' && input.mediaFilename?.trim()) {
      mediaObj.filename = input.mediaFilename.trim();
    }
    metaPayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: conv.waId,
      type: input.messageType,
      [input.messageType]: mediaObj,
    };
    preview =
      input.caption?.trim() ||
      (input.mediaFilename ? `[${input.messageType.toUpperCase()}: ${input.mediaFilename}]` : `[${input.messageType.toUpperCase()}]`);
  }

  const metaRes = await callMetaGraphJson<{ messages?: Array<{ id?: string }> }>(
    cfg,
    `${cfg.phoneNumberId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(metaPayload),
    }
  );
  const waMessageId = metaRes.messages?.[0]?.id || null;
  const now = new Date();

  const [savedMsg] = await db
    .insert(whatsappMessages)
    .values({
      conversationId: conv.id,
      waMessageId,
      direction: 'OUTBOUND',
      messageType: input.messageType,
      body: input.messageType === 'text' ? (input.text || '').trim() : preview,
      mediaId: input.mediaId?.trim() || '',
      mediaUrl: input.mediaUrl?.trim() || '',
      mediaMimeType: input.mediaMimeType?.trim() || '',
      mediaFilename: input.mediaFilename?.trim() || '',
      caption: input.caption?.trim() || '',
      isAutoReply: false,
      status: 'SENT',
      sentByUserId: actor.id,
      sentByName: actor.fullName,
      rawPayload: metaRes as Record<string, unknown>,
      waTimestamp: now,
    })
    .returning();

  await db
    .update(whatsappConversations)
    .set({
      unreadCount: 0,
      lastMessagePreview: preview.slice(0, 200),
      lastMessageDirection: 'OUTBOUND',
      lastMessageAt: now,
      updatedAt: now,
    })
    .where(eq(whatsappConversations.id, conv.id));

  await writeAuditLog(db, {
    userId: actor.id,
    branchId: actor.branchId,
    module: 'whatsapp',
    action: 'SEND_WHATSAPP_MESSAGE',
    entityType: 'whatsapp_messages',
    entityId: savedMsg.id,
    newValues: {
      conversationId: conv.id,
      messageType: input.messageType,
      waMessageId,
    },
    req,
  });

  return savedMsg;
}

export async function sendWhatsAppTemplateMessage(
  actor: AuthContextUser,
  input: {
    conversationId: number;
    templateId: number;
    bodyParameters?: string[];
  },
  req: Request
) {
  const [conv] = await db
    .select()
    .from(whatsappConversations)
    .where(eq(whatsappConversations.id, input.conversationId))
    .limit(1);
  if (!conv) throw new AppError(404, 'Conversation not found.');

  const [tpl] = await db
    .select()
    .from(whatsappTemplates)
    .where(eq(whatsappTemplates.id, input.templateId))
    .limit(1);
  if (!tpl) throw new AppError(404, 'WhatsApp template not found.');

  if (!canSendTemplateStatus(tpl.status)) {
    throw new AppError(
      400,
      `Template "${tpl.name}" has status "${tpl.status}" and cannot be sent until Meta confirms APPROVED status.`
    );
  }

  const cfg = await getWhatsAppRuntimeConfig();
  const components: Array<Record<string, unknown>> = [];
  if (input.bodyParameters && input.bodyParameters.length > 0) {
    components.push({
      type: 'body',
      parameters: input.bodyParameters.map((val) => ({ type: 'text', text: val })),
    });
  }

  const metaRes = await callMetaGraphJson<{ messages?: Array<{ id?: string }> }>(
    cfg,
    `${cfg.phoneNumberId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: conv.waId,
        type: 'template',
        template: {
          name: tpl.name,
          language: { code: tpl.language },
          ...(components.length > 0 ? { components } : {}),
        },
      }),
    }
  );
  const waMessageId = metaRes.messages?.[0]?.id || null;
  const now = new Date();
  const renderedPreview = `[TEMPLATE: ${tpl.name}] ${tpl.bodyText || ''}`.trim();

  const [savedMsg] = await db
    .insert(whatsappMessages)
    .values({
      conversationId: conv.id,
      waMessageId,
      direction: 'OUTBOUND',
      messageType: 'template',
      body: renderedPreview,
      templateName: tpl.name,
      templateLanguage: tpl.language,
      isAutoReply: false,
      status: 'SENT',
      sentByUserId: actor.id,
      sentByName: actor.fullName,
      rawPayload: metaRes as Record<string, unknown>,
      waTimestamp: now,
    })
    .returning();

  await db
    .update(whatsappConversations)
    .set({
      unreadCount: 0,
      lastMessagePreview: renderedPreview.slice(0, 200),
      lastMessageDirection: 'OUTBOUND',
      lastMessageAt: now,
      updatedAt: now,
    })
    .where(eq(whatsappConversations.id, conv.id));

  await writeAuditLog(db, {
    userId: actor.id,
    branchId: actor.branchId,
    module: 'whatsapp',
    action: 'SEND_WHATSAPP_TEMPLATE',
    entityType: 'whatsapp_messages',
    entityId: savedMsg.id,
    newValues: {
      conversationId: conv.id,
      templateName: tpl.name,
      language: tpl.language,
      waMessageId,
    },
    req,
  });

  return savedMsg;
}

export async function listWhatsAppTemplates() {
  await ensurePhase1Seeded();
  return db
    .select()
    .from(whatsappTemplates)
    .orderBy(desc(whatsappTemplates.updatedAt), whatsappTemplates.name);
}

export async function syncWhatsAppTemplatesFromMeta(actor: AuthContextUser, req: Request) {
  const cfg = await getWhatsAppRuntimeConfig();
  if (!cfg.accessToken || !cfg.businessAccountId) {
    throw new AppError(
      503,
      'Both WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID must be configured in server environment variables to sync templates from Meta.'
    );
  }
  const wabaId = assertValidMetaId(cfg.businessAccountId, 'WhatsApp Business Account ID');
  const data = await callMetaGraphJson<{
    data?: Array<{
      id?: string;
      name?: string;
      language?: string;
      category?: string;
      status?: string;
      components?: Array<Record<string, unknown>>;
    }>;
  }>(cfg, `${wabaId}/message_templates?limit=100`, { method: 'GET' });

  const metaTemplates = Array.isArray(data.data) ? data.data : [];
  const now = new Date();
  let syncedCount = 0;

  for (const t of metaTemplates) {
    const name = String(t.name || '').trim();
    const language = String(t.language || 'en_US').trim();
    if (!name) continue;
    const comps = Array.isArray(t.components) ? t.components : [];
    const headerComp = comps.find((c) => c.type === 'HEADER') as { text?: string } | undefined;
    const bodyComp = comps.find((c) => c.type === 'BODY') as { text?: string } | undefined;
    const footerComp = comps.find((c) => c.type === 'FOOTER') as { text?: string } | undefined;
    const status = String(t.status || 'PENDING').toUpperCase();

    await db
      .insert(whatsappTemplates)
      .values({
        metaTemplateId: String(t.id || ''),
        name,
        language,
        category: String(t.category || 'UTILITY').toUpperCase(),
        status,
        headerText: String(headerComp?.text || ''),
        bodyText: String(bodyComp?.text || ''),
        footerText: String(footerComp?.text || ''),
        components: comps,
        lastSyncedAt: now,
        createdBy: actor.id,
      })
      .onConflictDoUpdate({
        target: [whatsappTemplates.name, whatsappTemplates.language],
        set: {
          metaTemplateId: String(t.id || ''),
          category: String(t.category || 'UTILITY').toUpperCase(),
          status,
          headerText: String(headerComp?.text || ''),
          bodyText: String(bodyComp?.text || ''),
          footerText: String(footerComp?.text || ''),
          components: comps,
          lastSyncedAt: now,
          updatedAt: now,
        },
      });
    syncedCount += 1;
  }

  await writeAuditLog(db, {
    userId: actor.id,
    branchId: actor.branchId,
    module: 'whatsapp',
    action: 'SYNC_TEMPLATES_FROM_META',
    entityType: 'whatsapp_templates',
    newValues: { syncedCount },
    req,
  });

  return { syncedCount, items: await listWhatsAppTemplates() };
}

export async function createWhatsAppTemplateSubmission(
  actor: AuthContextUser,
  input: {
    name: string;
    language: string;
    category: 'UTILITY' | 'AUTHENTICATION' | 'MARKETING';
    headerText?: string;
    bodyText: string;
    footerText?: string;
    submitToMeta?: boolean;
  },
  req: Request
) {
  const cleanName = input.name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_');
  if (!cleanName) throw new AppError(400, 'Template name must contain letters, numbers, or underscores.');

  const components: Array<Record<string, unknown>> = [];
  if (input.headerText?.trim()) {
    components.push({ type: 'HEADER', format: 'TEXT', text: input.headerText.trim() });
  }
  components.push({ type: 'BODY', text: input.bodyText.trim() });
  if (input.footerText?.trim()) {
    components.push({ type: 'FOOTER', text: input.footerText.trim() });
  }

  let metaTemplateId = '';
  let status = 'DRAFT';

  if (input.submitToMeta) {
    const cfg = await getWhatsAppRuntimeConfig();
    if (!cfg.accessToken || !cfg.businessAccountId) {
      throw new AppError(
        503,
        'Configure WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID on the server before submitting templates to Meta.'
      );
    }
    const wabaId = assertValidMetaId(cfg.businessAccountId, 'WhatsApp Business Account ID');
    const createdMeta = await callMetaGraphJson<{ id?: string; status?: string }>(
      cfg,
      `${wabaId}/message_templates`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          language: input.language.trim(),
          category: input.category,
          components,
        }),
      }
    );
    metaTemplateId = String(createdMeta.id || '');
    // Never assume approval locally; store whatever Meta returns (usually PENDING)
    status = String(createdMeta.status || 'PENDING').toUpperCase();
  }

  const [saved] = await db
    .insert(whatsappTemplates)
    .values({
      metaTemplateId,
      name: cleanName,
      language: input.language.trim(),
      category: input.category,
      status,
      headerText: input.headerText?.trim() || '',
      bodyText: input.bodyText.trim(),
      footerText: input.footerText?.trim() || '',
      components,
      lastSyncedAt: input.submitToMeta ? new Date() : null,
      createdBy: actor.id,
    })
    .onConflictDoUpdate({
      target: [whatsappTemplates.name, whatsappTemplates.language],
      set: {
        metaTemplateId,
        category: input.category,
        status,
        headerText: input.headerText?.trim() || '',
        bodyText: input.bodyText.trim(),
        footerText: input.footerText?.trim() || '',
        components,
        updatedAt: new Date(),
      },
    })
    .returning();

  await writeAuditLog(db, {
    userId: actor.id,
    branchId: actor.branchId,
    module: 'whatsapp',
    action: input.submitToMeta ? 'SUBMIT_TEMPLATE_TO_META' : 'SAVE_TEMPLATE_DRAFT',
    entityType: 'whatsapp_templates',
    entityId: saved.id,
    newValues: { name: cleanName, language: input.language, status },
    req,
  });

  return saved;
}

export async function updateWhatsAppAdminSettings(
  actor: AuthContextUser,
  input: {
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
  },
  req: Request
) {
  const existing = await getWhatsAppSettingsRow();
  const cleanGraphVersion = validateGraphApiVersion(input.graphApiVersion);
  const cleanPhoneId = input.defaultPhoneNumberId.replace(/[^\d]/g, '');
  if (!cleanPhoneId) {
    throw new AppError(400, 'Default Phone Number ID must contain digits.');
  }

  const [updated] = await db
    .update(whatsappSettings)
    .set({
      businessName: input.businessName.trim(),
      businessPhoneNumber: input.businessPhoneNumber.trim(),
      defaultPhoneNumberId: cleanPhoneId,
      graphApiVersion: cleanGraphVersion,
      autoReplyEnabled: input.autoReplyEnabled,
      autoReplyCooldownMinutes: input.autoReplyCooldownMinutes,
      autoSendReadReceipts: input.autoSendReadReceipts,
      greetingMessage: input.greetingMessage.trim(),
      cargoServicesReply: input.cargoServicesReply.trim(),
      travelTicketsReply: input.travelTicketsReply.trim(),
      flightInfoReply: input.flightInfoReply.trim(),
      cargoTrackingReply: input.cargoTrackingReply.trim(),
      customerSupportReply: input.customerSupportReply.trim(),
      updatedBy: actor.id,
      version: existing.version + 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(whatsappSettings.id, existing.id),
        eq(whatsappSettings.version, input.version)
      )
    )
    .returning();

  if (!updated) {
    throw new AppError(409, 'WhatsApp settings were updated concurrently. Reload and retry.');
  }

  await writeAuditLog(db, {
    userId: actor.id,
    branchId: actor.branchId,
    module: 'whatsapp',
    action: 'UPDATE_WHATSAPP_SETTINGS',
    entityType: 'whatsapp_settings',
    entityId: updated.id,
    oldValues: {
      autoReplyEnabled: existing.autoReplyEnabled,
      graphApiVersion: existing.graphApiVersion,
    },
    newValues: {
      autoReplyEnabled: updated.autoReplyEnabled,
      graphApiVersion: updated.graphApiVersion,
    },
    req,
  });

  return updated;
}

export async function listRecentWebhookEvents(limit = 30) {
  return db
    .select({
      id: whatsappWebhookEvents.id,
      dedupeKey: whatsappWebhookEvents.dedupeKey,
      eventType: whatsappWebhookEvents.eventType,
      waObjectId: whatsappWebhookEvents.waObjectId,
      phoneNumberId: whatsappWebhookEvents.phoneNumberId,
      signatureValid: whatsappWebhookEvents.signatureValid,
      processed: whatsappWebhookEvents.processed,
      processingError: whatsappWebhookEvents.processingError,
      receivedAt: whatsappWebhookEvents.receivedAt,
      processedAt: whatsappWebhookEvents.processedAt,
    })
    .from(whatsappWebhookEvents)
    .orderBy(desc(whatsappWebhookEvents.receivedAt))
    .limit(Math.min(100, Math.max(1, limit)));
}

export async function getWhatsAppSummaryStats() {
  const [counts] = await db
    .select({
      totalConversations: sql<number>`count(*)::int`,
      openConversations: sql<number>`count(*) filter (where ${whatsappConversations.status} = 'OPEN')::int`,
      unreadMessages: sql<number>`coalesce(sum(${whatsappConversations.unreadCount}), 0)::int`,
    })
    .from(whatsappConversations);
  return {
    totalConversations: counts?.totalConversations ?? 0,
    openConversations: counts?.openConversations ?? 0,
    unreadMessages: counts?.unreadMessages ?? 0,
  };
}
