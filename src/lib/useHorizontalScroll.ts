// 所有水平滚动区域统一交互：滚轮转横向 / 禁用中键自动滚动 / 左键拖动滚动且不误触发单击
import { useEffect } from "react";

const SCROLLABLE_SELECTOR = ".hscroll, .settings-tabs";
const DRAG_THRESHOLD = 5;

export function useHorizontalScroll() {
  useEffect(() => {
    const findList = (target: EventTarget | null) =>
      target instanceof HTMLElement
        ? target.closest<HTMLElement>(SCROLLABLE_SELECTOR)
        : null;

    const syncDraggable = (list: HTMLElement) => {
      list.classList.toggle(
        "hscroll-draggable",
        list.scrollWidth > list.clientWidth + 1
      );
    };

    const syncAll = () => {
      document
        .querySelectorAll<HTMLElement>(SCROLLABLE_SELECTOR)
        .forEach(syncDraggable);
    };
    syncAll();
    window.addEventListener("resize", syncAll);

    let drag: {
      list: HTMLElement;
      startX: number;
      startLeft: number;
      moved: boolean;
    } | null = null;
    let suppressClick = false;
    let suppressTimer: number | undefined;

    const onWheel = (e: WheelEvent) => {
      const list = findList(e.target);
      if (!list) return;
      syncDraggable(list);
      // 中键按住时的滚轮滚动同样禁用
      if (e.buttons === 4) {
        e.preventDefault();
        return;
      }
      // 内容未横向溢出时交给页面默认滚动
      if (list.scrollWidth <= list.clientWidth + 1) return;
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? list.clientWidth : 1;
      // 向下滚 -> 向右看（scrollLeft 增大）；向上滚 -> 向左看；触控板横向手势同样生效
      const raw =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const delta = raw * unit;
      if (!delta) return;
      const max = list.scrollWidth - list.clientWidth;
      // 到达左右边界时释放事件，恢复页面纵向滚动
      if (
        (list.scrollLeft <= 0 && delta < 0) ||
        (list.scrollLeft >= max - 1 && delta > 0)
      ) {
        return;
      }
      e.preventDefault();
      list.scrollLeft = Math.min(max, Math.max(0, list.scrollLeft + delta));
    };

    const onMouseDown = (e: MouseEvent) => {
      const list = findList(e.target);
      if (!list) return;
      syncDraggable(list);
      suppressClick = false;
      if (e.button === 1) {
        // 禁用鼠标中键触发的自动滚动
        e.preventDefault();
        return;
      }
      if (e.button !== 0 || list.scrollWidth <= list.clientWidth + 1) return;
      drag = { list, startX: e.clientX, startLeft: list.scrollLeft, moved: false };
    };

    const onAuxClick = (e: MouseEvent) => {
      if (e.button === 1 && findList(e.target)) e.preventDefault();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (e.buttons === 4) {
        e.preventDefault();
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD) return;
      if (!drag.moved) {
        drag.moved = true;
        drag.list.classList.add("hscroll-dragging");
      }
      const max = drag.list.scrollWidth - drag.list.clientWidth;
      drag.list.scrollLeft = Math.min(max, Math.max(0, drag.startLeft - dx));
      e.preventDefault();
    };

    const endDrag = () => {
      if (!drag) return;
      if (drag.moved) {
        // 拖动结束后短暂拦截 click，避免误触发卡片/按钮点击
        suppressClick = true;
        clearTimeout(suppressTimer);
        suppressTimer = window.setTimeout(() => {
          suppressClick = false;
        }, 150);
      }
      drag.list.classList.remove("hscroll-dragging");
      drag = null;
    };

    const onClickCapture = (e: MouseEvent) => {
      if (!suppressClick) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick = false;
    };

    const onDragStart = (e: DragEvent) => {
      if (findList(e.target)) e.preventDefault();
    };

    document.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("auxclick", onAuxClick);
    document.addEventListener("dragstart", onDragStart);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", endDrag);
    document.addEventListener("click", onClickCapture, true);
    return () => {
      window.removeEventListener("resize", syncAll);
      document.removeEventListener("wheel", onWheel);
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("auxclick", onAuxClick);
      document.removeEventListener("dragstart", onDragStart);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", endDrag);
      document.removeEventListener("click", onClickCapture, true);
      clearTimeout(suppressTimer);
      drag?.list.classList.remove("hscroll-dragging");
    };
  }, []);
}
