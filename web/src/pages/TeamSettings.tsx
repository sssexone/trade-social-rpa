import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, UserPlus, Users, Save } from 'lucide-react';
import { apiFetch, type UserInfo } from '../lib/api';

interface SettingsData {
  ai_base_url: string;
  ai_api_key_set: boolean;
  ai_api_key_preview: string;
  ai_model: string;
  mask_phone_for_agents: boolean;
  auto_translate_enabled: boolean;
}

export default function TeamSettings() {
  const [users, setUsers] = useState<UserInfo[]>([]);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [toast, setToast] = useState('');

  async function load() {
    const [uRes, sRes] = await Promise.all([
      apiFetch<{ users: UserInfo[] }>('/api/users'),
      apiFetch<SettingsData>('/api/settings'),
    ]);
    setUsers(uRes.users);
    setSettings(sRes);
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }

  async function handleSaveSettings() {
    if (!settings) return;
    await apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        ai_base_url: settings.ai_base_url,
        ai_api_key: apiKeyInput.trim() || undefined,
        ai_model: settings.ai_model,
        mask_phone_for_agents: settings.mask_phone_for_agents,
        auto_translate_enabled: settings.auto_translate_enabled,
      }),
    });
    setApiKeyInput('');
    await load();
    notify('系统与防飞单设置已保存');
  }

  async function handleCreateAgent() {
    if (!newUsername.trim() || !newPassword.trim()) return;
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          display_name: newDisplayName || newUsername,
          password: newPassword,
        }),
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      await load();
      notify('子客服账号已创建，可使用相同网址登录受限工作台');
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败');
    }
  }

  async function handleToggleUser(u: UserInfo) {
    const nextStatus = u.status === 'active' ? 'disabled' : 'active';
    await apiFetch(`/api/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await load();
    notify(`已${nextStatus === 'active' ? '启用' : '停用'}子客服 ${u.display_name}`);
  }

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6 max-w-5xl">
      <div>
        <h2 className="text-lg font-semibold text-white">子客服权限 · 防飞单安全 · 大模型设置</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          子客服登录同一工作台网址后，仅能查看管理员派单的会话，且号码在后端接口层直接脱敏防抓包
        </p>
      </div>

      {toast && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs">
          {toast}
        </div>
      )}

      {/* 防飞单 & 大模型配置 */}
      {settings && (
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              防飞单 & 大模型 API 配置
            </h3>
            <button
              onClick={handleSaveSettings}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              保存设置
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label className="flex items-center justify-between p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
              <div>
                <div className="font-medium text-white">开启子客服号码加密（防飞单）</div>
                <div className="text-slate-400 mt-0.5">隐藏客户 WhatsApp 中间号码，防止私加带走客户</div>
              </div>
              <input
                type="checkbox"
                checked={settings.mask_phone_for_agents}
                onChange={(e) => setSettings({ ...settings, mask_phone_for_agents: e.target.checked })}
                className="accent-emerald-500 w-4 h-4"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
              <div>
                <div className="font-medium text-white">收到外语消息自动翻译成中文</div>
                <div className="text-slate-400 mt-0.5">客户发来多语种消息时自动附带中文译文</div>
              </div>
              <input
                type="checkbox"
                checked={settings.auto_translate_enabled}
                onChange={(e) => setSettings({ ...settings, auto_translate_enabled: e.target.checked })}
                className="accent-emerald-500 w-4 h-4"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">AI API Base URL（兼容 OpenAI / DeepSeek / 中转）</label>
              <input
                value={settings.ai_base_url}
                onChange={(e) => setSettings({ ...settings, ai_base_url: e.target.value })}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">模型名称（Model）</label>
              <input
                value={settings.ai_model}
                onChange={(e) => setSettings({ ...settings, ai_model: e.target.value })}
                placeholder="gpt-4o-mini / deepseek-chat"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1 flex items-center gap-1">
                <KeyRound className="w-3 h-3 text-amber-400" />
                API Key（{settings.ai_api_key_set ? `已配置: ${settings.ai_api_key_preview}` : '未配置，当前为演示模式'}）
              </label>
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="留空则保持原值"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
              />
            </div>
          </div>
        </section>
      )}

      {/* 子客服账号管理 */}
      <section className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
          <Users className="w-4 h-4 text-sky-400" />
          子客服账号管理
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <input
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            placeholder="登录用户名（如 agent02）"
            className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
          />
          <input
            value={newDisplayName}
            onChange={(e) => setNewDisplayName(e.target.value)}
            placeholder="客服姓名（如 欧美客服-小李）"
            className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="初始密码"
            className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white"
          />
          <button
            onClick={handleCreateAgent}
            className="flex items-center justify-center gap-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg py-2 font-medium cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            新建子客服
          </button>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="text-slate-400 border-b border-slate-800">
            <tr>
              <th className="py-2.5">用户名</th>
              <th className="py-2.5">显示姓名</th>
              <th className="py-2.5">角色</th>
              <th className="py-2.5">状态</th>
              <th className="py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="py-3 font-mono text-white">{u.username}</td>
                <td className="py-3 text-slate-200">{u.display_name}</td>
                <td className="py-3">
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] ${
                      u.role === 'admin' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {u.role === 'admin' ? '主管理员' : '子客服'}
                  </span>
                </td>
                <td className="py-3">
                  <span className={u.status === 'active' ? 'text-emerald-400' : 'text-rose-400'}>
                    {u.status === 'active' ? '正常启用' : '已停用'}
                  </span>
                </td>
                <td className="py-3 text-right">
                  {u.role === 'agent' && (
                    <button
                      onClick={() => handleToggleUser(u)}
                      className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                    >
                      {u.status === 'active' ? '一键关停' : '恢复启用'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
