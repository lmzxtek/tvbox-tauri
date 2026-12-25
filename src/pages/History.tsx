import { useNavigate } from "react-router-dom";
import { useApp } from "../store";
import { api } from "../api";
import PageHeader from "../components/PageHeader";
import Icon from "../components/Icon";

export default function History() {
  const nav = useNavigate();
  const { history, reloadHistory, toast } = useApp();

  return (
    <div className="page">
      <PageHeader
        title="观看历史"
        desc="最多保留 200 条，点击卡片从上次位置继续播放"
        actions={
          history.length > 0 && (
            <button
              className="btn danger"
              onClick={async () => {
                await api.clearHistory();
                toast("历史已清空");
                reloadHistory();
              }}
            >
              <Icon name="trash" size="sm" />
              清空历史
            </button>
          )
        }
      />

      {history.length === 0 ? (
        <div className="empty empty--panel">暂无观看记录</div>
      ) : (
        <div className="grid">
          {history.map((h) => {
            const pct =
              h.duration_sec > 0
                ? Math.min(100, (h.position_sec / h.duration_sec) * 100)
                : 0;
            return (
              <div
                key={`${h.site_key}-${h.vod_id}`}
                className="poster-card"
                onClick={() => nav(`/play/${h.site_key}/${h.vod_id}`)}
                title={h.name}
              >
                <div className="cover-wrap">
                  {h.pic ? (
                    <img
                      className="cover"
                      src={h.pic}
                      alt={h.name}
                      loading="lazy"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display =
                          "none";
                      }}
                    />
                  ) : (
                    <div className="cover-empty"><Icon name="play" /></div>
                  )}
                  {h.remarks && <span className="remarks-badge">{h.remarks}</span>}
                  <div className="card-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="card-action-btn danger"
                      title="删除记录"
                      aria-label="删除记录"
                      onClick={async () => {
                        await api.removeHistory(h.site_key, h.vod_id);
                        reloadHistory();
                      }}
                    >
                      <Icon name="close" size="sm" />
                    </button>
                  </div>
                  {pct > 0 && (
                    <div className="progress-bar">
                      <i style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <div className="info">
                  <div className="title">{h.name}</div>
                  <div className="meta">
                    {h.episode_name} ·{" "}
                    {Math.floor(h.position_sec / 60)}分
                    {Math.floor(h.position_sec % 60)}秒
                    {h.duration_sec > 0 &&
                      ` / ${Math.floor(h.duration_sec / 60)}分`}
                  </div>
                  <div className="row" style={{ marginTop: "var(--sp-2)" }}>
                    <button
                      className="btn small"
                      onClick={(e) => {
                        e.stopPropagation();
                        nav(`/detail/${h.site_key}/${h.vod_id}`);
                      }}
                    >
                      详情
                    </button>
                    <button
                      className="btn small primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        nav(`/play/${h.site_key}/${h.vod_id}`);
                      }}
                    >
                      <Icon name="play" size="xs" filled />
                      继续
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
