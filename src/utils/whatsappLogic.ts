import crypto from 'node:crypto';

export const WHATSAPP_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type AutoReplyIntent =
  | 'GREETING'
  | 'CARGO_TRACKING'
  | 'CARGO_SERVICES'
  | 'TRAVEL_TICKETS'
  | 'FLIGHT_INFO'
  | 'CUSTOMER_SUPPORT';

export interface AutoReplySettingsSlice {
  autoReplyEnabled: boolean;
  autoReplyCooldownMinutes: number;
  greetingMessage: string;
  cargoServicesReply: string;
  travelTicketsReply: string;
  flightInfoReply: string;
  cargoTrackingReply: string;
  customerSupportReply: string;
}

export interface ExtractedInboundMessage {
  waMessageId: string;
  fromWaId: string;
  messageType: string;
  body: string;
  mediaId: string;
  mediaMimeType: string;
  mediaFilename: string;
  caption: string;
  waTimestamp: Date;
}

/**
 * Validates Meta X-Hub-Signature-256 header against raw request payload bytes using HMAC-SHA256
 * and constant-time buffer comparison.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): { valid: boolean; reason?: string } {
  const secret = (appSecret || '').trim();
  if (!secret) {
    return { valid: false, reason: 'META_APP_SECRET is not configured on the server.' };
  }
  const header = (signatureHeader || '').trim();
  if (!header.startsWith('sha256=')) {
    return { valid: false, reason: 'Missing or malformed X-Hub-Signature-256 header.' };
  }
  const providedHex = header.slice('sha256='.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { valid: false, reason: 'Invalid SHA-256 signature digest format.' };
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody)
    .digest('hex');

  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'Signature length mismatch.' };
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'Webhook HMAC signature verification failed.' };
  }
  return { valid: true };
}

/**
 * Normalizes a phone number into Meta's E.164 digits-only wa_id format (7-15 digits).
 */
export function normalizeWhatsAppPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '').replace(/^00+/, '');
  if (!/^[1-9]\d{6,14}$/.test(digits)) {
    throw new Error('Phone number must be a valid international number with country code (7–15 digits).');
  }
  return digits;
}

export function formatE164Display(waIdOrPhone: string): string {
  const digits = waIdOrPhone.replace(/\D/g, '');
  return digits ? `+${digits}` : waIdOrPhone;
}

export function validateGraphApiVersion(version: string): string {
  const v = version.trim();
  if (!/^v\d{2}\.0$/.test(v)) {
    throw new Error('Graph API version must follow Meta format (e.g. v22.0).');
  }
  return v;
}

/**
 * Checks whether the conversation is within Meta's 24-hour customer service window
 * following the customer's most recent inbound message.
 */
export function computeCustomerServiceWindowStatus(
  lastInboundAt: Date | string | null | undefined,
  now: Date = new Date()
): { active: boolean; expiresAt: string | null; remainingMinutes: number } {
  if (!lastInboundAt) {
    return { active: false, expiresAt: null, remainingMinutes: 0 };
  }
  const inboundDate = lastInboundAt instanceof Date ? lastInboundAt : new Date(lastInboundAt);
  if (Number.isNaN(inboundDate.getTime())) {
    return { active: false, expiresAt: null, remainingMinutes: 0 };
  }
  const expiresMs = inboundDate.getTime() + WHATSAPP_SERVICE_WINDOW_MS;
  const remainingMs = expiresMs - now.getTime();
  if (remainingMs <= 0) {
    return {
      active: false,
      expiresAt: new Date(expiresMs).toISOString(),
      remainingMinutes: 0,
    };
  }
  return {
    active: true,
    expiresAt: new Date(expiresMs).toISOString(),
    remainingMinutes: Math.ceil(remainingMs / 60_000),
  };
}

export function canSendTemplateStatus(status: string): boolean {
  return status.trim().toUpperCase() === 'APPROVED';
}

const META_STATUS_RANK: Record<string, number> = {
  RECEIVED: 0,
  QUEUED: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  FAILED: 5,
};

export function shouldAdvanceMessageStatus(currentStatus: string, nextStatus: string): boolean {
  const cur = currentStatus.trim().toUpperCase();
  const nxt = nextStatus.trim().toUpperCase();
  if (nxt === 'FAILED') return true;
  if (cur === 'FAILED') return false;
  return (META_STATUS_RANK[nxt] ?? 0) >= (META_STATUS_RANK[cur] ?? 0);
}

/**
 * Extracts a tracking number like CRG-1001 or GTC-2001 from customer text if present.
 */
export function extractTrackingCode(text: string): string | null {
  const match = text.match(/\b((?:CRG|GTC|CGO)-[A-Z0-9-]{2,20})\b/i);
  return match ? match[1].toUpperCase() : null;
}

/**
 * Classifies customer inquiry into Somali/English GALEYR service categories
 * and selects the matching configurable response.
 */
export function classifyAutoReplyIntent(
  messageText: string,
  settings: AutoReplySettingsSlice,
  isNewConversation: boolean
): {
  intent: AutoReplyIntent;
  replyText: string;
  explicitKeyword: boolean;
  detectedTrackingCode: string | null;
} {
  const raw = messageText.trim();
  const lower = raw.toLowerCase();
  const detectedTrackingCode = extractTrackingCode(raw);

  if (
    detectedTrackingCode ||
    /\b(track|tracking|where is|status|alaabta|xaggee|meesha|maraysaa|lambarka)\b/i.test(lower)
  ) {
    return {
      intent: 'CARGO_TRACKING',
      replyText: settings.cargoTrackingReply,
      explicitKeyword: true,
      detectedTrackingCode,
    };
  }

  if (
    /\b(cargo|xamuul|xamuulka|alaab|diris|baakad|parcel|shipping|weight|kg|kilo|rate|qiime|qiimaha)\b/i.test(
      lower
    )
  ) {
    return {
      intent: 'CARGO_SERVICES',
      replyText: settings.cargoServicesReply,
      explicitKeyword: true,
      detectedTrackingCode: null,
    };
  }

  if (
    /\b(ticket|tickets|tigidh|tigidhada|book|booking|safar|travel|visa|fiiso|passport)\b/i.test(
      lower
    )
  ) {
    return {
      intent: 'TRAVEL_TICKETS',
      replyText: settings.travelTicketsReply,
      explicitKeyword: true,
      detectedTrackingCode: null,
    };
  }

  if (
    /\b(flight|flights|duulimaad|duulimaadka|airline|schedule|jadwal|diyaarad|departure|arrival)\b/i.test(
      lower
    )
  ) {
    return {
      intent: 'FLIGHT_INFO',
      replyText: settings.flightInfoReply,
      explicitKeyword: true,
      detectedTrackingCode: null,
    };
  }

  if (
    isNewConversation ||
    /^(asc|assalamu|asalamu|salaam|salam|hi|hello|hey|subax|galab|habeen)\b/i.test(lower)
  ) {
    return {
      intent: 'GREETING',
      replyText: settings.greetingMessage,
      explicitKeyword: false,
      detectedTrackingCode: null,
    };
  }

  return {
    intent: 'CUSTOMER_SUPPORT',
    replyText: settings.customerSupportReply,
    explicitKeyword: true,
    detectedTrackingCode: null,
  };
}

export function shouldSendAutoReply(params: {
  autoReplyEnabled: boolean;
  lastAutoReplyAt: Date | null | undefined;
  cooldownMinutes: number;
  now: Date;
  isNewConversation: boolean;
  explicitKeyword: boolean;
}): boolean {
  if (!params.autoReplyEnabled) return false;
  if (params.isNewConversation) return true;
  if (!params.lastAutoReplyAt) return true;

  const cooldownMs = Math.max(1, params.cooldownMinutes) * 60_000;
  const elapsedMs = params.now.getTime() - params.lastAutoReplyAt.getTime();
  if (elapsedMs >= cooldownMs) return true;
  // Allow immediate helpful response when customer explicitly queries tracking/cargo/flights after > 2 minutes
  if (params.explicitKeyword && elapsedMs >= 2 * 60_000) return true;
  return false;
}

export function buildWebhookDedupeKey(
  kind: 'message' | 'status',
  item: Record<string, unknown>
): string {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  if (kind === 'message' && id) {
    return `msg:${id}`;
  }
  if (kind === 'status' && id) {
    const status = typeof item.status === 'string' ? item.status.trim().toLowerCase() : 'unknown';
    const ts = typeof item.timestamp === 'string' || typeof item.timestamp === 'number' ? String(item.timestamp) : '';
    return `status:${id}:${status}:${ts}`;
  }
  const digest = crypto.createHash('sha256').update(JSON.stringify(item)).digest('hex');
  return `${kind}:sha256:${digest}`;
}

export function extractInboundWhatsAppMessage(
  msg: Record<string, unknown>
): ExtractedInboundMessage {
  const waMessageId = String(msg.id || '').trim();
  const fromWaId = String(msg.from || '').replace(/\D/g, '');
  const messageType = String(msg.type || 'text').toLowerCase();
  const tsNum = Number(msg.timestamp);
  const waTimestamp =
    Number.isFinite(tsNum) && tsNum > 0 ? new Date(tsNum * 1000) : new Date();

  let body = '';
  let mediaId = '';
  let mediaMimeType = '';
  let mediaFilename = '';
  let caption = '';

  if (messageType === 'text') {
    const textObj = msg.text as { body?: string } | undefined;
    body = String(textObj?.body || '');
  } else if (messageType === 'image' || messageType === 'video' || messageType === 'sticker') {
    const mediaObj = msg[messageType] as { id?: string; mime_type?: string; caption?: string } | undefined;
    mediaId = String(mediaObj?.id || '');
    mediaMimeType = String(mediaObj?.mime_type || '');
    caption = String(mediaObj?.caption || '');
    body = caption || `[${messageType.toUpperCase()}]`;
  } else if (messageType === 'document') {
    const docObj = msg.document as
      | { id?: string; mime_type?: string; filename?: string; caption?: string }
      | undefined;
    mediaId = String(docObj?.id || '');
    mediaMimeType = String(docObj?.mime_type || '');
    mediaFilename = String(docObj?.filename || 'document');
    caption = String(docObj?.caption || '');
    body = caption || `[DOCUMENT: ${mediaFilename}]`;
  } else if (messageType === 'audio' || messageType === 'voice') {
    const audioObj = (msg[messageType] || msg.audio) as { id?: string; mime_type?: string } | undefined;
    mediaId = String(audioObj?.id || '');
    mediaMimeType = String(audioObj?.mime_type || '');
    body = '[AUDIO MESSAGE]';
  } else if (messageType === 'button') {
    const btnObj = msg.button as { text?: string; payload?: string } | undefined;
    body = String(btnObj?.text || btnObj?.payload || '[BUTTON]');
  } else if (messageType === 'interactive') {
    const interObj = msg.interactive as
      | { button_reply?: { title?: string }; list_reply?: { title?: string; description?: string } }
      | undefined;
    body = String(
      interObj?.button_reply?.title ||
        interObj?.list_reply?.title ||
        '[INTERACTIVE REPLY]'
    );
  } else if (messageType === 'location') {
    const locObj = msg.location as { latitude?: number; longitude?: number; name?: string } | undefined;
    body = locObj?.name
      ? `[LOCATION: ${locObj.name} (${locObj.latitude}, ${locObj.longitude})]`
      : `[LOCATION: ${locObj?.latitude ?? ''}, ${locObj?.longitude ?? ''}]`;
  } else if (messageType === 'contacts') {
    const contacts = Array.isArray(msg.contacts) ? msg.contacts : [];
    const first = contacts[0] as { name?: { formatted_name?: string } } | undefined;
    body = `[CONTACT: ${first?.name?.formatted_name || 'Shared Contact'}]`;
  } else if (messageType === 'reaction') {
    const reactObj = msg.reaction as { emoji?: string } | undefined;
    body = `[REACTION: ${reactObj?.emoji || ''}]`;
  } else {
    body = `[${messageType.toUpperCase()}]`;
  }

  return {
    waMessageId,
    fromWaId,
    messageType,
    body,
    mediaId,
    mediaMimeType,
    mediaFilename,
    caption,
    waTimestamp,
  };
}

export const WHATSAPP_ALLOWED_UPLOAD_MIMES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'audio/mpeg',
  'audio/ogg',
  'audio/aac',
  'video/mp4',
]);
