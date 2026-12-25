import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useApp, usePlayback } from "../store";

const items: { to: string; label: string; icon: string }[] = [
  { to: "/", label: "首页", icon: "⌂" },
  { to: "/browse", label: "分类", icon: "▦" },
  { to: "/search", label: "聚搜索", icon: "⌕" },
  { to: "/sources", label: "影视源", icon: "▤" },
  { to: "/live", label: "直播", icon: "◉" },
  { to: "/local", label: "本地", icon: "▶" },
  { to: "/favorites", label: "收藏", icon: "♥" },
  { to: "/history", label: "历史", icon: "↺" },
];

const COLLAPSE_KEY = "tvbox.sidebar.collapsed";

export default function Sidebar() {
  const nav = useNavigate();
  const active = useApp((s) => s.state?.activeConfig);
  const subName = active?.name ?? "未选择订阅";
  const { pipActive, playing, title, route, togglePlay } = usePlayback();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // 忽略无存储权限场景
      }
      return next;
    });
  };

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="logo">
        TV<span>Box</span>
      </div>
      <nav>
        {items.map((it) => (
          <NavLink
            key={it.to}
            to={it.to}
            end={it.to === "/"}
            title={collapsed ? it.label : undefined}
            className={({ isActive }) => (isActive ? "active" : "")}
          >
            <span className="nav-icon">{it.icon}</span>
            <span className="nav-label">{it.label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="sub-note">
        当前订阅
        <br />
        {subName}
        <br />
        <span style={{ fontSize: 11 }}>Tauri 2 · Rust · React</span>
      </div>
      <div className="sidebar-bottom">
        {pipActive && (
          <button
            type="button"
            className="sidebar-pip-btn"
            onClick={() => togglePlay?.()}
            onDoubleClick={() => route && nav(route)}
            title={`${playing ? "播放中" : "已暂停"}：${title || "画中画"}（点击${playing ? "暂停" : "播放"}，双击返回播放页）`}
            aria-label={playing ? "画中画播放中，点击暂停" : "画中画已暂停，点击播放"}
            aria-pressed={playing}
          >
            <span className="nav-icon">{playing ? "⏸" : "▶"}</span>
            <span className="nav-label">{playing ? "播放中" : "已暂停"}</span>
          </button>
        )}
        <NavLink
          to="/settings"
          title={collapsed ? "设置" : undefined}
          className={({ isActive }) => (isActive ? "active" : "")}
        >
          <span className="nav-icon">⚙</span>
          <span className="nav-label">设置</span>
        </NavLink>
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={toggleCollapsed}
          title={collapsed ? "展开侧边栏" : "收起侧边栏"}
          aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
          aria-expanded={!collapsed}
        >
          <span className="nav-icon">{collapsed ? "»" : "«"}</span>
          <span className="nav-label">{collapsed ? "展开" : "收起"}</span>
        </button>
      </div>
    </aside>
  );
}
