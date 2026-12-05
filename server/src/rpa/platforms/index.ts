import type { Page } from 'playwright-core';
import { db } from '../../db/database.js';
import { browserManager, type SocialAccountRow, type SocialPlatform } from '../browserManager.js';

export interface SyncResult {
  accountId: number;
  platform: SocialPlatform;
  postsSynced: number;
  messagesSynced: number;
  commentsSynced: number;
  note: string;
}

/**
 * 解析海外社媒常见数字格式（如 "12.5K", "1.2M", "3,450"）
 */
function parseMetricNumber(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.trim().toUpperCase().replace(/,/g, '');
  const m = cleaned.match(/([\d.]+)\s*([KMB])?/);
  if (!m) return 0;
  const num = parseFloat(m[1]);
  if (Number.isNaN(num)) return 0;
  const suffix = m[2];
  if (suffix === 'K') return Math.round(num * 1_000);
  if (suffix === 'M') return Math.round(num * 1_000_000);
  if (suffix === 'B') return Math.round(num * 1_000_000_000);
  return Math.round(num);
}

interface ScrapedPost {
  post_url: string;
  title: string;
  views: number;
  likes: number;
  comments_count: number;
  shares: number;
}

interface ScrapedMessage {
  sender_name: string;
  sender_handle: string;
  content: string;
}

interface ScrapedComment {
  post_title: string;
  post_url: string;
  author_name: string;
  author_handle: string;
  content: string;
}

async function scrapeTikTok(page: Page, account: SocialAccountRow) {
  const posts: ScrapedPost[] = [];
  const messages: ScrapedMessage[] = [];
  const comments: ScrapedComment[] = [];

  // 1. 读取主页帖子与浏览量
  const handle = account.handle ? account.handle.replace(/^@/, '') : '';
  const profileUrl = handle ? `https://www.tiktok.com/@${handle}` : 'https://www.tiktok.com/';
  await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(3000);

  const rawPosts = await page
    .evaluate(() => {
      const items: Array<{ url: string; title: string; viewsText: string }> = [];
      const cards = document.querySelectorAll('[data-e2e="user-post-item"], a[href*="/video/"]');
      const seen = new Set<string>();
      cards.forEach((el) => {
        const link = el.tagName === 'A' ? (el as HTMLAnchorElement) : el.querySelector('a[href*="/video/"]');
        const href = link?.getAttribute('href') || '';
        if (!href || seen.has(href)) return;
        seen.add(href);
        const fullUrl = href.startsWith('http') ? href : `https://www.tiktok.com${href}`;
        const viewsEl = el.querySelector('[data-e2e="video-views"], strong');
        const imgEl = el.querySelector('img');
        items.push({
          url: fullUrl,
          title: imgEl?.getAttribute('alt') || link?.getAttribute('title') || 'TikTok Video',
          viewsText: viewsEl?.textContent || '0',
        });
      });
      return items.slice(0, 12);
    })
    .catch(() => []);

  for (const p of rawPosts) {
    posts.push({
      post_url: p.url,
      title: p.title.slice(0, 140),
      views: parseMetricNumber(p.viewsText),
      likes: 0,
      comments_count: 0,
      shares: 0,
    });
  }

  // 2. 读取私信收件箱
  await page.goto('https://www.tiktok.com/messages', { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(2500);

  const rawMsgs = await page
    .evaluate(() => {
      const list: Array<{ sender: string; content: string }> = [];
      const items = document.querySelectorAll('[data-e2e="chat-list-item"], [class*="DivItemWrapper"]');
      items.forEach((el) => {
        const texts = (el.textContent || '')
          .split('\n')
          .map((t) => t.trim())
          .filter(Boolean);
        if (texts.length >= 2) {
          list.push({ sender: texts[0], content: texts.slice(1).join(' ').slice(0, 200) });
        }
      });
      return list.slice(0, 20);
    })
    .catch(() => []);

  for (const m of rawMsgs) {
    messages.push({ sender_name: m.sender, sender_handle: '', content: m.content });
  }

  // 3. 若抓到了帖子，抽样打开首条帖子读评论
  if (posts.length > 0) {
    await page.goto(posts[0].post_url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const rawComments = await page
      .evaluate(() => {
        const res: Array<{ author: string; content: string }> = [];
        const nodes = document.querySelectorAll('[data-e2e="comment-level-1"], [class*="CommentItem"]');
        nodes.forEach((el) => {
          const text = (el.textContent || '').trim();
          if (text) {
            res.push({ author: 'TikTok User', content: text.slice(0, 240) });
          }
        });
        return res.slice(0, 15);
      })
      .catch(() => []);

    for (const c of rawComments) {
      comments.push({
        post_title: posts[0].title,
        post_url: posts[0].post_url,
        author_name: c.author,
        author_handle: '',
        content: c.content,
      });
    }
  }

  return { posts, messages, comments };
}

async function scrapeFacebook(page: Page, account: SocialAccountRow) {
  const posts: ScrapedPost[] = [];
  const messages: ScrapedMessage[] = [];
  const comments: ScrapedComment[] = [];

  const targetUrl = account.handle
    ? `https://www.facebook.com/${account.handle.replace(/^@/, '')}`
    : 'https://www.facebook.com/';
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(3000);

  const rawPosts = await page
    .evaluate(() => {
      const items: Array<{ url: string; title: string; text: string }> = [];
      const articles = document.querySelectorAll('[role="article"]');
      articles.forEach((art, idx) => {
        const text = (art.textContent || '').trim();
        if (text.length < 15) return;
        const link = art.querySelector('a[href*="/posts/"], a[href*="/videos/"], a[href*="/reel/"]');
        items.push({
          url: link?.getAttribute('href') || `${window.location.href}#post-${idx}`,
          title: text.slice(0, 120),
          text,
        });
      });
      return items.slice(0, 10);
    })
    .catch(() => []);

  for (const p of rawPosts) {
    const viewMatch = p.text.match(/([\d.,]+[KMB]?)\s*(views|plays|次播放)/i);
    const likeMatch = p.text.match(/([\d.,]+[KMB]?)\s*(likes|reactions|赞)/i);
    const commentMatch = p.text.match(/([\d.,]+[KMB]?)\s*(comments|条评论)/i);
    posts.push({
      post_url: p.url.startsWith('http') ? p.url : `https://www.facebook.com${p.url}`,
      title: p.title,
      views: parseMetricNumber(viewMatch?.[1] || '0'),
      likes: parseMetricNumber(likeMatch?.[1] || '0'),
      comments_count: parseMetricNumber(commentMatch?.[1] || '0'),
      shares: 0,
    });
  }

  // 读取 Messenger 私信列表
  await page.goto('https://www.facebook.com/messages/t/', { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(2500);

  const rawMsgs = await page
    .evaluate(() => {
      const list: Array<{ sender: string; content: string }> = [];
      const rows = document.querySelectorAll('[role="grid"] [role="row"], [role="navigation"] a[href*="/messages/t/"]');
      rows.forEach((row) => {
        const lines = (row.textContent || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        if (lines.length >= 2) {
          list.push({ sender: lines[0].slice(0, 60), content: lines.slice(1).join(' ').slice(0, 200) });
        }
      });
      return list.slice(0, 20);
    })
    .catch(() => []);

  for (const m of rawMsgs) {
    messages.push({ sender_name: m.sender, sender_handle: '', content: m.content });
  }

  return { posts, messages, comments };
}

async function scrapeInstagram(page: Page, account: SocialAccountRow) {
  const posts: ScrapedPost[] = [];
  const messages: ScrapedMessage[] = [];
  const comments: ScrapedComment[] = [];

  const handle = account.handle ? account.handle.replace(/^@/, '') : '';
  const url = handle ? `https://www.instagram.com/${handle}/` : 'https://www.instagram.com/';
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(3000);

  const rawPosts = await page
    .evaluate(() => {
      const res: Array<{ url: string; title: string }> = [];
      document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        const img = a.querySelector('img');
        if (href) {
          res.push({
            url: href.startsWith('http') ? href : `https://www.instagram.com${href}`,
            title: img?.getAttribute('alt') || 'Instagram Post',
          });
        }
      });
      return res.slice(0, 12);
    })
    .catch(() => []);

  for (const p of rawPosts) {
    posts.push({ post_url: p.url, title: p.title.slice(0, 140), views: 0, likes: 0, comments_count: 0, shares: 0 });
  }

  await page.goto('https://www.instagram.com/direct/inbox/', { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(2500);

  const rawMsgs = await page
    .evaluate(() => {
      const list: Array<{ sender: string; content: string }> = [];
      document.querySelectorAll('[role="listitem"], [role="button"]').forEach((el) => {
        const text = (el.textContent || '').trim();
        if (text.length > 5 && text.length < 180) {
          const parts = text.split('\n').map((s) => s.trim()).filter(Boolean);
          if (parts.length >= 2) {
            list.push({ sender: parts[0], content: parts.slice(1).join(' ') });
          }
        }
      });
      return list.slice(0, 15);
    })
    .catch(() => []);

  for (const m of rawMsgs) {
    messages.push({ sender_name: m.sender, sender_handle: '', content: m.content });
  }

  return { posts, messages, comments };
}

async function scrapeX(page: Page, account: SocialAccountRow) {
  const posts: ScrapedPost[] = [];
  const messages: ScrapedMessage[] = [];
  const comments: ScrapedComment[] = [];

  const handle = account.handle ? account.handle.replace(/^@/, '') : '';
  const url = handle ? `https://x.com/${handle}` : 'https://x.com/home';
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(3000);

  const rawPosts = await page
    .evaluate(() => {
      const res: Array<{ url: string; title: string; metrics: string }> = [];
      document.querySelectorAll('article[data-testid="tweet"]').forEach((art) => {
        const textEl = art.querySelector('[data-testid="tweetText"]');
        const link = art.querySelector('a[href*="/status/"]');
        const group = art.querySelector('[role="group"]');
        if (link) {
          res.push({
            url: `https://x.com${link.getAttribute('href')}`,
            title: (textEl?.textContent || 'X Post').slice(0, 140),
            metrics: group?.getAttribute('aria-label') || group?.textContent || '',
          });
        }
      });
      return res.slice(0, 12);
    })
    .catch(() => []);

  for (const p of rawPosts) {
    const viewsM = p.metrics.match(/([\d.,]+[KMB]?)\s*views?/i);
    const likesM = p.metrics.match(/([\d.,]+[KMB]?)\s*likes?/i);
    const repliesM = p.metrics.match(/([\d.,]+[KMB]?)\s*repl/i);
    posts.push({
      post_url: p.url,
      title: p.title,
      views: parseMetricNumber(viewsM?.[1] || '0'),
      likes: parseMetricNumber(likesM?.[1] || '0'),
      comments_count: parseMetricNumber(repliesM?.[1] || '0'),
      shares: 0,
    });
  }

  await page.goto('https://x.com/messages', { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(2500);

  const rawMsgs = await page
    .evaluate(() => {
      const list: Array<{ sender: string; content: string }> = [];
      document.querySelectorAll('[data-testid="conversation"]').forEach((el) => {
        const lines = (el.textContent || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        if (lines.length >= 2) {
          list.push({ sender: lines[0], content: lines.slice(1).join(' ').slice(0, 200) });
        }
      });
      return list.slice(0, 15);
    })
    .catch(() => []);

  for (const m of rawMsgs) {
    messages.push({ sender_name: m.sender, sender_handle: '', content: m.content });
  }

  return { posts, messages, comments };
}

/**
 * 执行真实浏览器 RPA 同步：读取私信、评论与帖子浏览量数据并写入 SQLite
 */
export async function syncSocialAccount(accountId: number): Promise<SyncResult> {
  const account = db
    .prepare('SELECT * FROM social_accounts WHERE id = ?')
    .get(accountId) as SocialAccountRow | undefined;

  if (!account) {
    throw new Error(`找不到社媒账号 #${accountId}`);
  }

  const { page } = await browserManager.launchForAccount(accountId, false);

  let scraped: { posts: ScrapedPost[]; messages: ScrapedMessage[]; comments: ScrapedComment[] };
  switch (account.platform) {
    case 'tiktok':
      scraped = await scrapeTikTok(page, account);
      break;
    case 'facebook':
      scraped = await scrapeFacebook(page, account);
      break;
    case 'instagram':
      scraped = await scrapeInstagram(page, account);
      break;
    case 'x':
      scraped = await scrapeX(page, account);
      break;
  }

  for (const p of scraped.posts) {
    db.prepare(
      'INSERT INTO social_posts (account_id, platform, post_url, title, views, likes, comments_count, shares) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(account.id, account.platform, p.post_url, p.title, p.views, p.likes, p.comments_count, p.shares);
  }

  for (const m of scraped.messages) {
    db.prepare(
      'INSERT INTO social_messages (account_id, platform, sender_name, sender_handle, content, is_unread) VALUES (?, ?, ?, ?, ?, 1)'
    ).run(account.id, account.platform, m.sender_name, m.sender_handle, m.content);
  }

  for (const c of scraped.comments) {
    db.prepare(
      'INSERT INTO social_comments (account_id, platform, post_title, post_url, author_name, author_handle, content) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(account.id, account.platform, c.post_title, c.post_url, c.author_name, c.author_handle, c.content);
  }

  db.prepare("UPDATE social_accounts SET last_sync_at = datetime('now') WHERE id = ?").run(account.id);

  const total = scraped.posts.length + scraped.messages.length + scraped.comments.length;
  return {
    accountId: account.id,
    platform: account.platform,
    postsSynced: scraped.posts.length,
    messagesSynced: scraped.messages.length,
    commentsSynced: scraped.comments.length,
    note:
      total > 0
        ? `已同步 ${scraped.posts.length} 条帖子数据、${scraped.messages.length} 条私信、${scraped.comments.length} 条评论`
        : '页面已打开但未抓取到新数据：请先在弹出的浏览器中完成该平台账号登录，再点击“同步数据”',
  };
}
