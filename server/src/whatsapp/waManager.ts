import fs from 'node:fs';
import path from 'node:path';
import baileys, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';

const makeWASocket = (baileys as unknown as { default?: typeof baileys }).default || baileys;
import pino from 'pino';
import QRCode from 'qrcode';
import { db, getSetting, WA_AUTH_DIR } from '../db/database.js';
import { generateAIReply, translateText } from '../ai/aiService.js';

export interface WAAccountRow {
  id: number;
  name: string;
  phone: string;
  mode: 'baileys' | 'demo';
  status: string;
  ai_auto_reply: number;
  ai_persona_id: number | null;
}

export interface WAContactRow {
  id: number;
  wa_account_id: number;
  jid: string;
  phone: string;
  name: string;
  tag: string;
  language: string;
  assigned_agent_id: number | null;
  ai_enabled: number;
  unread_count: number;
  last_message: string;
  last_message_at: string;
}

type BroadcastFn = (event: string, payload: unknown, opts?: { contactId?: number }) => void;

class WhatsAppManager {
  private sockets = new Map<number, WASocket>();
  private qrCodes = new Map<number, string>();
  private reconnectTimers = new Map<number, NodeJS.Timeout>();
  private broadcast: BroadcastFn = () => {};

  setBroadcaster(fn: BroadcastFn): void {
    this.broadcast = fn;
  }

  private clearReconnectTimer(accountId: number): void {
    const timer = this.reconnectTimers.get(accountId);
    if (timer) {
      clearTimeout(timer);
      this.reconnectTimers.delete(accountId);
    }
  }

  getQRCode(accountId: number): string | null {
    return this.qrCodes.get(accountId) || null;
  }

  async connectAccount(accountId: number): Promise<{ status: string; qr?: string }> {
    const account = db.prepare('SELECT * FROM wa_accounts WHERE id = ?').get(accountId) as WAAccountRow | undefined;
    if (!account) throw new Error(`找不到 WhatsApp 账号 #${accountId}`);

    if (account.mode === 'demo') {
      db.prepare('UPDATE wa_accounts SET status = ? WHERE id = ?').run('connected', accountId);
      this.broadcast('wa:status', { accountId, status: 'connected' });
      return { status: 'connected' };
    }

    // 清理旧定时器与旧连接
    this.clearReconnectTimer(accountId);
    const existing = this.sockets.get(accountId);
    if (existing) {
      this.sockets.delete(accountId);
      try {
        existing.ws?.on?.('error', () => {});
        existing.end(undefined);
      } catch {
        // ignore
      }
    }

    const authPath = path.join(WA_AUTH_DIR, `account_${accountId}`);
    fs.mkdirSync(authPath, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(authPath);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 1015901307] as [number, number, number] }));

    const sock: WASocket = (makeWASocket as unknown as (cfg: Record<string, unknown>) => WASocket)({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['TradeSocialRPA', 'Chrome', '128.0.0'],
      syncFullHistory: false,
    });

    this.sockets.set(accountId, sock);
    // 防止 WebSocket 在建连前关闭抛出未捕获 error 导致进程退出
    sock.ws?.on?.('error', (err: unknown) => {
      console.warn(`[WA #${accountId}] WebSocket 错误:`, err instanceof Error ? err.message : err);
    });
    db.prepare('UPDATE wa_accounts SET status = ? WHERE id = ?').run('connecting', accountId);
    this.broadcast('wa:status', { accountId, status: 'connecting' });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        const dataUrl = await QRCode.toDataURL(qr);
        this.qrCodes.set(accountId, dataUrl);
        db.prepare('UPDATE wa_accounts SET status = ? WHERE id = ?').run('qr', accountId);
        this.broadcast('wa:qr', { accountId, qr: dataUrl });
      }

      if (connection === 'open') {
        this.qrCodes.delete(accountId);
        const mePhone = sock.user?.id ? `+${sock.user.id.split(':')[0].split('@')[0]}` : account.phone;
        db.prepare('UPDATE wa_accounts SET status = ?, phone = ? WHERE id = ?').run('connected', mePhone, accountId);
        this.broadcast('wa:status', { accountId, status: 'connected', phone: mePhone });
      }

      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        // 仅在非登出且非扫码超时(408/515除外)时尝试重连
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut && statusCode !== DisconnectReason.timedOut;
        this.sockets.delete(accountId);
        this.qrCodes.delete(accountId);
        db.prepare('UPDATE wa_accounts SET status = ? WHERE id = ?').run('disconnected', accountId);
        this.broadcast('wa:status', { accountId, status: 'disconnected' });

        if (shouldReconnect) {
          this.clearReconnectTimer(accountId);
          const timer = setTimeout(() => {
            this.reconnectTimers.delete(accountId);
            this.connectAccount(accountId).catch(() => {});
          }, 5000);
          this.reconnectTimers.set(accountId, timer);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const msg of messages) {
        if (!msg.message || msg.key.fromMe) continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') continue;

        const text =
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          msg.message.imageMessage?.caption ||
          '[多媒体消息]';

        const phone = `+${jid.split('@')[0]}`;
        const pushName = msg.pushName || phone;

        await this.handleIncomingMessage({
          waAccountId: accountId,
          jid,
          phone,
          senderName: pushName,
          content: text,
        });
      }
    });

    return { status: 'connecting', qr: this.qrCodes.get(accountId) };
  }

  async disconnectAccount(accountId: number): Promise<void> {
    this.clearReconnectTimer(accountId);
    const sock = this.sockets.get(accountId);
    if (sock) {
      this.sockets.delete(accountId);
      try {
        sock.ws?.on?.('error', () => {});
        sock.end(undefined);
      } catch {
        // ignore
      }
    }
    this.qrCodes.delete(accountId);
    db.prepare('UPDATE wa_accounts SET status = ? WHERE id = ?').run('disconnected', accountId);
    this.broadcast('wa:status', { accountId, status: 'disconnected' });
  }

  /**
   * 统一处理收到客户消息（真实 Baileys 或 演示模拟消息共用此流程）
   */
  async handleIncomingMessage(params: {
    waAccountId: number;
    jid: string;
    phone: string;
    senderName: string;
    content: string;
  }): Promise<{ contactId: number; messageId: number }> {
    let contact = db
      .prepare('SELECT * FROM wa_contacts WHERE wa_account_id = ? AND jid = ?')
      .get(params.waAccountId, params.jid) as WAContactRow | undefined;

    if (!contact) {
      const cid = Number(
        db
          .prepare(
            "INSERT INTO wa_contacts (wa_account_id, jid, phone, name, unread_count, last_message, last_message_at) VALUES (?, ?, ?, ?, 1, ?, datetime('now'))"
          )
          .run(params.waAccountId, params.jid, params.phone, params.senderName, params.content).lastInsertRowid
      );
      contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(cid) as unknown as WAContactRow;
    } else {
      db.prepare(
        "UPDATE wa_contacts SET unread_count = unread_count + 1, last_message = ?, last_message_at = datetime('now') WHERE id = ?"
      ).run(params.content, contact.id);
    }

    const autoTranslate = getSetting('auto_translate_enabled', 'true') === 'true';
    const translated = autoTranslate ? await translateText(params.content, 'zh') : '';

    const msgId = Number(
      db
        .prepare(
          "INSERT INTO wa_messages (contact_id, direction, content, translated_content, sender_type, operator_name) VALUES (?, 'in', ?, ?, 'customer', ?)"
        )
        .run(contact.id, params.content, translated, params.senderName).lastInsertRowid
    );

    const savedMsg = db.prepare('SELECT * FROM wa_messages WHERE id = ?').get(msgId);
    this.broadcast('wa:message', { contactId: contact.id, message: savedMsg }, { contactId: contact.id });

    // 检查是否触发 AI 自动接管
    const account = db.prepare('SELECT * FROM wa_accounts WHERE id = ?').get(params.waAccountId) as WAAccountRow | undefined;
    if (account && account.ai_auto_reply === 1 && contact.ai_enabled === 1) {
      const history = db
        .prepare('SELECT direction, content FROM wa_messages WHERE contact_id = ? ORDER BY id DESC LIMIT 10')
        .all(contact.id) as Array<{ direction: 'in' | 'out'; content: string }>;

      const aiReply = await generateAIReply({
        personaId: account.ai_persona_id,
        history: history.reverse(),
        incomingMessage: params.content,
        targetLang: contact.language || 'en',
      });

      await this.sendMessage({
        contactId: contact.id,
        content: aiReply,
        senderType: 'ai',
        operatorName: 'AI 客服自动接管',
        autoTranslateOut: false,
      });
    }

    return { contactId: contact.id, messageId: msgId };
  }

  async sendMessage(params: {
    contactId: number;
    content: string;
    senderType: 'human' | 'ai';
    operatorName: string;
    autoTranslateOut?: boolean;
  }): Promise<unknown> {
    const contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(params.contactId) as WAContactRow | undefined;
    if (!contact) throw new Error(`找不到会话 #${params.contactId}`);

    const account = db.prepare('SELECT * FROM wa_accounts WHERE id = ?').get(contact.wa_account_id) as WAAccountRow | undefined;
    if (!account) throw new Error('所属 WhatsApp 账号不存在');

    let outgoingText = params.content;
    let translatedDisplay = '';

    // 客服打中文自动翻译成客户语种发送
    if (params.autoTranslateOut && contact.language && contact.language !== 'zh') {
      outgoingText = await translateText(params.content, contact.language);
      translatedDisplay = `原文: ${params.content}`;
    } else if (params.senderType === 'ai') {
      translatedDisplay = await translateText(params.content, 'zh').catch(() => '');
    }

    if (account.mode === 'baileys') {
      const sock = this.sockets.get(account.id);
      if (!sock) {
        throw new Error('该 WhatsApp 账号当前未连接，请先扫码连接');
      }
      await sock.sendMessage(contact.jid, { text: outgoingText });
    }

    const msgId = Number(
      db
        .prepare(
          "INSERT INTO wa_messages (contact_id, direction, content, translated_content, sender_type, operator_name) VALUES (?, 'out', ?, ?, ?, ?)"
        )
        .run(contact.id, outgoingText, translatedDisplay, params.senderType, params.operatorName).lastInsertRowid
    );

    db.prepare("UPDATE wa_contacts SET last_message = ?, last_message_at = datetime('now'), unread_count = 0 WHERE id = ?").run(
      outgoingText,
      contact.id
    );

    const savedMsg = db.prepare('SELECT * FROM wa_messages WHERE id = ?').get(msgId);
    this.broadcast('wa:message', { contactId: contact.id, message: savedMsg }, { contactId: contact.id });
    return savedMsg;
  }
}

export const waManager = new WhatsAppManager();
