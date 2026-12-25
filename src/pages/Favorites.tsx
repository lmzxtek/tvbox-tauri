import { useNavigate } from "react-router-dom";
import { useApp } from "../store";
import { api } from "../api";
import PageHeader from "../components/PageHeader";
import Icon from "../components/Icon";

export default function Favorites() {
  const nav = useNavigate();
  const { favorites, reloadFavorites, toast } = useApp();

  return (
    <div className="page">
      <PageHeader title="收藏" desc="点击卡片进入详情页继续观看" />

      {favorites.length === 0 ? (
        <div className="empty empty--panel">还没有收藏。在详情页点击「收藏」即可保存。</div>
      ) : (
        <div className="grid">
          {favorites.map((f) => (
            <div
              key={`${f.site_key}-${f.vod_id}`}
              className="poster-card"
              onClick={() => nav(`/detail/${f.site_key}/${f.vod_id}`)}
              title={f.name}
            >
              <div className="cover-wrap">
                {f.pic ? (
                  <img
                    className="cover"
                    src={f.pic}
                    alt={f.name}
                    loading="lazy"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = "none";
                    }}
                  />
                ) : (
                  <div className="cover-empty"><Icon name="play" /></div>
                )}
                <span className="site-badge">{f.site_name}</span>
                <div className="card-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="card-action-btn fav-on"
                    title="取消收藏"
                    aria-label="取消收藏"
                    onClick={async () => {
                      await api.removeFavorite(f.site_key, f.vod_id);
                      toast("已删除收藏");
                      reloadFavorites();
                    }}
                  >
                    <Icon name="star" size="sm" filled />
                  </button>
                </div>
              </div>
              <div className="info">
                <div className="title">{f.name}</div>
                <div className="meta">{f.remarks || "\u00A0"}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
