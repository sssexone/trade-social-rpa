import { useEffect, useState } from 'react';
import { Bot, Plus, Play, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface Persona {
  id: number;
  name: string;
  system_prompt: string;
  knowledge_base: string;
}

export default function AIKnowledge() {
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [knowledgeBase, setKnowledgeBase] = useState('');
  const [saving, setSaving] = useState(false);

  // 沙盒测试
  const [testInput, setTestInput] = useState('Hi, what is your MOQ and do you have CE certificate for Germany?');
  const [testReply, setTestReply] = useState('');
  const [testing, setTesting] = useState(false);

  async function load() {
    const res = await apiFetch<{ personas: Persona[] }>('/api/ai/personas');
    setPersonas(res.personas);
    if (!selectedId && res.personas.length > 0) {
      selectPersona(res.personas[0]);
    }
  }

  function selectPersona(p: Persona) {
    setSelectedId(p.id);
    setName(p.name);
    setSystemPrompt(p.system_prompt);
    setKnowledgeBase(p.knowledge_base);
    setTestReply('');
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function handleCreate() {
    const res = await apiFetch<{ id: number }>('/api/ai/personas', {
      method: 'POST',
      body: JSON.stringify({
        name: `新 AI 客服人设 #${personas.length + 1}`,
        system_prompt: '你是专业外贸销售顾问，请用礼貌简洁的英文回复海外客户询盘并引导留下采购数量。',
        knowledge_base: '【主营产品】\n【起订量 MOQ】\n【交期与物流】',
      }),
    });
    const list = await apiFetch<{ personas: Persona[] }>('/api/ai/personas');
    setPersonas(list.personas);
    const created = list.personas.find((p) => p.id === res.id);
    if (created) selectPersona(created);
  }

  async function handleSave() {
    if (!selectedId) return;
    setSaving(true);
    try {
      await apiFetch(`/api/ai/personas/${selectedId}`, {
        method: 'PUT',
        body: JSON.stringify({ name, system_prompt: systemPrompt, knowledge_base: knowledgeBase }),
      });
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    if (!confirm('确认删除该 AI 客服知识库？')) return;
    await apiFetch(`/api/ai/personas/${id}`, { method: 'DELETE' });
    setSelectedId(null);
    await load();
  }

  async function handleTest() {
    if (!selectedId || !testInput.trim()) return;
    setTesting(true);
    try {
      const res = await apiFetch<{ reply: string }>(`/api/ai/personas/${selectedId}/test`, {
        method: 'POST',
        body: JSON.stringify({ message: testInput }),
      });
      setTestReply(res.reply);
    } catch (err) {
      setTestReply(`测试出错: ${err instanceof Error ? err.message : '未知错误'}`);
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="h-full flex overflow-hidden">
      <div className="w-64 border-r border-slate-800 bg-slate-900/60 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <span className="text-sm font-semibold text-white flex items-center gap-1.5">
            <Bot className="w-4 h-4 text-violet-400" />
            AI 客服库
          </span>
          <button
            onClick={handleCreate}
            className="p-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="p-2 space-y-1.5 flex-1 overflow-y-auto">
          {personas.map((p) => (
            <div
              key={p.id}
              onClick={() => selectPersona(p)}
              className={`p-3 rounded-lg border text-xs cursor-pointer flex items-center justify-between ${
                selectedId === p.id
                  ? 'bg-violet-600/15 border-violet-500/40 text-white'
                  : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              <span className="truncate font-medium">{p.name}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete(p.id);
                }}
                className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {selectedId ? (
          <>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">编辑 AI 客服人设与产品知识库</h2>
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {saving ? '保存中...' : '保存配置'}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">人设名称</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">系统提示词（System Prompt）</label>
                  <textarea
                    rows={5}
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-xs text-slate-100 leading-relaxed"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">企业产品与报价知识库（自动注入 AI 上下文）</label>
                  <textarea
                    rows={8}
                    value={knowledgeBase}
                    onChange={(e) => setKnowledgeBase(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-xs text-slate-100 leading-relaxed"
                  />
                </div>
              </div>

              {/* 沙盒演练 */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="text-sm font-semibold text-white">AI 话术沙盒演练</div>
                  <p className="text-xs text-slate-400">
                    输入模拟海外买家的询盘消息，验证 AI 是否按知识库内容专业回复（未填 API Key 时自动运行本地演示模式）。
                  </p>
                  <textarea
                    rows={3}
                    value={testInput}
                    onChange={(e) => setTestInput(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 text-xs text-white"
                  />
                  <button
                    onClick={handleTest}
                    disabled={testing}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {testing ? 'AI 思考中...' : '开始演练'}
                  </button>
                </div>

                <div className="flex-1 bg-slate-950 border border-slate-800 rounded-lg p-4 text-xs text-emerald-300 whitespace-pre-wrap">
                  {testReply || '点击“开始演练”后，AI 模拟回复将显示在这里...'}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="text-sm text-slate-500">请先在左侧选择或创建一个 AI 客服人设</div>
        )}
      </div>
    </div>
  );
}
