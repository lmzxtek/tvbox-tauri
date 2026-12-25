// 右下角快捷滚动图标按钮（回到顶部 / 回到底部）
//
// 设计规范：
// - 图标形式：纯线条 SVG 方向箭头（stroke-width 2，圆角端点），无文字；
//   title / aria-label 提供中文提示与无障碍语义。
// - 尺寸：桌面 36×36px 圆形、图标 16×16px；≤1024px 34×34px；≤720px 32×32px、图标 14×14px。
// - 透明度：默认 opacity 0.78（0.70–0.85 区间），背景半透明 + 8px 毛玻璃；
//   悬停 1，按下 0.88，以减轻对列表内容的遮挡。
// - 反馈：悬停上浮 2px、主题色描边/图标与阴影加深；按下缩放 0.92；
//   键盘聚焦显示焦点环；出现时 0.18s 淡入。
// - 显隐条件：仅当滚动容器可滚动（超出 > 240px）时；
//   「回到顶部」在 scrollTop > 240px 显示，「回到底部」在距底 > 240px 显示，
//   通过 scroll / resize / ResizeObserver 实时同步，到达边界后自动隐藏。
// - 适配：position: fixed 脱离文档流，容器 pointer-events: none 仅按钮可点，
//   不阻断列表点击；右下角边距随屏幕尺寸收缩。
import { useEffect, useState } from "react";

interface Props {
  /** 滚动容器选择器，默认主内容区 */
  containerSelector?: string;
  /** 距顶/底超过多少像素才显示对应按钮 */
  threshold?: number;
}

const ARROW_UP = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 19V5" />
    <path d="M5 12l7-7 7 7" />
  </svg>
);

const ARROW_DOWN = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 5v14" />
    <path d="M19 12l-7 7-7-7" />
  </svg>
);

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
          aria-label="回到顶部"
          onClick={(e) => {
            e.currentTarget.blur();
            smoothJump(false);
          }}
        >
          {ARROW_UP}
        </button>
      )}
      {vis.bottom && (
        <button
          type="button"
          className="scroll-fab-btn"
          title="回到底部"
          aria-label="回到底部"
          onClick={(e) => {
            e.currentTarget.blur();
            smoothJump(true);
          }}
        >
          {ARROW_DOWN}
        </button>
      )}
    </div>
  );
}
