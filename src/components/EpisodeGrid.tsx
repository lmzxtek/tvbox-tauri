import { useEffect, useState } from "react";
import Icon from "./Icon";
import type { Episode } from "../types";

/** 每 50 集一组 */
export const EPISODE_GROUP_SIZE = 50;

interface Props {
  episodes: Episode[];
  /** 当前播放集索引（Play 页高亮用；变化时自动切到所在分组） */
  activeIndex?: number;
  onSelect: (index: number) => void;
  /** 额外网格样式，如 Play 侧栏的 side-ep-grid */
  className?: string;
}

// 选集网格：默认按原始集序倒序；超过 50 集时按每 50 集分组切换展示
export default function EpisodeGrid({
  episodes,
  activeIndex = -1,
  onSelect,
  className = "",
}: Props) {
  const [desc, setDesc] = useState(true);
  const total = episodes.length;
  const groupCount = Math.ceil(total / EPISODE_GROUP_SIZE);
  const [group, setGroup] = useState(() => Math.max(0, groupCount - 1));
  const safeGroup = Math.min(group, Math.max(0, groupCount - 1));

  const toggleSort = () => setDesc((v) => !v);

  // 播放进度跨组衔接时，自动切到当前集所在分组
  useEffect(() => {
    if (activeIndex < 0 || activeIndex >= total) return;
    const gi = Math.floor(activeIndex / EPISODE_GROUP_SIZE);
    if (gi !== safeGroup) setGroup(gi);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, total]);

  const start = safeGroup * EPISODE_GROUP_SIZE;
  const end = Math.min(total, start + EPISODE_GROUP_SIZE);
  // 按原始索引排序，避免「第10集」按字符串排到「第2集」前
  const indices = Array.from({ length: end - start }, (_, i) => start + i);
  if (desc) indices.reverse();

  return (
    <div>
      <div className="episode-toolbar">
        <h3>选集</h3>
        <button
          type="button"
          className={`chip mini ${desc ? "active" : ""}`}
          aria-pressed={desc}
          title={
            desc
              ? "当前倒序（新集在前），点击切换为正序"
              : "当前正序（旧集在前），点击切换为倒序"
          }
          onClick={toggleSort}
        >
          <Icon name="sort" size="xs" />
          {desc ? "倒序" : "正序"}
        </button>
        <div className="spacer" />
        <span className="section-hint tabular">共 {total} 集</span>
      </div>

      {groupCount > 1 && (
        <div className="episode-groups" aria-label="选集分组">
          <span className="section-hint">分组</span>
          {Array.from({ length: groupCount }, (_, gi) => {
            const from = gi * EPISODE_GROUP_SIZE + 1;
            const to = Math.min(total, (gi + 1) * EPISODE_GROUP_SIZE);
            return (
              <button
                key={gi}
                type="button"
                className={`chip mini ${gi === safeGroup ? "active" : ""}`}
                title={`第 ${from}–${to} 集`}
                onClick={() => setGroup(gi)}
              >
                {from}-{to}
              </button>
            );
          })}
        </div>
      )}

      <div className={`ep-grid ${className}`.trim()}>
        {indices.map((ei) => {
          const ep = episodes[ei];
          return (
            <button
              key={ei}
              type="button"
              className={`ep-btn ${ei === activeIndex ? "active" : ""}`}
              onClick={() => onSelect(ei)}
              title={ep.url}
            >
              {ep.name}
              {ep.is_web && <span className="web-flag">WEB</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
