import { useEffect, useState } from 'react';
import { Bot, Globe2, LogOut, MessageSquare, ShieldCheck } from 'lucide-react';
import { apiFetch, clearToken, getToken, type UserInfo } from './lib/api';
import LoginPage from './pages/LoginPage';
import SocialRPA from './pages/SocialRPA';
import WhatsAppInbox from './pages/WhatsAppInbox';
import AIKnowledge from './pages/AIKnowledge';
import TeamSettings from './pages/TeamSettings';

type NavKey = 'whatsapp' | 'social' | 'ai' | 'settings';

export default function App() {
  const [user, setUser] = useState<UserInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [nav, setNav] = useState<NavKey>('whatsapp');

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setChecking(false);
      return;
    }
    apiFetch<{ user: UserInfo }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => clearToken())
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400 text-sm">
        正在加载工作台...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={(u) => setUser(u)} />;
  }

  const isAdmin = user.role === 'admin';

  function handleLogout() {
    clearToken();
    setUser(null);
    setNav('whatsapp');
  }

  return (
    <div className="h-screen w-screen bg-slate-950 text-slate-100 flex overflow-hidden">
      {/* 左侧导航栏 */}
      <aside className="w-18 bg-slate-900 border-r border-slate-800 flex flex-col items-center py-4 justify-between shrink-0">
        <div className="flex flex-col items-center gap-3 w-full px-2">
          <div
            className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-2"
            title="外贸社媒 RPA 工作台"
          >
            <Globe2 className="w-5 h-5" />
          </div>

          <button
            onClick={() => setNav('whatsapp')}
            title="WhatsApp 聚合客服"
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition cursor-pointer ${
              nav === 'whatsapp'
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/25'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <MessageSquare className="w-5 h-5" />
          </button>

          {isAdmin && (
            <>
              <button
                onClick={() => setNav('social')}
                title="社媒 RPA 浏览器采集"
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition cursor-pointer ${
                  nav === 'social'
                    ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/25'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Globe2 className="w-5 h-5" />
              </button>

              <button
                onClick={() => setNav('ai')}
                title="AI 客服知识库"
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition cursor-pointer ${
                  nav === 'ai'
                    ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/25'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Bot className="w-5 h-5" />
              </button>

              <button
                onClick={() => setNav('settings')}
                title="子客服与防飞单设置"
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition cursor-pointer ${
                  nav === 'settings'
                    ? 'bg-sky-600 text-white shadow-lg shadow-sky-600/25'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <ShieldCheck className="w-5 h-5" />
              </button>
            </>
          )}
        </div>

        <div className="flex flex-col items-center gap-3">
          <div
            className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-bold text-emerald-400"
            title={`${user.display_name} (${user.role})`}
          >
            {user.display_name.slice(0, 1)}
          </div>
          <button
            onClick={handleLogout}
            title="退出登录"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* 主内容区 */}
      <main className="flex-1 min-w-0 h-full overflow-hidden">
        {nav === 'whatsapp' && <WhatsAppInbox user={user} />}
        {nav === 'social' && isAdmin && <SocialRPA />}
        {nav === 'ai' && isAdmin && <AIKnowledge />}
        {nav === 'settings' && isAdmin && <TeamSettings />}
      </main>
    </div>
  );
}
