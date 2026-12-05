import { db, getSetting } from '../db/database.js';

export interface AIPersonaRow {
  id: number;
  name: string;
  system_prompt: string;
  knowledge_base: string;
  is_active: number;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

async function callOpenAICompatible(messages: ChatMessage[]): Promise<string | null> {
  const apiKey = getSetting('ai_api_key', '').trim();
  const baseUrl = getSetting('ai_base_url', 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  const model = getSetting('ai_model', 'gpt-4o-mini').trim();

  if (!apiKey) return null;

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.4,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`AI API 请求失败 (${res.status}): ${errText.slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content?.trim() || null;
}

export async function translateText(text: string, targetLang: string): Promise<string> {
  if (!text.trim()) return '';
  const langLabelMap: Record<string, string> = {
    zh: '简体中文',
    en: 'English',
    de: 'German',
    es: 'Spanish',
    fr: 'French',
    ar: 'Arabic',
    pt: 'Portuguese',
    ja: 'Japanese',
  };
  const targetLabel = langLabelMap[targetLang] || targetLang;

  try {
    const translated = await callOpenAICompatible([
      {
        role: 'system',
        content: `You are a professional B2B foreign trade translator. Translate the user's message naturally into ${targetLabel}. Output ONLY the translated text without explanations.`,
      },
      { role: 'user', content: text },
    ]);
    if (translated) return translated;
  } catch (err) {
    console.warn('[AI Translate] API 调用失败，回退演示翻译:', err);
  }

  // 未配置 API Key 时的内置演示翻译（避免报错卡死流程）
  if (targetLang === 'zh') {
    return `[演示译文·未配置AI Key] ${text}`;
  }
  return `[Demo ${targetLabel}] ${text}`;
}

export async function generateAIReply(options: {
  personaId?: number | null;
  history: Array<{ direction: 'in' | 'out'; content: string }>;
  incomingMessage: string;
  targetLang?: string;
}): Promise<string> {
  const persona = options.personaId
    ? (db.prepare('SELECT * FROM ai_personas WHERE id = ?').get(options.personaId) as AIPersonaRow | undefined)
    : (db.prepare('SELECT * FROM ai_personas WHERE is_active = 1 LIMIT 1').get() as AIPersonaRow | undefined);

  const systemPrompt = [
    persona?.system_prompt || 'You are a helpful foreign trade sales specialist.',
    persona?.knowledge_base ? `\n\n【企业产品与政策知识库】\n${persona.knowledge_base}` : '',
    options.targetLang
      ? `\n\n请务必使用语言代码 "${options.targetLang}"（与客户一致的语言）简洁专业地回复。`
      : '\n\n请自动匹配客户的语种进行专业回复。',
  ].join('');

  const chatHistory: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  for (const h of options.history.slice(-8)) {
    chatHistory.push({
      role: h.direction === 'in' ? 'user' : 'assistant',
      content: h.content,
    });
  }
  chatHistory.push({ role: 'user', content: options.incomingMessage });

  try {
    const reply = await callOpenAICompatible(chatHistory);
    if (reply) return reply;
  } catch (err) {
    console.warn('[AI Reply] API 调用失败，回退知识库演示回复:', err);
  }

  // 无 API Key 时的本地知识库演示回复
  const lower = options.incomingMessage.toLowerCase();
  if (lower.includes('price') || lower.includes('quote') || lower.includes('moq') || lower.includes('报价')) {
    return 'Thank you for your inquiry! Our MOQ is 50 pcs with CE/RoHS/UL certifications, and sample orders ship within 3-5 days. Could you share your target quantity and destination city so I can prepare a formal DDP quote for you?';
  }
  if (lower.includes('ce') || lower.includes('cert') || lower.includes('zertifikat')) {
    return 'Yes! All our products come with full CE, RoHS, and UL certifications. I can send you the test reports and product catalog right away—may I have your email or preferred model?';
  }
  return `Thanks for reaching out! Based on our factory catalog (${persona?.name || 'Sales Team'}), we support OEM/ODM customization and fast global shipping. Let me know your target quantity and specs so I can assist you right away.`;
}
