import { useEffect, useLayoutEffect, useRef } from "react";
import {
  HashRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";
import { useApp, useScrollMemory } from "./store";
import { api } from "./api";
import { useHorizontalScroll } from "./lib/useHorizontalScroll";
import Sidebar from "./components/Sidebar";
import Icon from "./components/Icon";
import Home from "./pages/Home";
import Browse from "./pages/Browse";
import Sources from "./pages/Sources";
import Search from "./pages/Search";
import Detail from "./pages/Detail";
import Play from "./pages/Play";
import Live from "./pages/Live";
import LocalPlay from "./pages/LocalPlay";
import Favorites from "./pages/Favorites";
import History from "./pages/History";
import Settings from "./pages/Settings";

// 按路由记录并恢复 .main 滚动位置（仅会话内有效，刷新后归零）
function ScrollMemory() {
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const main = document.querySelector<HTMLElement>(".main");
    mainRef.current = main;
    if (!main) return;
    const onScroll = () =>
      useScrollMemory.getState().set(pathname, main.scrollTop);
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => main.removeEventListener("scroll", onScroll);
  }, [pathname]);

  useLayoutEffect(() => {
    const main = mainRef.current ?? document.querySelector<HTMLElement>(".main");
    if (!main) return;
    main.scrollTop = useScrollMemory.getState().get(pathname);
  }, [pathname]);

  return null;
}

export default function App() {
  const { toasts, reloadAll, settings } = useApp();

  // 全局 Horizontal 区域交互：禁用中键、支持拖动滚动且不误触发单击
  useHorizontalScroll();

  useEffect(() => {
    reloadAll();
  }, [reloadAll]);

  // 广告过滤：开启自动更新时启动拉取并每小时静默刷新远程规则
  const adFilterEnabled = settings?.ad_filter_enabled;
  const autoUpdateRules = settings?.ad_filter?.auto_update_rules;
  const remoteRulesUrl = settings?.ad_filter?.remote_rules_url;
  useEffect(() => {
    if (!adFilterEnabled || !autoUpdateRules || !remoteRulesUrl) return;
    let alive = true;
    const run = () => {
      api
        .fetchAdRules(remoteRulesUrl)
        .then((payload) =>
          alive ? useApp.getState().applyAdRules(payload, remoteRulesUrl) : null
        )
        .catch(() => undefined);
    };
    run();
    const timer = setInterval(run, 60 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [adFilterEnabled, autoUpdateRules, remoteRulesUrl]);

  return (
    <HashRouter>
      <div className="app">
        <Sidebar />
        <main className="main">
          <ScrollMemory />
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/browse" element={<Browse />} />
            <Route path="/sources" element={<Sources />} />
            <Route path="/search" element={<Search />} />
            <Route path="/detail/:siteKey/:vodId" element={<Detail />} />
            <Route path="/play/:siteKey/:vodId" element={<Play />} />
            <Route path="/live" element={<Live />} />
            <Route path="/local" element={<LocalPlay />} />
            <Route path="/favorites" element={<Favorites />} />
            <Route path="/history" element={<History />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <div className="toast-wrap" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.kind}`}>
              <Icon
                name={
                  t.kind === "error"
                    ? "alert"
                    : t.kind === "success"
                      ? "check"
                      : "info"
                }
                size="sm"
              />
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      </div>
    </HashRouter>
  );
}
