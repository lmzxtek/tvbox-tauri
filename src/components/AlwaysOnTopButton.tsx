import { useState } from "react";
import { api } from "../api";
import { useApp } from "../store";

/** 右上角浮动窗口置顶按钮：position: fixed，不参与页面布局 */
export default function AlwaysOnTopButton() {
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
      className={`float-pin-btn ${onTop ? "on" : ""}`}
      onClick={toggle}
      disabled={busy}
      title={onTop ? "取消窗口置顶" : "窗口置顶"}
      aria-label={onTop ? "取消窗口置顶" : "窗口置顶"}
      aria-pressed={onTop}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 3h6l-1 5 3 3v2H7v-2l3-3-1-5Z" fill={onTop ? "currentColor" : "none"} />
        <path d="M12 13v8" />
      </svg>
    </button>
  );
}
