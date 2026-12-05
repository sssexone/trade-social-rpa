import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const PROFILES_DIR = path.join(DATA_DIR, 'profiles');
export const WA_AUTH_DIR = path.join(DATA_DIR, 'wa_auth');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(PROFILES_DIR, { recursive: true });
fs.mkdirSync(WA_AUTH_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'trade-social-rpa.db'));

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false;
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(hash, 'hex'));
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'agent')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'disabled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS social_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      platform TEXT NOT NULL CHECK(platform IN ('facebook', 'instagram', 'tiktok', 'x')),
      account_name TEXT NOT NULL,
      handle TEXT DEFAULT '',
      proxy_url TEXT DEFAULT '',
      profile_dir TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      last_sync_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS social_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      platform TEXT NOT NULL,
      post_url TEXT NOT NULL,
      title TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      likes INTEGER NOT NULL DEFAULT 0,
      comments_count INTEGER NOT NULL DEFAULT 0,
      shares INTEGER NOT NULL DEFAULT 0,
      captured_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS social_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      platform TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_handle TEXT DEFAULT '',
      content TEXT NOT NULL,
      is_unread INTEGER NOT NULL DEFAULT 1,
      received_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS social_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      platform TEXT NOT NULL,
      post_title TEXT NOT NULL,
      post_url TEXT DEFAULT '',
      author_name TEXT NOT NULL,
      author_handle TEXT DEFAULT '',
      content TEXT NOT NULL,
      commented_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (account_id) REFERENCES social_accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_personas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      system_prompt TEXT NOT NULL,
      knowledge_base TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wa_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'baileys' CHECK(mode IN ('baileys', 'demo')),
      status TEXT NOT NULL DEFAULT 'disconnected',
      ai_auto_reply INTEGER NOT NULL DEFAULT 0,
      ai_persona_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (ai_persona_id) REFERENCES ai_personas(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS wa_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wa_account_id INTEGER NOT NULL,
      jid TEXT NOT NULL,
      phone TEXT NOT NULL,
      name TEXT NOT NULL,
      tag TEXT NOT NULL DEFAULT '新询盘',
      language TEXT NOT NULL DEFAULT 'en',
      assigned_agent_id INTEGER,
      ai_enabled INTEGER NOT NULL DEFAULT 1,
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_message TEXT DEFAULT '',
      last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(wa_account_id, jid),
      FOREIGN KEY (wa_account_id) REFERENCES wa_accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (assigned_agent_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS wa_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contact_id INTEGER NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('in', 'out')),
      content TEXT NOT NULL,
      translated_content TEXT DEFAULT '',
      sender_type TEXT NOT NULL DEFAULT 'customer' CHECK(sender_type IN ('customer', 'human', 'ai')),
      operator_name TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (contact_id) REFERENCES wa_contacts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wa_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contact_id INTEGER NOT NULL,
      operator_name TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (contact_id) REFERENCES wa_contacts(id) ON DELETE CASCADE
    );
  `);

  seedInitialData();
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

function seedInitialData(): void {
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    db.prepare('INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)').run(
      'admin',
      '主管理员',
      hashPassword('admin123'),
      'admin'
    );
    db.prepare('INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)').run(
      'agent01',
      '外贸客服-小王',
      hashPassword('123456'),
      'agent'
    );
  }

  // 默认系统设置
  const defaultSettings: Record<string, string> = {
    ai_base_url: 'https://api.openai.com/v1',
    ai_api_key: '',
    ai_model: 'gpt-4o-mini',
    mask_phone_for_agents: 'true',
    auto_translate_enabled: 'true',
  };
  for (const [k, v] of Object.entries(defaultSettings)) {
    const exists = db.prepare('SELECT 1 FROM settings WHERE key = ?').get(k);
    if (!exists) setSetting(k, v);
  }

  // 默认 AI 客服知识库
  const personaCount = (db.prepare('SELECT COUNT(*) as c FROM ai_personas').get() as { c: number }).c;
  if (personaCount === 0) {
    db.prepare('INSERT INTO ai_personas (name, system_prompt, knowledge_base) VALUES (?, ?, ?)').run(
      '外贸工业品金牌客服',
      '你是一名专业的外贸销售顾问，擅长用简洁、礼貌、有说服力的英文/多语种回复海外采购商询盘。优先询问对方的采购数量、目标交期、收货国家，并引导对方提供具体规格或索取报价单（PI）。',
      '【公司主营】精密五金配件、LED 商业照明、智能家居 OEM/ODM 定制。\n【起订量 MOQ】常规款 50 件起订，支持样品单（3-5天发出）。\n【交期】大货 12-18 天，支持海运/空运/DHL/FedEx 门到门。\n【付款方式】T/T 30% 定金，出货前付清尾款；样品支持 PayPal / 信用证。\n【认证】CE、RoHS、UL 认证齐全。'
    );
  }

  // 默认社媒演示账号（支持真实拉起 Chrome 登录）
  const socialCount = (db.prepare('SELECT COUNT(*) as c FROM social_accounts').get() as { c: number }).c;
  if (socialCount === 0) {
    const tkDir = path.join(PROFILES_DIR, 'tiktok_demo_1');
    const fbDir = path.join(PROFILES_DIR, 'facebook_demo_1');
    fs.mkdirSync(tkDir, { recursive: true });
    fs.mkdirSync(fbDir, { recursive: true });

    const tkId = Number(
      db
        .prepare("INSERT INTO social_accounts (platform, account_name, handle, profile_dir, status, last_sync_at) VALUES (?, ?, ?, ?, ?, datetime('now'))")
        .run('tiktok', 'TikTok 工厂主号', '@factory_direct_us', tkDir, 'ready').lastInsertRowid
    );
    const fbId = Number(
      db
        .prepare("INSERT INTO social_accounts (platform, account_name, handle, profile_dir, status, last_sync_at) VALUES (?, ?, ?, ?, ?, datetime('now'))")
        .run('facebook', 'Facebook 外贸主页', 'GlobalLightingOEM', fbDir, 'ready').lastInsertRowid
    );

    db.prepare('INSERT INTO social_posts (account_id, platform, post_url, title, views, likes, comments_count, shares) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      tkId,
      'tiktok',
      'https://www.tiktok.com/@factory_direct_us/video/740000001',
      'Factory tour: Automated LED Strip Production Line #oem #wholesale',
      48200,
      1920,
      134,
      286
    );
    db.prepare('INSERT INTO social_posts (account_id, platform, post_url, title, views, likes, comments_count, shares) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      fbId,
      'facebook',
      'https://www.facebook.com/GlobalLightingOEM/posts/102938475',
      '2026 New Waterproof Outdoor Solar Wall Light - Direct Factory Price',
      15600,
      642,
      58,
      91
    );

    db.prepare('INSERT INTO social_messages (account_id, platform, sender_name, sender_handle, content, is_unread) VALUES (?, ?, ?, ?, ?, 1)').run(
      tkId,
      'tiktok',
      'Marcus Hardware LLC',
      '@marcus_supply',
      'Hi, saw your factory video! Do you ship 500pcs to Texas USA? What is your WhatsApp?',
    );
    db.prepare('INSERT INTO social_messages (account_id, platform, sender_name, sender_handle, content, is_unread) VALUES (?, ?, ?, ?, ?, 1)').run(
      fbId,
      'facebook',
      'Elena Trading EU',
      'elena.trading.de',
      'Hello, please send catalog and MOQ for outdoor solar lamps to Germany.',
    );

    db.prepare('INSERT INTO social_comments (account_id, platform, post_title, post_url, author_name, author_handle, content) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      tkId,
      'tiktok',
      'Factory tour: Automated LED Strip Production Line',
      'https://www.tiktok.com/@factory_direct_us/video/740000001',
      'David_Retail_UK',
      '@david_retail_uk',
      'Price for 1000 meters? Need CE certificate.'
    );
    db.prepare('INSERT INTO social_comments (account_id, platform, post_title, post_url, author_name, author_handle, content) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      fbId,
      'facebook',
      '2026 New Waterproof Outdoor Solar Wall Light',
      'https://www.facebook.com/GlobalLightingOEM/posts/102938475',
      'Carlos Mexico Import',
      'carlos.import.mx',
      'Interested! Can you do custom logo on the box?'
    );
  }

  // 默认 WhatsApp 演示账号与模拟客户（用户也可随时新建真实扫码 Baileys 账号）
  const waCount = (db.prepare('SELECT COUNT(*) as c FROM wa_accounts').get() as { c: number }).c;
  if (waCount === 0) {
    const persona = db.prepare('SELECT id FROM ai_personas LIMIT 1').get() as { id: number } | undefined;
    const agent = db.prepare("SELECT id FROM users WHERE role = 'agent' LIMIT 1").get() as { id: number } | undefined;

    const waId = Number(
      db
        .prepare('INSERT INTO wa_accounts (name, phone, mode, status, ai_auto_reply, ai_persona_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run('演示主号-欧美业务线', '+8613800138000', 'demo', 'connected', 1, persona?.id ?? null).lastInsertRowid
    );

    const c1 = Number(
      db
        .prepare('INSERT INTO wa_contacts (wa_account_id, jid, phone, name, tag, language, assigned_agent_id, ai_enabled, unread_count, last_message) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)')
        .run(
          waId,
          '14158892301@s.whatsapp.net',
          '+14158892301',
          'John Miller (USA Buyer)',
          'A类高意向',
          'en',
          agent?.id ?? null,
          'Hi! I found your WhatsApp from TikTok. Can you quote 500pcs LED strips with DDP to Los Angeles?'
        ).lastInsertRowid
    );

    const c2 = Number(
      db
        .prepare('INSERT INTO wa_contacts (wa_account_id, jid, phone, name, tag, language, assigned_agent_id, ai_enabled, unread_count, last_message) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?)')
        .run(
          waId,
          '4917655432198@s.whatsapp.net',
          '+4917655432198',
          'Klaus Weber (Germany)',
          'B类跟进中',
          'de',
          null,
          'Hallo, haben Sie CE-Zertifikate für die Solarlampen?'
        ).lastInsertRowid
    );

    db.prepare('INSERT INTO wa_messages (contact_id, direction, content, translated_content, sender_type) VALUES (?, ?, ?, ?, ?)').run(
      c1,
      'in',
      'Hi! I found your WhatsApp from TikTok. Can you quote 500pcs LED strips with DDP to Los Angeles?',
      '你好！我在 TikTok 看到你们的 WhatsApp。能报一下 500 条 LED 灯带 DDP 到洛杉矶的价格吗？',
      'customer'
    );

    db.prepare('INSERT INTO wa_messages (contact_id, direction, content, translated_content, sender_type) VALUES (?, ?, ?, ?, ?)').run(
      c2,
      'in',
      'Hallo, haben Sie CE-Zertifikate für die Solarlampen?',
      '你好，请问你们的太阳能灯具带有 CE 认证吗？',
      'customer'
    );

    db.prepare('INSERT INTO wa_followups (contact_id, operator_name, note) VALUES (?, ?, ?)').run(
      c1,
      '主管理员',
      '客户来自 TikTok 工厂视频引流，意向明确，需尽快发报价表和样品方案。'
    );
  }
}
