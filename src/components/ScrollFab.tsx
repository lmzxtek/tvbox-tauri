// 右下角快捷滚动按钮：到顶 / 到底
// 到顶 -> 平滑滚回页面顶部；到底 -> 平滑滚到当前列表底部
// 仅在可滚动且距顶/底超过阈值时按需显示，滚动过程中保持实时可见
import { useEffect, useState } from "react";

interface Props {
  /** 滚动容器选择器，默认主内容区 */
  containerSelector?: string;
  /** 距顶/底超过多少像素才显示对应按钮 */
  threshold?: number;
}

export default function ScrollFab({
  containerSelector = ".main",
  threshold = 240,
}: Props) {
  const [vis, setVis] = useState({ top: false, bottom: false });

  useEffect(() => {
    const el = document.querySelector<HTMLElement>(containerSelector);
    if (!el) return;
    const sync = () => {
      const maxScroll = el.scrollHeight - el.clientHeight;
      const top = el.scrollTop > threshold;
      const bottom = maxScroll - el.scrollTop > threshold;
      setVis((prev) =>
        prev.top === top && prev.bottom === bottom ? prev : { top, bottom }
      );
    };
    sync();
    const timer = window.setTimeout(sync, 300);
    el.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync, { passive: true });
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      ro?.disconnect();
    };
  }, [containerSelector, threshold]);

  const smoothJump = (toBottom: boolean) => {
    const el = document.querySelector<HTMLElement>(containerSelector);
    if (!el) return;
    const target = toBottom
      ? Math.max(0, el.scrollHeight - el.clientHeight)
      : 0;
    const before = el.scrollTop;
    if (Math.abs(target - before) < 2) return;
    el.scrollTo({ top: target, behavior: "smooth" });
    // rAF 被节流或原生平滑滚动不可用时兜底，确保一定能到达目标位置
    window.setTimeout(() => {
      if (Math.abs(el.scrollTop - target) > 4 && Math.abs(el.scrollTop - before) < 4) {
        el.scrollTop = target;
      }
    }, 400);
  };

  if (!vis.top && !vis.bottom) return null;

  return (
    <div className="scroll-fab" aria-label="快捷滚动">
      {vis.top && (
        <button
          type="button"
          className="scroll-fab-btn"
          title="回到顶部"
          aria-label="到顶：回到顶部"
          onClick={(e) => {
            e.currentTarget.blur();
            smoothJump(false);
          }}
        >
          <span className="scroll-fab-icon">↑</span>
          <span>到顶</span>
        </button>
      )}
      {vis.bottom && (
        <button
          type="button"
          className="scroll-fab-btn"
          title="滚动到底部"
          aria-label="到底：滚动到底部"
          onClick={(e) => {
            e.currentTarget.blur();
            smoothJump(true);
          }}
        >
          <span className="scroll-fab-icon">↓</span>
          <span>到底</span>
        </button>
      )}
    </div>
  );
}
