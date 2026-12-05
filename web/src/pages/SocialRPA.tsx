import { useEffect, useState } from 'react';
import {
  Globe2,
  Plus,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Eye,
  Heart,
  MessageCircle,
  Share2,
  Mail,
  MessageSquareText,
  ExternalLink,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface SocialAccount {
  id: number;
  platform: 'facebook' | 'instagram' | 'tiktok' | 'x';
  account_name: string;
  handle: string;
  proxy_url: string;
  status: string;
  browser_running: boolean;
  last_sync_at: string | null;
}

interface SocialPost {
  id: number;
  platform: string;
  account_name: string;
  post_url: string;
  title: string;
  views: number;
  likes: number;
  comments_count: number;
  shares: number;
  captured_at: string;
}

interface SocialMessage {
  id: number;
  platform: string;
  account_name: string;
  sender_name: string;
  sender_handle: string;
  content: string;
  is_unread: number;
  received_at: string;
}

interface SocialComment {
  id: number;
  platform: string;
  account_name: string;
  post_title: string;
  post_url: string;
  author_name: string;
  author_handle: string;
  content: string;
  commented_at: string;
}

const PLATFORM_LABELS: Record<string, string> = {
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  x: 'X (Twitter)',
};

export default function SocialRPA() {
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [messages, setMessages] = useState<SocialMessage[]>([]);
  const [comments, setComments] = useState<SocialComment[]>([]);
  const [activeTab, setActiveTab] = useState<'posts' | 'messages' | 'comments'>('posts');
  const [platformFilter, setPlatformFilter] = useState<string>('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [toast, setToast] = useState<string>('');

  // 新建账号弹窗
  const [showAdd, setShowAdd] = useState(false);
  const [newPlatform, setNewPlatform] = useState<'tiktok' | 'facebook' | 'instagram' | 'x'>('tiktok');
  const [newName, setNewName] = useState('');
  const [newHandle, setNewHandle] = useState('');
  const [newProxy, setNewProxy] = useState('');

  async function loadAll() {
    const q = platformFilter ? `?platform=${platformFilter}` : '';
    const [accRes, postRes, msgRes, cmtRes] = await Promise.all([
      apiFetch<{ accounts: SocialAccount[] }>('/api/social/accounts'),
      apiFetch<{ posts: SocialPost[] }>(`/api/social/posts${q}`),
      apiFetch<{ messages: SocialMessage[] }>(`/api/social/messages${q}`),
      apiFetch<{ comments: SocialComment[] }>(`/api/social/comments${q}`),
    ]);
    setAccounts(accRes.accounts);
    setPosts(postRes.posts);
    setMessages(msgRes.messages);
    setComments(cmtRes.comments);
  }

  useEffect(() => {
    loadAll().catch(() => {});
  }, [platformFilter]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 4500);
  }

  async function handleAddAccount() {
    if (!newName.trim()) return;
    await apiFetch('/api/social/accounts', {
      method: 'POST',
      body: JSON.stringify({
        platform: newPlatform,
        account_name: newName,
        handle: newHandle,
        proxy_url: newProxy,
      }),
    });
    setShowAdd(false);
    setNewName('');
    setNewHandle('');
    setNewProxy('');
    await loadAll();
    notify('社媒独立浏览器环境已创建');
  }

  async function handleLaunch(id: number) {
    setBusyId(id);
    try {
      const res = await apiFetch<{ message: string }>(`/api/social/accounts/${id}/launch`, { method: 'POST' });
      notify(res.message);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : '打开浏览器失败');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSync(id: number) {
    setBusyId(id);
    try {
      const res = await apiFetch<{ note: string }>(`/api/social/accounts/${id}/sync`, { method: 'POST' });
      notify(res.note);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : '同步失败');
    } finally {
      setBusyId(null);
    }
  }

  async function handleClose(id: number) {
    await apiFetch(`/api/social/accounts/${id}/close`, { method: 'POST' });
    await loadAll();
    notify('已关闭该账号浏览器实例');
  }

  async function handleDelete(id: number) {
    if (!confirm('确认删除该社媒账号及其已抓取的数据？')) return;
    await apiFetch(`/api/social/accounts/${id}`, { method: 'DELETE' });
    await loadAll();
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* 顶部栏 */}
      <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/60">
        <div>
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <Globe2 className="w-5 h-5 text-emerald-400" />
            外贸社媒 RPA 浏览器矩阵
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            每个账号独立持久化 Chrome 环境与代理隔离 · 一键读取私信、评论及帖子浏览量数据
          </p>
        </div>
        <button
          onClick={() => setShowAdd(true)}
          className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm px-3.5 py-2 rounded-lg transition cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          新增社媒浏览器环境
        </button>
      </div>

      {toast && (
        <div className="mx-6 mt-3 px-4 py-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs">
          {toast}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* 账号环境卡片网格 */}
        <section>
          <div className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-3">
            已配置社媒浏览器环境 ({accounts.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {accounts.map((acc) => (
              <div
                key={acc.id}
                className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 text-[11px] font-medium rounded bg-slate-800 text-emerald-400 border border-slate-700">
                        {PLATFORM_LABELS[acc.platform] || acc.platform}
                      </span>
                      <span className="text-sm font-semibold text-white">{acc.account_name}</span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      主页/Handle：{acc.handle || '未填（登录后默认首页）'}
                    </div>
                    {acc.proxy_url && (
                      <div className="text-[11px] text-amber-400/90 mt-0.5 truncate">代理：{acc.proxy_url}</div>
                    )}
                  </div>
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded-full ${
                      acc.browser_running
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {acc.browser_running ? '浏览器运行中' : '待机'}
                  </span>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      disabled={busyId === acc.id}
                      onClick={() => handleLaunch(acc.id)}
                      className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition cursor-pointer disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5 text-emerald-400" />
                      打开登录
                    </button>
                    <button
                      disabled={busyId === acc.id}
                      onClick={() => handleSync(acc.id)}
                      className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyId === acc.id ? 'animate-spin' : ''}`} />
                      RPA 同步数据
                    </button>
                    {acc.browser_running && (
                      <button
                        onClick={() => handleClose(acc.id)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 cursor-pointer"
                        title="关闭浏览器"
                      >
                        <Square className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    onClick={() => handleDelete(acc.id)}
                    className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition cursor-pointer"
                    title="删除该社媒账号及环境"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 数据读取结果看板 */}
        <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveTab('posts')}
                className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg cursor-pointer transition ${
                  activeTab === 'posts' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                帖子浏览量数据 ({posts.length})
              </button>
              <button
                onClick={() => setActiveTab('messages')}
                className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg cursor-pointer transition ${
                  activeTab === 'messages' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                社媒私信 ({messages.length})
              </button>
              <button
                onClick={() => setActiveTab('comments')}
                className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg cursor-pointer transition ${
                  activeTab === 'comments' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                帖子评论 ({comments.length})
              </button>
            </div>

            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="">全部平台</option>
              <option value="tiktok">TikTok</option>
              <option value="facebook">Facebook</option>
              <option value="instagram">Instagram</option>
              <option value="x">X (Twitter)</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            {activeTab === 'posts' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/60 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">平台 / 账号</th>
                    <th className="px-4 py-3">帖子内容 / 标题</th>
                    <th className="px-4 py-3 text-right">浏览量</th>
                    <th className="px-4 py-3 text-right">点赞</th>
                    <th className="px-4 py-3 text-right">评论</th>
                    <th className="px-4 py-3 text-right">分享</th>
                    <th className="px-4 py-3">抓取时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {posts.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-emerald-400">{PLATFORM_LABELS[p.platform] || p.platform}</div>
                        <div className="text-slate-400 text-[11px]">{p.account_name}</div>
                      </td>
                      <td className="px-4 py-3 max-w-md">
                        <a
                          href={p.post_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-200 hover:text-emerald-400 flex items-center gap-1 line-clamp-2"
                        >
                          {p.title}
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                        </a>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-white">
                        <span className="inline-flex items-center gap-1">
                          <Eye className="w-3 h-3 text-sky-400" />
                          {p.views.toLocaleString()}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300">
                        <span className="inline-flex items-center gap-1">
                          <Heart className="w-3 h-3 text-rose-400" />
                          {p.likes.toLocaleString()}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300">
                        <span className="inline-flex items-center gap-1">
                          <MessageCircle className="w-3 h-3 text-amber-400" />
                          {p.comments_count.toLocaleString()}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-slate-300">
                        <span className="inline-flex items-center gap-1">
                          <Share2 className="w-3 h-3 text-emerald-400" />
                          {p.shares.toLocaleString()}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-400 whitespace-nowrap">{p.captured_at}</td>
                    </tr>
                  ))}
                  {posts.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        暂无帖子数据，请先点击上方账号的「RPA 同步数据」
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {activeTab === 'messages' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/60 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">平台 / 账号</th>
                    <th className="px-4 py-3">发送人</th>
                    <th className="px-4 py-3">私信内容</th>
                    <th className="px-4 py-3">同步时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {messages.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-emerald-400">{PLATFORM_LABELS[m.platform] || m.platform}</div>
                        <div className="text-slate-400 text-[11px]">{m.account_name}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-white">{m.sender_name}</div>
                        {m.sender_handle && <div className="text-slate-400 text-[11px]">{m.sender_handle}</div>}
                      </td>
                      <td className="px-4 py-3 text-slate-200 max-w-xl">{m.content}</td>
                      <td className="px-4 py-3 text-slate-400 whitespace-nowrap">{m.received_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {activeTab === 'comments' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/60 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">平台 / 账号</th>
                    <th className="px-4 py-3">评论用户</th>
                    <th className="px-4 py-3">评论内容</th>
                    <th className="px-4 py-3">所属帖子</th>
                    <th className="px-4 py-3">同步时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {comments.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-emerald-400">{PLATFORM_LABELS[c.platform] || c.platform}</div>
                        <div className="text-slate-400 text-[11px]">{c.account_name}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-white">{c.author_name}</div>
                        {c.author_handle && <div className="text-slate-400 text-[11px]">{c.author_handle}</div>}
                      </td>
                      <td className="px-4 py-3 text-slate-200 max-w-md">{c.content}</td>
                      <td className="px-4 py-3 text-slate-400 max-w-xs truncate">{c.post_title}</td>
                      <td className="px-4 py-3 text-slate-400 whitespace-nowrap">{c.commented_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* 新增社媒环境弹窗 */}
      {showAdd && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">新增社媒 RPA 浏览器环境</h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">目标社媒平台</label>
                <select
                  value={newPlatform}
                  onChange={(e) => setNewPlatform(e.target.value as 'tiktok' | 'facebook' | 'instagram' | 'x')}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                >
                  <option value="tiktok">TikTok</option>
                  <option value="facebook">Facebook</option>
                  <option value="instagram">Instagram</option>
                  <option value="x">X (Twitter)</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">账号备注名称</label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="例如：TikTok 欧美五金1号"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">主页用户名 / Handle（可选，用于直达抓帖子浏览量）</label>
                <input
                  value={newHandle}
                  onChange={(e) => setNewHandle(e.target.value)}
                  placeholder="例如：@factory_direct_us"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">独立代理 IP（可选，防关联）</label>
                <input
                  value={newProxy}
                  onChange={(e) => setNewProxy(e.target.value)}
                  placeholder="例如：http://127.0.0.1:7890 或 socks5://user:pass@ip:port"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 text-xs rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleAddAccount}
                className="px-4 py-2 text-xs rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer"
              >
                创建环境
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
