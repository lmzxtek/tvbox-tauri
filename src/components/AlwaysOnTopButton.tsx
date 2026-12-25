import { useState } from "react";
import { api } from "../api";
import { useApp } from "../store";
import Icon from "./Icon";

/** 窗口置顶开关：收纳于侧边栏工具区，避免浮动遮挡页面操作 */
export default function AlwaysOnTopButton({ collapsed }: { collapsed?: boolean }) {
  const [onTop, setOnTop] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useApp((s) => s.toast);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await api.setAlwaysOnTop(!onTop);
      setOnTop(next);
      toast(next ? "已开启窗口置顶" : "已取消窗口置顶", "success");
    } catch (e) {
      toast(`设置窗口置顶失败: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className={`sidebar__link ${onTop ? "on" : ""}`}
      onClick={toggle}
      disabled={busy}
      title={onTop ? "取消窗口置顶" : "窗口置顶"}
      aria-label={onTop ? "取消窗口置顶" : "窗口置顶"}
      aria-pressed={onTop}
    >
      <Icon name="pin" filled={onTop} />
      {!collapsed && <span className="sidebar__label">{onTop ? "取消置顶" : "窗口置顶"}</span>}
    </button>
  );
}
