import { useEffect, useState } from "react";
import Icon from "./Icon";

export interface AdFilterBubbleData {
  id: number;
  text: string;
  detail?: string;
}

interface Props {
  data: AdFilterBubbleData | null;
  /** 自动消失时长（毫秒） */
  duration?: number;
  onClose: () => void;
}

/** 广告过滤成功气泡提示：自动消失，也可点击 × 手动关闭 */
export default function AdFilterBubble({
  data,
  duration = 4500,
  onClose,
}: Props) {
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setLeaving(false);
    const fade = setTimeout(() => setLeaving(true), duration);
    const remove = setTimeout(onClose, duration + 220);
    return () => {
      clearTimeout(fade);
      clearTimeout(remove);
    };
  }, [data, duration, onClose]);

  if (!data) return null;

  return (
    <div
      className={`ad-filter-bubble ${leaving ? "leaving" : ""}`}
      role="status"
      aria-live="polite"
    >
      <span className="ad-filter-bubble-icon" aria-hidden="true">
        <Icon name="check" size="xs" />
      </span>
      <div className="ad-filter-bubble-body">
        <div className="ad-filter-bubble-title">{data.text}</div>
        {data.detail && <div className="ad-filter-bubble-sub">{data.detail}</div>}
      </div>
      <button
        type="button"
        className="ad-filter-bubble-close"
        onClick={onClose}
        aria-label="关闭提示"
        title="关闭提示"
      >
        <Icon name="close" size="sm" />
      </button>
    </div>
  );
}
