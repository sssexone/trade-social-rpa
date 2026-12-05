import fs from 'node:fs';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { db } from '../db/database.js';

export type SocialPlatform = 'facebook' | 'instagram' | 'tiktok' | 'x';

export interface SocialAccountRow {
  id: number;
  platform: SocialPlatform;
  account_name: string;
  handle: string;
  proxy_url: string;
  profile_dir: string;
  status: string;
  last_sync_at: string | null;
}

const PLATFORM_HOME_URLS: Record<SocialPlatform, string> = {
  facebook: 'https://www.facebook.com/',
  instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/',
  x: 'https://x.com/home',
};

function findChromeExecutable(): string | undefined {
  const candidates = [
    process.env.CHROME_EXECUTABLE_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

class BrowserManager {
  private contexts = new Map<number, BrowserContext>();

  isRunning(accountId: number): boolean {
    return this.contexts.has(accountId);
  }

  getRunningIds(): number[] {
    return Array.from(this.contexts.keys());
  }

  async launchForAccount(accountId: number, headless = false): Promise<{ context: BrowserContext; page: Page }> {
    const account = db
      .prepare('SELECT * FROM social_accounts WHERE id = ?')
      .get(accountId) as SocialAccountRow | undefined;

    if (!account) {
      throw new Error(`找不到社媒账号 #${accountId}`);
    }

    fs.mkdirSync(account.profile_dir, { recursive: true });

    let ctx = this.contexts.get(accountId);
    if (ctx) {
      const existingPages = ctx.pages();
      const page = existingPages[0] ?? (await ctx.newPage());
      return { context: ctx, page };
    }

    const executablePath = findChromeExecutable();
    const launchOptions: Parameters<typeof chromium.launchPersistentContext>[1] = {
      headless,
      executablePath,
      viewport: { width: 1280, height: 860 },
      locale: 'en-US',
      args: [
        '--disable-blink-features=AutomationControlled',
        '--no-first-run',
        '--no-default-browser-check',
      ],
    };

    if (account.proxy_url && account.proxy_url.trim()) {
      launchOptions.proxy = { server: account.proxy_url.trim() };
    }

    ctx = await chromium.launchPersistentContext(account.profile_dir, launchOptions);
    this.contexts.set(accountId, ctx);

    db.prepare('UPDATE social_accounts SET status = ? WHERE id = ?').run('running', accountId);

    ctx.on('close', () => {
      this.contexts.delete(accountId);
      db.prepare('UPDATE social_accounts SET status = ? WHERE id = ?').run('ready', accountId);
    });

    const page = ctx.pages()[0] ?? (await ctx.newPage());
    if (page.url() === 'about:blank') {
      await page.goto(PLATFORM_HOME_URLS[account.platform], { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    }

    return { context: ctx, page };
  }

  async closeForAccount(accountId: number): Promise<void> {
    const ctx = this.contexts.get(accountId);
    if (ctx) {
      await ctx.close().catch(() => {});
      this.contexts.delete(accountId);
    }
    db.prepare('UPDATE social_accounts SET status = ? WHERE id = ?').run('ready', accountId);
  }

  async closeAll(): Promise<void> {
    for (const id of Array.from(this.contexts.keys())) {
      await this.closeForAccount(id);
    }
  }
}

export const browserManager = new BrowserManager();
