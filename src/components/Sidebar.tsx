import { useState } from "react";
import { NavLink } from "react-router-dom";
import { useApp } from "../store";
import AlwaysOnTopButton from "./AlwaysOnTopButton";
import Icon from "./Icon";
import type { IconName } from "./Icon";

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
}

const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "浏览",
    items: [
      { to: "/", label: "首页", icon: "home" },
      { to: "/browse", label: "分类", icon: "grid" },
      { to: "/search", label: "聚合搜索", icon: "search" },
      { to: "/live", label: "直播", icon: "tv" },
      { to: "/local", label: "本地", icon: "play" },
    ],
  },
  {
    label: "媒体库",
    items: [
      { to: "/favorites", label: "收藏", icon: "heart" },
      { to: "/history", label: "历史", icon: "history" },
      { to: "/sources", label: "影视源", icon: "layers" },
    ],
  },
];

const COLLAPSE_KEY = "tvbox.sidebar.collapsed";

export default function Sidebar() {
  const active = useApp((s) => s.state?.activeConfig);
  const subName = active?.name ?? "未选择订阅";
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
    <aside className={`sidebar ${collapsed ? "sidebar--collapsed" : ""}`}>
      <div className="sidebar__brand" title="TVBox Desktop">
        <span className="sidebar__brand-mark">
          <Icon name="play" filled />
        </span>
        <span className="sidebar__brand-text">
          TV<span>Box</span>
        </span>
      </div>

      <nav className="sidebar__nav" aria-label="主导航">
        {GROUPS.map((group) => (
          <div className="sidebar__group" key={group.label}>
            <div className="sidebar__group-label">{group.label}</div>
            {group.items.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                end={it.to === "/"}
                title={collapsed ? it.label : undefined}
                className={({ isActive }) =>
                  `sidebar__link ${isActive ? "active" : ""}`
                }
              >
                <Icon name={it.icon} />
                <span className="sidebar__label">{it.label}</span>
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar__footer">
        <div className="sidebar__subscription" title={subName}>
          <span className="sidebar__sub-dot" />
          <div className="sidebar__sub-text">
            <span className="sidebar__sub-label">当前订阅</span>
            <span className="sidebar__sub-name ellipsis">{subName}</span>
          </div>
        </div>
        <AlwaysOnTopButton collapsed={collapsed} />
        <NavLink
          to="/settings"
          title={collapsed ? "设置" : undefined}
          className={({ isActive }) =>
            `sidebar__link ${isActive ? "active" : ""}`
          }
        >
          <Icon name="settings" />
          <span className="sidebar__label">设置</span>
        </NavLink>
        <button
          type="button"
          className="sidebar__link"
          onClick={toggleCollapsed}
          title={collapsed ? "展开侧边栏" : "收起侧边栏"}
          aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
          aria-expanded={!collapsed}
        >
          <Icon name={collapsed ? "chevrons-right" : "chevrons-left"} />
          <span className="sidebar__label">{collapsed ? "展开" : "收起"}</span>
        </button>
      </div>
    </aside>
  );
}
