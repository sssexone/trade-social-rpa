import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  db,
  getSetting,
  hashPassword,
  initDatabase,
  PROFILES_DIR,
  setSetting,
  verifyPassword,
} from './db/database.js';
import {
  requireAdmin,
  requireAuth,
  sanitizeContactForUser,
  signToken,
  verifyToken,
  type AuthUser,
} from './middleware/authMask.js';
import { browserManager, type SocialPlatform } from './rpa/browserManager.js';
import { syncSocialAccount } from './rpa/platforms/index.js';
import { waManager, type WAContactRow } from './whatsapp/waManager.js';
import { generateAIReply } from './ai/aiService.js';

initDatabase();

process.on('uncaughtException', (err) => {
  console.error('[TradeSocialRPA] 捕获未处理异常（进程已保护）:', err.message);
});
process.on('unhandledRejection', (reason) => {
  console.error('[TradeSocialRPA] 捕获未处理 Promise 拒绝:', reason);
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

interface ClientMeta {
  ws: WebSocket;
  user: AuthUser;
}

const wsClients = new Set<ClientMeta>();

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const token = url.searchParams.get('token') || '';
  const uid = verifyToken(token);
  if (!uid) {
    ws.close(4001, 'Unauthorized');
    return;
  }
  const user = db
    .prepare('SELECT id, username, display_name, role, status FROM users WHERE id = ?')
    .get(uid) as AuthUser | undefined;
  if (!user || user.status !== 'active') {
    ws.close(4003, 'Forbidden');
    return;
  }

  const meta: ClientMeta = { ws, user };
  wsClients.add(meta);
  ws.on('close', () => wsClients.delete(meta));
});

waManager.setBroadcaster((event, payload, opts) => {
  for (const client of wsClients) {
    if (client.ws.readyState !== 1) continue;
    // 子客服仅接收分配给自己的会话推送
    if (client.user.role === 'agent' && opts?.contactId) {
      const contact = db
        .prepare('SELECT assigned_agent_id FROM wa_contacts WHERE id = ?')
        .get(opts.contactId) as { assigned_agent_id: number | null } | undefined;
      if (!contact || contact.assigned_agent_id !== client.user.id) continue;
    }
    client.ws.send(JSON.stringify({ event, payload }));
  }
});

// ==================== 健康检查与认证 ====================
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: '请输入用户名和密码' });
    return;
  }
  const row = db
    .prepare('SELECT id, username, display_name, password_hash, role, status FROM users WHERE username = ?')
    .get(username.trim()) as (AuthUser & { password_hash: string }) | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: '用户名或密码错误' });
    return;
  }
  if (row.status !== 'active') {
    res.status(403).json({ error: '该账号已被管理员停用' });
    return;
  }

  const token = signToken(row.id);
  res.json({
    token,
    user: {
      id: row.id,
      username: row.username,
      display_name: row.display_name,
      role: row.role,
      status: row.status,
    },
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user, mask_phone_for_agents: getSetting('mask_phone_for_agents', 'true') === 'true' });
});

// ==================== 子客服与团队管理 ====================
app.get('/api/users', requireAuth, requireAdmin, (_req, res) => {
  const rows = db
    .prepare('SELECT id, username, display_name, role, status, created_at FROM users ORDER BY id ASC')
    .all();
  res.json({ users: rows });
});

app.post('/api/users', requireAuth, requireAdmin, (req, res) => {
  const { username, display_name, password } = req.body as {
    username?: string;
    display_name?: string;
    password?: string;
  };
  if (!username || !password) {
    res.status(400).json({ error: '请填写子客服登录名和密码' });
    return;
  }
  try {
    const info = db
      .prepare("INSERT INTO users (username, display_name, password_hash, role, status) VALUES (?, ?, ?, 'agent', 'active')")
      .run(username.trim(), (display_name || username).trim(), hashPassword(password));
    res.json({ id: Number(info.lastInsertRowid) });
  } catch {
    res.status(400).json({ error: '用户名已存在' });
  }
});

app.patch('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { status, display_name, password } = req.body as {
    status?: 'active' | 'disabled';
    display_name?: string;
    password?: string;
  };
  if (status) db.prepare("UPDATE users SET status = ? WHERE id = ? AND role = 'agent'").run(status, id);
  if (display_name) db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(display_name.trim(), id);
  if (password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
  res.json({ ok: true });
});

// ==================== 系统设置 ====================
app.get('/api/settings', requireAuth, requireAdmin, (_req, res) => {
  const rawKey = getSetting('ai_api_key', '');
  res.json({
    ai_base_url: getSetting('ai_base_url', 'https://api.openai.com/v1'),
    ai_api_key_set: Boolean(rawKey),
    ai_api_key_preview: rawKey ? `${rawKey.slice(0, 5)}****${rawKey.slice(-4)}` : '',
    ai_model: getSetting('ai_model', 'gpt-4o-mini'),
    mask_phone_for_agents: getSetting('mask_phone_for_agents', 'true') === 'true',
    auto_translate_enabled: getSetting('auto_translate_enabled', 'true') === 'true',
  });
});

app.put('/api/settings', requireAuth, requireAdmin, (req, res) => {
  const body = req.body as {
    ai_base_url?: string;
    ai_api_key?: string;
    ai_model?: string;
    mask_phone_for_agents?: boolean;
    auto_translate_enabled?: boolean;
  };
  if (typeof body.ai_base_url === 'string') setSetting('ai_base_url', body.ai_base_url.trim());
  if (typeof body.ai_api_key === 'string' && body.ai_api_key.trim() !== '') {
    setSetting('ai_api_key', body.ai_api_key.trim());
  }
  if (typeof body.ai_model === 'string') setSetting('ai_model', body.ai_model.trim());
  if (typeof body.mask_phone_for_agents === 'boolean') {
    setSetting('mask_phone_for_agents', body.mask_phone_for_agents ? 'true' : 'false');
  }
  if (typeof body.auto_translate_enabled === 'boolean') {
    setSetting('auto_translate_enabled', body.auto_translate_enabled ? 'true' : 'false');
  }
  res.json({ ok: true });
});

// ==================== 社媒 RPA 模块 ====================
app.get('/api/social/accounts', requireAuth, requireAdmin, (_req, res) => {
  const runningSet = new Set(browserManager.getRunningIds());
  const rows = db.prepare('SELECT * FROM social_accounts ORDER BY id DESC').all() as Array<Record<string, unknown>>;
  const accounts = rows.map((r) => ({
    ...r,
    browser_running: runningSet.has(Number(r.id)),
  }));
  res.json({ accounts });
});

app.post('/api/social/accounts', requireAuth, requireAdmin, (req, res) => {
  const { platform, account_name, handle, proxy_url } = req.body as {
    platform?: SocialPlatform;
    account_name?: string;
    handle?: string;
    proxy_url?: string;
  };
  if (!platform || !account_name) {
    res.status(400).json({ error: '请选择平台并填写账号名称' });
    return;
  }
  const profileDir = path.join(PROFILES_DIR, `${platform}_${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });

  const info = db
    .prepare(
      "INSERT INTO social_accounts (platform, account_name, handle, proxy_url, profile_dir, status) VALUES (?, ?, ?, ?, ?, 'ready')"
    )
    .run(platform, account_name.trim(), (handle || '').trim(), (proxy_url || '').trim(), profileDir);

  res.json({ id: Number(info.lastInsertRowid) });
});

app.delete('/api/social/accounts/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  await browserManager.closeForAccount(id);
  db.prepare('DELETE FROM social_accounts WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.post('/api/social/accounts/:id/launch', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    await browserManager.launchForAccount(id, false);
    res.json({ ok: true, message: '独立浏览器环境已拉起，请在新打开的窗口中登录目标社媒账号' });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '启动浏览器失败' });
  }
});

app.post('/api/social/accounts/:id/close', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  await browserManager.closeForAccount(id);
  res.json({ ok: true });
});

app.post('/api/social/accounts/:id/sync', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const result = await syncSocialAccount(id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'RPA 同步失败' });
  }
});

app.get('/api/social/posts', requireAuth, requireAdmin, (req, res) => {
  const platform = req.query.platform as string | undefined;
  const rows = platform
    ? db
        .prepare(
          'SELECT p.*, a.account_name FROM social_posts p JOIN social_accounts a ON a.id = p.account_id WHERE p.platform = ? ORDER BY p.id DESC LIMIT 100'
        )
        .all(platform)
    : db
        .prepare(
          'SELECT p.*, a.account_name FROM social_posts p JOIN social_accounts a ON a.id = p.account_id ORDER BY p.id DESC LIMIT 100'
        )
        .all();
  res.json({ posts: rows });
});

app.get('/api/social/messages', requireAuth, requireAdmin, (req, res) => {
  const platform = req.query.platform as string | undefined;
  const rows = platform
    ? db
        .prepare(
          'SELECT m.*, a.account_name FROM social_messages m JOIN social_accounts a ON a.id = m.account_id WHERE m.platform = ? ORDER BY m.id DESC LIMIT 100'
        )
        .all(platform)
    : db
        .prepare(
          'SELECT m.*, a.account_name FROM social_messages m JOIN social_accounts a ON a.id = m.account_id ORDER BY m.id DESC LIMIT 100'
        )
        .all();
  res.json({ messages: rows });
});

app.get('/api/social/comments', requireAuth, requireAdmin, (req, res) => {
  const platform = req.query.platform as string | undefined;
  const rows = platform
    ? db
        .prepare(
          'SELECT c.*, a.account_name FROM social_comments c JOIN social_accounts a ON a.id = c.account_id WHERE c.platform = ? ORDER BY c.id DESC LIMIT 100'
        )
        .all(platform)
    : db
        .prepare(
          'SELECT c.*, a.account_name FROM social_comments c JOIN social_accounts a ON a.id = c.account_id ORDER BY c.id DESC LIMIT 100'
        )
        .all();
  res.json({ comments: rows });
});

// ==================== WhatsApp 聚合客服 & 防飞单 ====================
app.get('/api/wa/accounts', requireAuth, (_req, res) => {
  const rows = db.prepare('SELECT * FROM wa_accounts ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  const accounts = rows.map((r) => ({
    ...r,
    qr: waManager.getQRCode(Number(r.id)),
  }));
  res.json({ accounts });
});

app.post('/api/wa/accounts', requireAuth, requireAdmin, (req, res) => {
  const { name, mode, ai_persona_id } = req.body as {
    name?: string;
    mode?: 'baileys' | 'demo';
    ai_persona_id?: number | null;
  };
  if (!name) {
    res.status(400).json({ error: '请填写 WhatsApp 账号备注名称' });
    return;
  }
  const finalMode = mode === 'demo' ? 'demo' : 'baileys';
  const info = db
    .prepare('INSERT INTO wa_accounts (name, mode, status, ai_auto_reply, ai_persona_id) VALUES (?, ?, ?, 0, ?)')
    .run(name.trim(), finalMode, finalMode === 'demo' ? 'connected' : 'disconnected', ai_persona_id ?? null);
  res.json({ id: Number(info.lastInsertRowid) });
});

app.patch('/api/wa/accounts/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { name, ai_auto_reply, ai_persona_id } = req.body as {
    name?: string;
    ai_auto_reply?: boolean;
    ai_persona_id?: number | null;
  };
  if (typeof name === 'string') db.prepare('UPDATE wa_accounts SET name = ? WHERE id = ?').run(name.trim(), id);
  if (typeof ai_auto_reply === 'boolean') {
    db.prepare('UPDATE wa_accounts SET ai_auto_reply = ? WHERE id = ?').run(ai_auto_reply ? 1 : 0, id);
  }
  if (ai_persona_id !== undefined) {
    db.prepare('UPDATE wa_accounts SET ai_persona_id = ? WHERE id = ?').run(ai_persona_id, id);
  }
  res.json({ ok: true });
});

app.delete('/api/wa/accounts/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  await waManager.disconnectAccount(id);
  db.prepare('DELETE FROM wa_accounts WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.post('/api/wa/accounts/:id/connect', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await waManager.connectAccount(Number(req.params.id));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '连接失败' });
  }
});

app.post('/api/wa/accounts/:id/disconnect', requireAuth, requireAdmin, async (req, res) => {
  await waManager.disconnectAccount(Number(req.params.id));
  res.json({ ok: true });
});

app.post('/api/wa/accounts/:id/simulate-incoming', requireAuth, async (req, res) => {
  try {
    const waAccountId = Number(req.params.id);
    const { phone, sender_name, content } = req.body as {
      phone?: string;
      sender_name?: string;
      content?: string;
    };
    const finalPhone = (phone || '+14158892301').trim();
    const cleanDigits = finalPhone.replace(/[^\d]/g, '') || '14158892301';
    const result = await waManager.handleIncomingMessage({
      waAccountId,
      jid: `${cleanDigits}@s.whatsapp.net`,
      phone: finalPhone.startsWith('+') ? finalPhone : `+${cleanDigits}`,
      senderName: (sender_name || 'Overseas Buyer').trim(),
      content: (content || 'Hello, what is your best FOB price for 1000 units?').trim(),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '模拟消息失败' });
  }
});

app.get('/api/wa/contacts', requireAuth, (req, res) => {
  const user = req.user!;
  const waAccountId = req.query.wa_account_id ? Number(req.query.wa_account_id) : null;
  const tag = (req.query.tag as string | undefined) || '';

  let sql = `
    SELECT c.*, a.name as wa_account_name, u.display_name as assigned_agent_name
    FROM wa_contacts c
    JOIN wa_accounts a ON a.id = c.wa_account_id
    LEFT JOIN users u ON u.id = c.assigned_agent_id
    WHERE 1=1
  `;
  const params: Array<string | number> = [];

  if (user.role === 'agent') {
    sql += ' AND c.assigned_agent_id = ?';
    params.push(user.id);
  }
  if (waAccountId) {
    sql += ' AND c.wa_account_id = ?';
    params.push(waAccountId);
  }
  if (tag) {
    sql += ' AND c.tag = ?';
    params.push(tag);
  }
  sql += ' ORDER BY c.last_message_at DESC';

  const rows = db.prepare(sql).all(...params) as Array<WAContactRow & Record<string, unknown>>;
  const sanitized = rows.map((row) => sanitizeContactForUser(row, user));
  res.json({ contacts: sanitized });
});

app.patch('/api/wa/contacts/:id', requireAuth, (req, res) => {
  const contactId = Number(req.params.id);
  const contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(contactId) as WAContactRow | undefined;
  if (!contact) {
    res.status(404).json({ error: '客户不存在' });
    return;
  }
  if (req.user!.role === 'agent' && contact.assigned_agent_id !== req.user!.id) {
    res.status(403).json({ error: '无权操作未分配给您的客户' });
    return;
  }

  const { tag, language, ai_enabled, assigned_agent_id } = req.body as {
    tag?: string;
    language?: string;
    ai_enabled?: boolean;
    assigned_agent_id?: number | null;
  };
  if (typeof tag === 'string') db.prepare('UPDATE wa_contacts SET tag = ? WHERE id = ?').run(tag.trim(), contactId);
  if (typeof language === 'string') db.prepare('UPDATE wa_contacts SET language = ? WHERE id = ?').run(language.trim(), contactId);
  if (typeof ai_enabled === 'boolean') {
    db.prepare('UPDATE wa_contacts SET ai_enabled = ? WHERE id = ?').run(ai_enabled ? 1 : 0, contactId);
  }
  if (assigned_agent_id !== undefined && req.user!.role === 'admin') {
    db.prepare('UPDATE wa_contacts SET assigned_agent_id = ? WHERE id = ?').run(assigned_agent_id, contactId);
  }
  res.json({ ok: true });
});

app.get('/api/wa/contacts/:id/messages', requireAuth, (req, res) => {
  const contactId = Number(req.params.id);
  const contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(contactId) as WAContactRow | undefined;
  if (!contact) {
    res.status(404).json({ error: '会话不存在' });
    return;
  }
  if (req.user!.role === 'agent' && contact.assigned_agent_id !== req.user!.id) {
    res.status(403).json({ error: '无权查看此会话' });
    return;
  }
  db.prepare('UPDATE wa_contacts SET unread_count = 0 WHERE id = ?').run(contactId);
  const messages = db.prepare('SELECT * FROM wa_messages WHERE contact_id = ? ORDER BY id ASC').all(contactId);
  res.json({ contact: sanitizeContactForUser(contact, req.user), messages });
});

app.post('/api/wa/contacts/:id/messages', requireAuth, async (req, res) => {
  try {
    const contactId = Number(req.params.id);
    const contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(contactId) as WAContactRow | undefined;
    if (!contact) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    if (req.user!.role === 'agent' && contact.assigned_agent_id !== req.user!.id) {
      res.status(403).json({ error: '无权回复此会话' });
      return;
    }

    const { content, auto_translate_out } = req.body as { content?: string; auto_translate_out?: boolean };
    if (!content?.trim()) {
      res.status(400).json({ error: '消息内容不能为空' });
      return;
    }

    const message = await waManager.sendMessage({
      contactId,
      content: content.trim(),
      senderType: 'human',
      operatorName: req.user!.display_name,
      autoTranslateOut: Boolean(auto_translate_out),
    });
    res.json({ message });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '发送失败' });
  }
});

app.post('/api/wa/contacts/:id/ai-suggest', requireAuth, async (req, res) => {
  try {
    const contactId = Number(req.params.id);
    const contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(contactId) as WAContactRow | undefined;
    if (!contact) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    if (req.user!.role === 'agent' && contact.assigned_agent_id !== req.user!.id) {
      res.status(403).json({ error: '无权访问此会话' });
      return;
    }
    const account = db
      .prepare('SELECT ai_persona_id FROM wa_accounts WHERE id = ?')
      .get(contact.wa_account_id) as { ai_persona_id: number | null } | undefined;

    const history = db
      .prepare('SELECT direction, content FROM wa_messages WHERE contact_id = ? ORDER BY id DESC LIMIT 8')
      .all(contactId) as Array<{ direction: 'in' | 'out'; content: string }>;

    const lastCustomerMsg = history.find((h) => h.direction === 'in')?.content || contact.last_message || 'Hello';
    const suggestion = await generateAIReply({
      personaId: account?.ai_persona_id ?? null,
      history: history.reverse(),
      incomingMessage: lastCustomerMsg,
      targetLang: contact.language || 'en',
    });
    res.json({ suggestion });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI 推荐生成失败' });
  }
});

app.get('/api/wa/contacts/:id/followups', requireAuth, (req, res) => {
  const contactId = Number(req.params.id);
  const contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(contactId) as WAContactRow | undefined;
  if (!contact) {
    res.status(404).json({ error: '客户不存在' });
    return;
  }
  if (req.user!.role === 'agent' && contact.assigned_agent_id !== req.user!.id) {
    res.status(403).json({ error: '无权查看跟进记录' });
    return;
  }
  const followups = db.prepare('SELECT * FROM wa_followups WHERE contact_id = ? ORDER BY id DESC').all(contactId);
  res.json({ followups });
});

app.post('/api/wa/contacts/:id/followups', requireAuth, (req, res) => {
  const contactId = Number(req.params.id);
  const contact = db.prepare('SELECT * FROM wa_contacts WHERE id = ?').get(contactId) as WAContactRow | undefined;
  if (!contact) {
    res.status(404).json({ error: '客户不存在' });
    return;
  }
  if (req.user!.role === 'agent' && contact.assigned_agent_id !== req.user!.id) {
    res.status(403).json({ error: '无权添加跟进记录' });
    return;
  }
  const { note } = req.body as { note?: string };
  if (!note?.trim()) {
    res.status(400).json({ error: '跟进内容不能为空' });
    return;
  }
  const info = db
    .prepare('INSERT INTO wa_followups (contact_id, operator_name, note) VALUES (?, ?, ?)')
    .run(contactId, req.user!.display_name, note.trim());
  res.json({ id: Number(info.lastInsertRowid) });
});

// ==================== AI 客服知识库 ====================
app.get('/api/ai/personas', requireAuth, (_req, res) => {
  const personas = db.prepare('SELECT * FROM ai_personas ORDER BY id DESC').all();
  res.json({ personas });
});

app.post('/api/ai/personas', requireAuth, requireAdmin, (req, res) => {
  const { name, system_prompt, knowledge_base } = req.body as {
    name?: string;
    system_prompt?: string;
    knowledge_base?: string;
  };
  if (!name || !system_prompt) {
    res.status(400).json({ error: '请填写人设名称与系统提示词' });
    return;
  }
  const info = db
    .prepare('INSERT INTO ai_personas (name, system_prompt, knowledge_base) VALUES (?, ?, ?)')
    .run(name.trim(), system_prompt.trim(), (knowledge_base || '').trim());
  res.json({ id: Number(info.lastInsertRowid) });
});

app.put('/api/ai/personas/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { name, system_prompt, knowledge_base } = req.body as {
    name?: string;
    system_prompt?: string;
    knowledge_base?: string;
  };
  db.prepare('UPDATE ai_personas SET name = ?, system_prompt = ?, knowledge_base = ? WHERE id = ?').run(
    (name || '').trim(),
    (system_prompt || '').trim(),
    (knowledge_base || '').trim(),
    id
  );
  res.json({ ok: true });
});

app.delete('/api/ai/personas/:id', requireAuth, requireAdmin, (req, res) => {
  db.prepare('DELETE FROM ai_personas WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

app.post('/api/ai/personas/:id/test', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { message } = req.body as { message?: string };
    const reply = await generateAIReply({
      personaId: id,
      history: [],
      incomingMessage: (message || 'Hi, what is your MOQ and lead time?').trim(),
    });
    res.json({ reply });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '测试失败' });
  }
});

// ==================== 静态托管构建后的前端 ====================
const webDistDir = path.resolve(process.cwd(), '../web/dist');
if (fs.existsSync(webDistDir)) {
  app.use(express.static(webDistDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 3456);
server.listen(PORT, () => {
  console.log(`[TradeSocialRPA] 服务已启动: http://localhost:${PORT}`);
});
