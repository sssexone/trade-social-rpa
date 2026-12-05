import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Languages,
  Plus,
  QrCode,
  Send,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { apiFetch, createWSConnection, type UserInfo } from '../lib/api';

interface WAAccount {
  id: number;
  name: string;
  phone: string;
  mode: 'baileys' | 'demo';
  status: string;
  ai_auto_reply: number;
  ai_persona_id: number | null;
  qr: string | null;
}

interface WAContact {
  id: number;
  wa_account_id: number;
  wa_account_name: string;
  phone: string;
  phone_masked?: boolean;
  name: string;
  tag: string;
  language: string;
  assigned_agent_id: number | null;
  assigned_agent_name: string | null;
  ai_enabled: number;
  unread_count: number;
  last_message: string;
  last_message_at: string;
}

interface WAMessage {
  id: number;
  contact_id: number;
  direction: 'in' | 'out';
  content: string;
  translated_content: string;
  sender_type: 'customer' | 'human' | 'ai';
  operator_name: string;
  created_at: string;
}

interface Followup {
  id: number;
  operator_name: string;
  note: string;
  created_at: string;
}

interface Persona {
  id: number;
  name: string;
}

const TAG_OPTIONS = ['新询盘', 'A类高意向', 'B类跟进中', '已报价', '已成交', 'C类低意向'];
const LANG_OPTIONS = [
  { code: 'en', label: '英文 (English)' },
  { code: 'de', label: '德语 (Deutsch)' },
  { code: 'es', label: '西班牙语 (Español)' },
  { code: 'fr', label: '法语 (Français)' },
  { code: 'ar', label: '阿拉伯语 (العربية)' },
  { code: 'pt', label: '葡萄牙语 (Português)' },
  { code: 'zh', label: '中文' },
];

export default function WhatsAppInbox({ user }: { user: UserInfo }) {
  const isAdmin = user.role === 'admin';
  const [accounts, setAccounts] = useState<WAAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [contacts, setContacts] = useState<WAContact[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<number | null>(null);
  const [messages, setMessages] = useState<WAMessage[]>([]);
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [agents, setAgents] = useState<UserInfo[]>([]);
  const [personas, setPersonas] = useState<Persona[]>([]);

  const [tagFilter, setTagFilter] = useState('');
  const [inputText, setInputText] = useState('');
  const [autoTranslateOut, setAutoTranslateOut] = useState(true);
  const [sending, setSending] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [followupNote, setFollowupNote] = useState('');

  // 弹窗状态
  const [showAddWA, setShowAddWA] = useState(false);
  const [newWAName, setNewWAName] = useState('');
  const [newWAMode, setNewWAMode] = useState<'baileys' | 'demo'>('baileys');
  const [qrModal, setQrModal] = useState<{ accountId: number; qr: string } | null>(null);

  const selectedContactIdRef = useRef<number | null>(null);
  selectedContactIdRef.current = selectedContactId;
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const activeContact = contacts.find((c) => c.id === selectedContactId) || null;

  async function loadAccounts() {
    const res = await apiFetch<{ accounts: WAAccount[] }>('/api/wa/accounts');
    setAccounts(res.accounts);
  }

  async function loadContacts() {
    const params = new URLSearchParams();
    if (selectedAccountId) params.set('wa_account_id', String(selectedAccountId));
    if (tagFilter) params.set('tag', tagFilter);
    const res = await apiFetch<{ contacts: WAContact[] }>(`/api/wa/contacts?${params.toString()}`);
    setContacts(res.contacts);
    if (!selectedContactIdRef.current && res.contacts.length > 0) {
      setSelectedContactId(res.contacts[0].id);
    }
  }

  async function loadConversation(contactId: number) {
    const [msgRes, fuRes] = await Promise.all([
      apiFetch<{ messages: WAMessage[] }>(`/api/wa/contacts/${contactId}/messages`),
      apiFetch<{ followups: Followup[] }>(`/api/wa/contacts/${contactId}/followups`),
    ]);
    setMessages(msgRes.messages);
    setFollowups(fuRes.followups);
    setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
  }

  useEffect(() => {
    loadAccounts().catch(() => {});
    apiFetch<{ personas: Persona[] }>('/api/ai/personas').then((r) => setPersonas(r.personas)).catch(() => {});
    if (isAdmin) {
      apiFetch<{ users: UserInfo[] }>('/api/users')
        .then((r) => setAgents(r.users.filter((u) => u.role === 'agent')))
        .catch(() => {});
    }

    const ws = createWSConnection((event, payload) => {
      if (event === 'wa:qr') {
        const data = payload as { accountId: number; qr: string };
        setQrModal(data);
        loadAccounts().catch(() => {});
      } else if (event === 'wa:status') {
        const data = payload as { accountId: number; status: string };
        if (data.status === 'connected') setQrModal(null);
        loadAccounts().catch(() => {});
      } else if (event === 'wa:message') {
        const data = payload as { contactId: number; message: WAMessage };
        loadContacts().catch(() => {});
        if (selectedContactIdRef.current === data.contactId) {
          setMessages((prev) => (prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]));
          setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
        }
      }
    });

    return () => {
      ws?.close();
    };
  }, []);

  useEffect(() => {
    loadContacts().catch(() => {});
  }, [selectedAccountId, tagFilter]);

  useEffect(() => {
    if (selectedContactId) {
      loadConversation(selectedContactId).catch(() => {});
    } else {
      setMessages([]);
      setFollowups([]);
    }
  }, [selectedContactId]);

  async function handleAddWA() {
    if (!newWAName.trim()) return;
    await apiFetch('/api/wa/accounts', {
      method: 'POST',
      body: JSON.stringify({ name: newWAName, mode: newWAMode, ai_persona_id: personas[0]?.id ?? null }),
    });
    setShowAddWA(false);
    setNewWAName('');
    await loadAccounts();
  }

  async function handleConnectWA(acc: WAAccount) {
    const res = await apiFetch<{ status: string; qr?: string }>(`/api/wa/accounts/${acc.id}/connect`, { method: 'POST' });
    if (res.qr) setQrModal({ accountId: acc.id, qr: res.qr });
    await loadAccounts();
  }

  async function handleToggleAccountAI(acc: WAAccount) {
    await apiFetch(`/api/wa/accounts/${acc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ ai_auto_reply: acc.ai_auto_reply !== 1 }),
    });
    await loadAccounts();
  }

  async function handleDeleteWA(acc: WAAccount) {
    if (!confirm(`确认删除 WhatsApp 账号「${acc.name}」及其关联会话？`)) return;
    await apiFetch(`/api/wa/accounts/${acc.id}`, { method: 'DELETE' });
    if (selectedAccountId === acc.id) {
      setSelectedAccountId(null);
      setSelectedContactId(null);
    }
    await loadAccounts();
    await loadContacts();
  }

  async function handleSimulateIncoming(accId: number) {
    await apiFetch(`/api/wa/accounts/${accId}/simulate-incoming`, {
      method: 'POST',
      body: JSON.stringify({
        phone: '+14158892301',
        sender_name: 'John Miller (USA Buyer)',
        content: 'Can you also send me the UL certificate and sample shipping cost to California?',
      }),
    });
    await loadContacts();
  }

  async function handleSend() {
    if (!selectedContactId || !inputText.trim()) return;
    setSending(true);
    try {
      await apiFetch(`/api/wa/contacts/${selectedContactId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: inputText, auto_translate_out: autoTranslateOut }),
      });
      setInputText('');
      await loadConversation(selectedContactId);
      await loadContacts();
    } catch (err) {
      alert(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  }

  async function handleAISuggest() {
    if (!selectedContactId) return;
    setSuggesting(true);
    try {
      const res = await apiFetch<{ suggestion: string }>(`/api/wa/contacts/${selectedContactId}/ai-suggest`, {
        method: 'POST',
      });
      setInputText(res.suggestion);
      setAutoTranslateOut(false);
    } finally {
      setSuggesting(false);
    }
  }

  async function handleUpdateContact(patch: Record<string, unknown>) {
    if (!selectedContactId) return;
    await apiFetch(`/api/wa/contacts/${selectedContactId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadContacts();
  }

  async function handleAddFollowup() {
    if (!selectedContactId || !followupNote.trim()) return;
    await apiFetch(`/api/wa/contacts/${selectedContactId}/followups`, {
      method: 'POST',
      body: JSON.stringify({ note: followupNote }),
    });
    setFollowupNote('');
    await loadConversation(selectedContactId);
  }

  return (
    <div className="h-full flex overflow-hidden">
      {/* 1. 左栏：WhatsApp 多号列表（仅管理员可见新增与连接控制） */}
      {isAdmin && (
        <div className="w-60 border-r border-slate-800 bg-slate-900/70 flex flex-col shrink-0">
          <div className="p-3 border-b border-slate-800 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">WhatsApp 矩阵号 ({accounts.length})</span>
            <button
              onClick={() => setShowAddWA(true)}
              className="p-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              title="绑定新 WhatsApp 账号"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="p-2 space-y-1.5 overflow-y-auto flex-1">
            <button
              onClick={() => setSelectedAccountId(null)}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs cursor-pointer transition ${
                selectedAccountId === null
                  ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              全部聚合收件箱
            </button>
            {accounts.map((acc) => (
              <div
                key={acc.id}
                onClick={() => setSelectedAccountId(acc.id)}
                className={`p-2.5 rounded-lg border text-xs cursor-pointer transition space-y-2 ${
                  selectedAccountId === acc.id
                    ? 'bg-slate-800 border-emerald-500/40'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-medium text-white truncate">{acc.name}</span>
                  {acc.status === 'connected' ? (
                    <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  )}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>{acc.mode === 'demo' ? '演示号' : '真实扫码'}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleAccountAI(acc);
                    }}
                    className={`px-1.5 py-0.5 rounded flex items-center gap-1 cursor-pointer ${
                      acc.ai_auto_reply === 1
                        ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    <Bot className="w-3 h-3" />
                    {acc.ai_auto_reply === 1 ? 'AI接管中' : 'AI已关'}
                  </button>
                </div>
                <div className="flex items-center gap-1.5 pt-1">
                  {acc.mode === 'baileys' && acc.status !== 'connected' && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConnectWA(acc);
                      }}
                      className="flex-1 flex items-center justify-center gap-1 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[11px] cursor-pointer"
                    >
                      <QrCode className="w-3 h-3" />
                      扫码登录
                    </button>
                  )}
                  {acc.mode === 'demo' && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSimulateIncoming(acc.id);
                      }}
                      className="flex-1 flex items-center justify-center gap-1 py-1 rounded bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 text-[11px] cursor-pointer"
                    >
                      <Zap className="w-3 h-3" />
                      模拟海外询盘
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteWA(acc);
                    }}
                    className="flex items-center justify-center gap-1 px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 text-[11px] cursor-pointer"
                    title="删除该 WhatsApp 账号"
                  >
                    <Trash2 className="w-3 h-3" />
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. 中栏：聚合会话列表 */}
      <div className="w-72 border-r border-slate-800 bg-slate-900/40 flex flex-col shrink-0">
        <div className="p-3 border-b border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">
              {isAdmin ? '聚合会话' : '我的专属客户会话'} ({contacts.length})
            </span>
            {!isAdmin && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                <ShieldAlert className="w-3 h-3" />
                号码脱敏
              </span>
            )}
          </div>
          <select
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-300"
          >
            <option value="">全部客户标签</option>
            {TAG_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
          {contacts.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedContactId(c.id)}
              className={`w-full text-left p-3 hover:bg-slate-800/50 transition cursor-pointer ${
                selectedContactId === c.id ? 'bg-slate-800/80 border-l-2 border-emerald-500' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-white truncate">{c.name}</span>
                {c.unread_count > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-emerald-500 text-slate-950 font-bold">
                    {c.unread_count}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
                <span className="font-mono">{c.phone}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-950 text-emerald-400 border border-slate-800">
                  {c.tag}
                </span>
              </div>
              <div className="text-xs text-slate-400 truncate mt-1.5">{c.last_message}</div>
            </button>
          ))}
          {contacts.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500">
              {isAdmin ? '暂无会话' : '管理员暂未派单给您'}
            </div>
          )}
        </div>
      </div>

      {/* 3. 主聊天窗口 */}
      <div className="flex-1 flex flex-col bg-slate-950 min-w-0">
        {activeContact ? (
          <>
            <div className="px-5 py-3 border-b border-slate-800 bg-slate-900/50 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-white flex items-center gap-2">
                  {activeContact.name}
                  <span className="text-xs font-mono text-slate-400">{activeContact.phone}</span>
                  {activeContact.phone_masked && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      防飞单已加密
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  所属号：{activeContact.wa_account_name} · 负责客服：{activeContact.assigned_agent_name || '未分配'}
                </div>
              </div>
              <button
                onClick={handleAISuggest}
                disabled={suggesting}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/30 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {suggesting ? 'AI 生成中...' : 'AI 推荐回复'}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {messages.map((m) => {
                const isOut = m.direction === 'out';
                return (
                  <div key={m.id} className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm ${
                        isOut
                          ? m.sender_type === 'ai'
                            ? 'bg-violet-600/25 border border-violet-500/40 text-violet-100'
                            : 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-100'
                      }`}
                    >
                      <div className="whitespace-pre-wrap break-words">{m.content}</div>
                      {m.translated_content && (
                        <div className="mt-1.5 pt-1.5 border-t border-white/15 text-xs opacity-85 flex items-start gap-1">
                          <Languages className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{m.translated_content}</span>
                        </div>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 px-1">
                      {m.sender_type === 'ai' ? '🤖 AI 自动接管' : m.operator_name || '客户'} · {m.created_at}
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <div className="p-3.5 border-t border-slate-800 bg-slate-900/50 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoTranslateOut}
                    onChange={(e) => setAutoTranslateOut(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>打中文自动翻译为客户语种（{activeContact.language}）发送</span>
                </label>
              </div>
              <div className="flex gap-2">
                <input
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
                  placeholder={autoTranslateOut ? '输入中文，将自动翻译发送给海外客户...' : '直接输入外语发送...'}
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
                <button
                  onClick={handleSend}
                  disabled={sending}
                  className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  发送
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            请在左侧选择一个客户会话开始接待
          </div>
        )}
      </div>

      {/* 4. 右侧栏：客户 SCRM、标签、派单与云端防丢跟进记录 */}
      {activeContact && (
        <div className="w-72 border-l border-slate-800 bg-slate-900/60 p-4 overflow-y-auto shrink-0 space-y-5">
          <div className="space-y-3">
            <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-emerald-400" />
              客户画像与控制
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="text-slate-400 block mb-1">客户分层标签</label>
                <select
                  value={activeContact.tag}
                  onChange={(e) => handleUpdateContact({ tag: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                >
                  {TAG_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-slate-400 block mb-1">客户语种（用于双向翻译）</label>
                <select
                  value={activeContact.language}
                  onChange={(e) => handleUpdateContact({ language: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                >
                  {LANG_OPTIONS.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-slate-300">单客户 AI 自动接管</span>
                <input
                  type="checkbox"
                  checked={activeContact.ai_enabled === 1}
                  onChange={(e) => handleUpdateContact({ ai_enabled: e.target.checked })}
                  className="accent-violet-500 w-4 h-4 cursor-pointer"
                />
              </div>

              {isAdmin && (
                <div className="pt-2 border-t border-slate-800">
                  <label className="text-slate-400 flex items-center gap-1 mb-1">
                    <UserCheck className="w-3.5 h-3.5 text-sky-400" />
                    派单给子客服（防飞单隔离）
                  </label>
                  <select
                    value={activeContact.assigned_agent_id ?? ''}
                    onChange={(e) =>
                      handleUpdateContact({ assigned_agent_id: e.target.value ? Number(e.target.value) : null })
                    }
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                  >
                    <option value="">未分配（仅管理员可见）</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.display_name} ({a.username})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* 云端/本地持久化跟进记录 */}
          <div className="pt-4 border-t border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-slate-300">跟进记录（封号不丢数据）</div>
            <div className="space-y-2">
              <textarea
                rows={2}
                value={followupNote}
                onChange={(e) => setFollowupNote(e.target.value)}
                placeholder="记录客户需求、报价进度..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
              <button
                onClick={handleAddFollowup}
                className="w-full py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-emerald-300 font-medium cursor-pointer"
              >
                保存跟进记录
              </button>
            </div>
            <div className="space-y-2">
              {followups.map((f) => (
                <div key={f.id} className="bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs">
                  <div className="text-slate-200">{f.note}</div>
                  <div className="text-[10px] text-slate-500 mt-1">
                    {f.operator_name} · {f.created_at}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 新增 WA 账号弹窗 */}
      {showAddWA && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">绑定 WhatsApp 账号</h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">账号备注名</label>
                <input
                  value={newWAName}
                  onChange={(e) => setNewWAName(e.target.value)}
                  placeholder="例如：北美大客户1号"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">接入模式</label>
                <select
                  value={newWAMode}
                  onChange={(e) => setNewWAMode(e.target.value as 'baileys' | 'demo')}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
                >
                  <option value="baileys">真实 WhatsApp 扫码登录（Baileys 协议）</option>
                  <option value="demo">本地演示号（用于测试翻译与 AI 自动接管）</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowAddWA(false)}
                className="px-4 py-2 text-xs rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleAddWA}
                className="px-4 py-2 text-xs rounded-lg bg-emerald-600 text-white cursor-pointer"
              >
                确定添加
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp 扫码弹窗 */}
      {qrModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-xl p-6 text-center space-y-4 max-w-xs w-full">
            <h3 className="text-base font-semibold text-white">手机 WhatsApp 扫码绑定</h3>
            <img src={qrModal.qr} alt="WhatsApp QR" className="w-56 h-56 mx-auto rounded-lg bg-white p-2" />
            <p className="text-xs text-slate-400">打开手机 WhatsApp → 已关联设备 → 关联设备 → 扫描此二维码</p>
            <button
              onClick={() => setQrModal(null)}
              className="w-full py-2 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
            >
              关闭窗口
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
