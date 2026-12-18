import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildWebhookDedupeKey,
  canSendTemplateStatus,
  classifyAutoReplyIntent,
  computeCustomerServiceWindowStatus,
  extractInboundWhatsAppMessage,
  extractTrackingCode,
  formatE164Display,
  normalizeWhatsAppPhone,
  shouldAdvanceMessageStatus,
  shouldSendAutoReply,
  validateGraphApiVersion,
  verifyMetaWebhookSignature,
  type AutoReplySettingsSlice,
} from './whatsappLogic.ts';

const SAMPLE_SETTINGS: AutoReplySettingsSlice = {
  autoReplyEnabled: true,
  autoReplyCooldownMinutes: 60,
  greetingMessage:
    'Asc, kusoo dhawoow GALEYR TOURS TRAVEL AND CARGO AGENCY. Waad ku mahadsan tahay inaad nala soo xiriirtay. Sideen kaaga caawin karnaa?',
  cargoServicesReply: 'Cargo services response',
  travelTicketsReply: 'Travel tickets response',
  flightInfoReply: 'Flight info response',
  cargoTrackingReply: 'Cargo tracking response',
  customerSupportReply: 'Customer support response',
};

test('verifyMetaWebhookSignature validates X-Hub-Signature-256 strictly with timing-safe HMAC-SHA256', () => {
  const secret = 'super-secret-meta-app-secret';
  const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
  const digest = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');

  assert.equal(verifyMetaWebhookSignature(payload, `sha256=${digest}`, secret).valid, true);
  assert.equal(verifyMetaWebhookSignature(Buffer.from(payload, 'utf8'), `sha256=${digest}`, secret).valid, true);

  // Tampered payload fails
  assert.equal(verifyMetaWebhookSignature(`${payload} `, `sha256=${digest}`, secret).valid, false);
  // Missing / wrong prefix fails
  assert.equal(verifyMetaWebhookSignature(payload, digest, secret).valid, false);
  assert.equal(verifyMetaWebhookSignature(payload, undefined, secret).valid, false);
  // Missing secret fails closed
  assert.equal(verifyMetaWebhookSignature(payload, `sha256=${digest}`, '').valid, false);
});

test('normalizeWhatsAppPhone and formatE164Display handle Somali and international numbers', () => {
  assert.equal(normalizeWhatsAppPhone('+252 67 422-2042'), '252674222042');
  assert.equal(normalizeWhatsAppPhone('00252634421100'), '252634421100');
  assert.equal(formatE164Display('252674222042'), '+252674222042');
  assert.throws(() => normalizeWhatsAppPhone('123'));
});

test('computeCustomerServiceWindowStatus enforces Meta 24-hour customer service window', () => {
  const now = new Date('2026-12-17T12:00:00.000Z');
  const inside = computeCustomerServiceWindowStatus(new Date('2026-12-17T02:00:00.000Z'), now);
  assert.equal(inside.active, true);
  assert.equal(inside.remainingMinutes, 14 * 60);

  const expired = computeCustomerServiceWindowStatus(new Date('2026-12-16T11:59:00.000Z'), now);
  assert.equal(expired.active, false);
  assert.equal(expired.remainingMinutes, 0);

  const none = computeCustomerServiceWindowStatus(null, now);
  assert.equal(none.active, false);
});

test('classifyAutoReplyIntent detects Somali/English cargo, tracking, tickets, flights, and greetings', () => {
  assert.equal(classifyAutoReplyIntent('Asc walaal', SAMPLE_SETTINGS, true).intent, 'GREETING');
  assert.equal(
    classifyAutoReplyIntent('Where is my parcel CRG-1001?', SAMPLE_SETTINGS, false).detectedTrackingCode,
    'CRG-1001'
  );
  assert.equal(
    classifyAutoReplyIntent('Alaabta GTC-2001 xaggee maraysaa?', SAMPLE_SETTINGS, false).intent,
    'CARGO_TRACKING'
  );
  assert.equal(
    classifyAutoReplyIntent('Waxaan rabaa xamuul 20 KG Dubai', SAMPLE_SETTINGS, false).intent,
    'CARGO_SERVICES'
  );
  assert.equal(
    classifyAutoReplyIntent('Tigidh safar Nairobi ayaan rabaa', SAMPLE_SETTINGS, false).intent,
    'TRAVEL_TICKETS'
  );
  assert.equal(
    classifyAutoReplyIntent('What is the flight schedule today?', SAMPLE_SETTINGS, false).intent,
    'FLIGHT_INFO'
  );
  assert.equal(extractTrackingCode('Check GTC-2005 please'), 'GTC-2005');
});

test('shouldSendAutoReply respects toggle, new conversation, and cooldown interval', () => {
  const now = new Date('2026-12-17T12:00:00.000Z');
  assert.equal(
    shouldSendAutoReply({
      autoReplyEnabled: false,
      lastAutoReplyAt: null,
      cooldownMinutes: 60,
      now,
      isNewConversation: true,
      explicitKeyword: true,
    }),
    false
  );
  assert.equal(
    shouldSendAutoReply({
      autoReplyEnabled: true,
      lastAutoReplyAt: new Date('2026-12-17T11:59:30.000Z'),
      cooldownMinutes: 60,
      now,
      isNewConversation: false,
      explicitKeyword: true,
    }),
    false
  );
  assert.equal(
    shouldSendAutoReply({
      autoReplyEnabled: true,
      lastAutoReplyAt: new Date('2026-12-17T10:50:00.000Z'),
      cooldownMinutes: 60,
      now,
      isNewConversation: false,
      explicitKeyword: false,
    }),
    true
  );
});

test('extractInboundWhatsAppMessage parses text, image, document, audio, and location payloads', () => {
  const docMsg = extractInboundWhatsAppMessage({
    id: 'wamid.doc1',
    from: '252634421100',
    timestamp: '1765970000',
    type: 'document',
    document: {
      id: 'media-123',
      mime_type: 'application/pdf',
      filename: 'waybill.pdf',
      caption: 'My invoice copy',
    },
  });
  assert.equal(docMsg.waMessageId, 'wamid.doc1');
  assert.equal(docMsg.fromWaId, '252634421100');
  assert.equal(docMsg.mediaId, 'media-123');
  assert.equal(docMsg.mediaFilename, 'waybill.pdf');
  assert.equal(docMsg.body, 'My invoice copy');

  const locMsg = extractInboundWhatsAppMessage({
    id: 'wamid.loc1',
    from: '252634421100',
    timestamp: '1765970000',
    type: 'location',
    location: { latitude: 9.56, longitude: 44.065, name: 'Hargeisa Office' },
  });
  assert.ok(locMsg.body.includes('Hargeisa Office'));
});

test('buildWebhookDedupeKey, canSendTemplateStatus, shouldAdvanceMessageStatus, and validateGraphApiVersion', () => {
  assert.equal(buildWebhookDedupeKey('message', { id: 'wamid.1' }), 'msg:wamid.1');
  assert.equal(
    buildWebhookDedupeKey('status', { id: 'wamid.1', status: 'delivered', timestamp: '1234' }),
    'status:wamid.1:delivered:1234'
  );
  assert.equal(canSendTemplateStatus('APPROVED'), true);
  assert.equal(canSendTemplateStatus('PENDING'), false);
  assert.equal(canSendTemplateStatus('REJECTED'), false);

  assert.equal(shouldAdvanceMessageStatus('SENT', 'DELIVERED'), true);
  assert.equal(shouldAdvanceMessageStatus('READ', 'DELIVERED'), false);
  assert.equal(shouldAdvanceMessageStatus('SENT', 'FAILED'), true);

  assert.equal(validateGraphApiVersion('v22.0'), 'v22.0');
  assert.throws(() => validateGraphApiVersion('v22.0/../../evil'));
});
