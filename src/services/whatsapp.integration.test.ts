import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  branches,
  roles,
  users,
  whatsappConversations,
  whatsappMessages,
  whatsappMessageStatuses,
  whatsappTemplates,
  whatsappWebhookEvents,
} from '../db/schema.ts';
import { ensurePhase1Seeded } from '../db/seed.ts';
import type { AuthContextUser } from '../middleware/auth.middleware.ts';
import { whatsappApiRouter, whatsappWebhookRouter } from '../routes/whatsapp.routes.ts';
import {
  getWhatsAppSettingsRow,
  sendWhatsAppMessageFromDashboard,
  sendWhatsAppTemplateMessage,
  updateWhatsAppAdminSettings,
} from './whatsapp.service.ts';

test('WhatsApp Cloud API webhook verification, HMAC signature, deduplication, status tracking, and 24h/template enforcement', async () => {
  await ensurePhase1Seeded();

  const suffix = String(Date.now()).slice(-6);
  const testWaId = `2526399${suffix}`;
  const testMsgId = `wamid.test.${suffix}.1`;
  const testDocMsgId = `wamid.test.${suffix}.2`;
  const testOutboundWaId = `wamid.out.${suffix}.1`;
  const testTemplateName = `test_tpl_${suffix}`;

  const prevVerify = process.env.WHATSAPP_VERIFY_TOKEN;
  const prevSecret = process.env.META_APP_SECRET;
  const prevToken = process.env.WHATSAPP_ACCESS_TOKEN;

  const verifyToken = `galeyr_verify_${suffix}`;
  const appSecret = `galeyr_meta_secret_${suffix}_123456`;
  process.env.WHATSAPP_VERIFY_TOKEN = verifyToken;
  process.env.META_APP_SECRET = appSecret;
  delete process.env.WHATSAPP_ACCESS_TOKEN;

  const [superRole] = await db.select().from(roles).where(eq(roles.slug, 'super_admin')).limit(1);
  const [empRole] = await db.select().from(roles).where(eq(roles.slug, 'employee')).limit(1);
  const [mainBranch] = await db.select().from(branches).where(eq(branches.isMain, true)).limit(1);
  assert.ok(superRole && empRole && mainBranch);

  const [adminUser] = await db
    .insert(users)
    .values({
      uid: `wa-admin-${suffix}`,
      employeeCode: `WAADM-${suffix}`,
      fullName: `WA Admin ${suffix}`,
      email: `wa-admin-${suffix}@galeyr.test`,
      roleId: superRole.id,
      branchId: mainBranch.id,
      hasAllBranches: true,
      status: 'ACTIVE',
    })
    .returning();

  const adminActor: AuthContextUser = {
    id: adminUser.id,
    uid: adminUser.uid!,
    employeeCode: adminUser.employeeCode,
    fullName: adminUser.fullName,
    email: adminUser.email,
    phone: '',
    roleId: superRole.id,
    roleName: superRole.name,
    roleSlug: 'super_admin',
    branchId: mainBranch.id,
    branchName: mainBranch.name,
    hasAllBranches: true,
    status: 'ACTIVE',
    mfaEnabled: false,
    permissions: ['whatsapp.view', 'whatsapp.send', 'whatsapp.manage'],
    sessionId: 1,
    tokenHash: 'test-hash',
  };

  const agentActor: AuthContextUser = {
    ...adminActor,
    roleId: empRole.id,
    roleName: empRole.name,
    roleSlug: 'employee',
    hasAllBranches: false,
    permissions: ['whatsapp.view', 'whatsapp.send'],
  };

  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(whatsappWebhookRouter);
  app.use('/api', whatsappApiRouter);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Unauthenticated dashboard API fails closed (401)
    const unauthRes = await fetch(`${baseUrl}/api/whatsapp/conversations`);
    assert.equal(unauthRes.status, 401);

    // 2. GET /webhook/whatsapp verification challenge
    const verifyOk = await fetch(
      `${baseUrl}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(verifyToken)}&hub.challenge=CHALLENGE_9988`
    );
    assert.equal(verifyOk.status, 200);
    assert.equal(await verifyOk.text(), 'CHALLENGE_9988');

    const verifyBad = await fetch(
      `${baseUrl}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=CHALLENGE_9988`
    );
    assert.equal(verifyBad.status, 403);

    // 3. POST /webhook/whatsapp rejects missing/invalid signature
    const webhookBody = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA_1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '252674222042',
                  phone_number_id: '1503235312875389',
                },
                contacts: [{ profile: { name: `Customer ${suffix}` }, wa_id: testWaId }],
                messages: [
                  {
                    from: testWaId,
                    id: testMsgId,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: 'Asc, waxaan rabaa inaan ogaado CRG-1001' },
                  },
                  {
                    from: testWaId,
                    id: testDocMsgId,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'document',
                    document: {
                      id: `media_${suffix}`,
                      mime_type: 'application/pdf',
                      filename: 'passport.pdf',
                      caption: 'Travel document',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const rawStr = JSON.stringify(webhookBody);

    const unsignedRes = await fetch(`${baseUrl}/webhook/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawStr,
    });
    assert.equal(unsignedRes.status, 401);

    // 4. Signed POST /webhook/whatsapp processes inbound messages and deduplicates replays
    const sigHex = crypto.createHmac('sha256', appSecret).update(rawStr, 'utf8').digest('hex');
    const signedRes = await fetch(`${baseUrl}/webhook/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': `sha256=${sigHex}`,
      },
      body: rawStr,
    });
    assert.equal(signedRes.status, 200);
    const signedJson = (await signedRes.json()) as {
      processedMessages: number;
      skippedDuplicates: number;
    };
    assert.equal(signedJson.processedMessages, 2);
    assert.equal(signedJson.skippedDuplicates, 0);

    // Replay same webhook -> skippedDuplicates === 2
    const replayRes = await fetch(`${baseUrl}/webhook/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': `sha256=${sigHex}`,
      },
      body: rawStr,
    });
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as {
      processedMessages: number;
      skippedDuplicates: number;
    };
    assert.equal(replayJson.processedMessages, 0);
    assert.equal(replayJson.skippedDuplicates, 2);

    // Verify conversation + messages stored
    const [conv] = await db
      .select()
      .from(whatsappConversations)
      .where(eq(whatsappConversations.waId, testWaId))
      .limit(1);
    assert.ok(conv);
    assert.equal(conv.unreadCount, 2);

    // 5. Webhook status tracking: create an outbound message and apply read then out-of-order sent
    await db.insert(whatsappMessages).values({
      conversationId: conv.id,
      waMessageId: testOutboundWaId,
      direction: 'OUTBOUND',
      messageType: 'text',
      body: 'Your parcel is ready for collection.',
      status: 'SENT',
      sentByUserId: adminUser.id,
      sentByName: adminUser.fullName,
    });

    const statusPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA_1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: '1503235312875389' },
                statuses: [
                  {
                    id: testOutboundWaId,
                    status: 'read',
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    recipient_id: testWaId,
                  },
                  {
                    id: testOutboundWaId,
                    status: 'delivered',
                    timestamp: String(Math.floor(Date.now() / 1000) + 1),
                    recipient_id: testWaId,
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const statusSig = crypto
      .createHmac('sha256', appSecret)
      .update(statusPayload, 'utf8')
      .digest('hex');
    const statusRes = await fetch(`${baseUrl}/webhook/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': `sha256=${statusSig}`,
      },
      body: statusPayload,
    });
    assert.equal(statusRes.status, 200);

    const [outMsg] = await db
      .select()
      .from(whatsappMessages)
      .where(eq(whatsappMessages.waMessageId, testOutboundWaId))
      .limit(1);
    assert.equal(outMsg.status, 'READ');

    // 6. Enforce 24-hour customer service window on expired conversation
    const [expiredConv] = await db
      .insert(whatsappConversations)
      .values({
        waId: `2526388${suffix}`,
        phoneNumber: `+2526388${suffix}`,
        customerName: 'Expired Window Customer',
        lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      })
      .returning();

    await assert.rejects(
      () =>
        sendWhatsAppMessageFromDashboard(
          agentActor,
          { conversationId: expiredConv.id, messageType: 'text', text: 'Hello' },
          {} as express.Request
        ),
      /24-hour customer service window/i
    );

    // 7. Enforce Meta template approval before dispatch
    const [pendingTpl] = await db
      .insert(whatsappTemplates)
      .values({
        name: testTemplateName,
        language: 'en_US',
        category: 'UTILITY',
        status: 'PENDING',
        bodyText: 'Test body',
      })
      .returning();

    await assert.rejects(
      () =>
        sendWhatsAppTemplateMessage(
          adminActor,
          { conversationId: expiredConv.id, templateId: pendingTpl.id },
          {} as express.Request
        ),
      /cannot be sent until Meta confirms APPROVED/i
    );

    // 8. Admin settings update persists cleanly (use live version for idempotent reruns)
    const currentSettings = await getWhatsAppSettingsRow();
    const updatedSettings = await updateWhatsAppAdminSettings(
      adminActor,
      {
        businessName: 'GALEYR TOURS TRAVEL AND CARGO AGENCY',
        businessPhoneNumber: '+252674222042',
        defaultPhoneNumberId: '1503235312875389',
        graphApiVersion: 'v22.0',
        autoReplyEnabled: true,
        autoReplyCooldownMinutes: 60,
        autoSendReadReceipts: true,
        greetingMessage:
          'Asc, kusoo dhawoow GALEYR TOURS TRAVEL AND CARGO AGENCY. Waad ku mahadsan tahay inaad nala soo xiriirtay. Sideen kaaga caawin karnaa?',
        cargoServicesReply: currentSettings.cargoServicesReply,
        travelTicketsReply: currentSettings.travelTicketsReply,
        flightInfoReply: currentSettings.flightInfoReply,
        cargoTrackingReply: currentSettings.cargoTrackingReply,
        customerSupportReply: currentSettings.customerSupportReply,
        version: currentSettings.version,
      },
      { headers: { 'user-agent': 'whatsapp-integration-test' }, ip: '127.0.0.1' } as unknown as express.Request
    );
    assert.equal(updatedSettings.businessPhoneNumber, '+252674222042');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevVerify === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN;
    else process.env.WHATSAPP_VERIFY_TOKEN = prevVerify;
    if (prevSecret === undefined) delete process.env.META_APP_SECRET;
    else process.env.META_APP_SECRET = prevSecret;
    if (prevToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = prevToken;

    await db
      .delete(whatsappMessageStatuses)
      .where(eq(whatsappMessageStatuses.waMessageId, testOutboundWaId));
    await db
      .delete(whatsappWebhookEvents)
      .where(
        inArray(whatsappWebhookEvents.waObjectId, [testMsgId, testDocMsgId, testOutboundWaId])
      );
    await db
      .delete(whatsappConversations)
      .where(inArray(whatsappConversations.waId, [testWaId, `2526388${suffix}`]));
    await db.delete(whatsappTemplates).where(eq(whatsappTemplates.name, testTemplateName));
    await db.delete(users).where(eq(users.id, adminUser.id));
  }
});
