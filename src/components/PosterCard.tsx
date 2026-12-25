import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import Icon from "./Icon";
import type { VideoCard, HistoryItem } from "../types";

interface Props {
  card: Pick<
    VideoCard,
    "site_key" | "site_name" | "vod_id" | "name" | "pic" | "remarks"
  >;
  showSite?: boolean;
  progress?: HistoryItem; // 历史进度（可选）
  width?: number;
  /** 自定义点击行为（不传则跳详情页） */
  onClick?: () => void;
  /** 右上角操作按钮区（点击不触发卡片跳转） */
  actions?: ReactNode;
  /** 卡片底部附加区（如「继续」按钮，点击不触发卡片跳转） */
  footer?: ReactNode;
}

export default function PosterCard({
  card,
  showSite,
  progress,
  width,
  onClick,
  actions,
  footer,
}: Props) {
  const nav = useNavigate();
  const pct =
    progress && progress.duration_sec > 0
      ? Math.min(100, (progress.position_sec / progress.duration_sec) * 100)
      : 0;

  return (
    <div
      className={`poster-card ${actions ? "has-actions" : ""}`}
      style={width ? { width, flexShrink: 0 } : undefined}
      onClick={onClick ?? (() => nav(`/detail/${card.site_key}/${card.vod_id}`))}
      title={card.name}
    >
      <div className="cover-wrap">
        {card.pic ? (
          <img
            className="cover"
            src={card.pic}
            alt={card.name}
            loading="lazy"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = "none";
            }}
          />
        ) : (
          <div className="cover-empty"><Icon name="play" /></div>
        )}
        {card.remarks && <span className="remarks-badge">{card.remarks}</span>}
        {showSite && <span className="site-badge">{card.site_name}</span>}
        {actions && (
          <div className="card-actions" onClick={(e) => e.stopPropagation()}>
            {actions}
          </div>
        )}
        {footer && (
          <div className="card-footer" onClick={(e) => e.stopPropagation()}>
            {footer}
          </div>
        )}
      </div>
      {pct > 0 && (
        <div className="progress-bar">
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="info">
        <div className="title">{card.name}</div>
        <div className="meta">
          {progress?.episode_name
            ? `看到 ${progress.episode_name}`
            : progress?.remarks || card.remarks || "\u00A0"}
        </div>
      </div>
    </div>
  );
}
