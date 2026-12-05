import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db, getSetting } from '../db/database.js';

const TOKEN_SECRET = process.env.RPA_TOKEN_SECRET || 'trade-social-rpa-local-secret-key';

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
  role: 'admin' | 'agent';
  status: 'active' | 'disabled';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(userId: number): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { uid: number };
    return typeof decoded.uid === 'number' ? decoded.uid : null;
  } catch {
    return null;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.query.token as string | undefined) || '';
  const uid = verifyToken(token);
  if (!uid) {
    res.status(401).json({ error: '未登录或会话已过期' });
    return;
  }

  const user = db
    .prepare('SELECT id, username, display_name, role, status FROM users WHERE id = ?')
    .get(uid) as AuthUser | undefined;

  if (!user || user.status !== 'active') {
    res.status(403).json({ error: '账号已被停用或不存在' });
    return;
  }

  req.user = user;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ error: '仅管理员可执行此操作' });
    return;
  }
  next();
}

/**
 * 防飞单核心：号码脱敏（隐藏中间数字，防止子客服抓包拿客户真实联系方式）
 */
export function maskPhoneNumber(raw: string): string {
  if (!raw) return '';
  const cleaned = raw.replace(/@s\.whatsapp\.net$/i, '');
  if (cleaned.length <= 6) return '***';
  const head = cleaned.slice(0, 4);
  const tail = cleaned.slice(-3);
  return `${head}****${tail}`;
}

export function shouldMaskForUser(user?: AuthUser): boolean {
  if (!user || user.role === 'admin') return false;
  return getSetting('mask_phone_for_agents', 'true') === 'true';
}

export function sanitizeContactForUser<T extends { phone?: string; jid?: string; name?: string }>(
  contact: T,
  user?: AuthUser
): T & { phone_masked?: boolean } {
  if (!shouldMaskForUser(user)) {
    return { ...contact, phone_masked: false };
  }
  const maskedPhone = contact.phone ? maskPhoneNumber(contact.phone) : '';
  // 如果客户昵称本身是纯手机号，也同步脱敏
  const isNamePhoneLike = contact.name ? /^\+?\d[\d\s-]{6,}$/.test(contact.name.trim()) : false;
  return {
    ...contact,
    phone: maskedPhone,
    jid: contact.jid ? `masked_${crypto.createHash('sha1').update(contact.jid).digest('hex').slice(0, 10)}` : '',
    name: isNamePhoneLike && contact.name ? maskPhoneNumber(contact.name) : contact.name,
    phone_masked: true,
  };
}
