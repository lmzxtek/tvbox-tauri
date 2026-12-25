import { useEffect, useMemo, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import PosterCard from "../components/PosterCard";
import { api } from "../api";
import { useApp } from "../store";
import type { HistoryItem, HomeSectionData } from "../types";

const favKey = (siteKey: string, vodId: number) => `${siteKey}-${vodId}`;

export default function Home() {
  const nav = useNavigate();
  const { state, history, favorites, reloadFavorites, reloadHistory, toast } = useApp();
  const favSet = useMemo(
    () => new Set(favorites.map((f) => favKey(f.site_key, f.vod_id))),
    [favorites]
  );
  const [sections, setSections] = useState<HomeSectionData[]>([]);
  const [loading, setLoading] = useState(true);
  const [kw, setKw] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSections(await api.getHomeSections());
    } catch (e) {
      useApp.getState().toast(String(e), "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, state?.activeId]);

  const continueList = history.slice(0, 8);

  const toggleFavorite = async (h: HistoryItem) => {
    const isFav = favSet.has(favKey(h.site_key, h.vod_id));
    try {
      if (isFav) {
        await api.removeFavorite(h.site_key, h.vod_id);
        toast("已取消收藏");
      } else {
        await api.addFavorite({
          site_key: h.site_key,
          site_name: h.site_name,
          vod_id: h.vod_id,
          name: h.name,
          pic: h.pic,
          remarks: h.remarks,
          added_at: 0,
        });
        toast("已加入收藏", "success");
      }
      await reloadFavorites();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const deleteHistory = async (h: HistoryItem) => {
    if (!window.confirm(`确定从观看记录中删除《${h.name}》吗？`)) return;
    try {
      await api.removeHistory(h.site_key, h.vod_id);
      toast("已删除观看记录");
      await reloadHistory();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  return (
    <div>
      <div className="row" style={{ marginBottom: 24 }}>
        <div>
          <h1 className="page-title">首页</h1>
          <p className="page-desc" style={{ marginBottom: 0 }}>
            来自当前订阅的推荐内容
          </p>
        </div>
        <div className="spacer" />
        <input
          className="input"
          style={{ width: 280 }}
          placeholder="搜索影视名，回车聚合搜索…"
          value={kw}
          onChange={(e) => setKw(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && kw.trim()) {
              nav(`/search?q=${encodeURIComponent(kw.trim())}`);
            }
          }}
        />
        <button className="btn" onClick={load}>
          刷新推荐
        </button>
      </div>

      {continueList.length > 0 && (
        <div className="section">
          <div className="section-head">
            <h3>继续观看</h3>
            <span className="from">观看进度已自动保存</span>
          </div>
          <div className="hscroll">
            {continueList.map((h) => (
              <PosterCard
                key={`${h.site_key}-${h.vod_id}`}
                card={{
                  site_key: h.site_key,
                  site_name: h.site_name,
                  vod_id: h.vod_id,
                  name: h.name,
                  pic: h.pic,
                  remarks: h.remarks,
                }}
                progress={h}
                actions={(() => {
                  const isFav = favSet.has(favKey(h.site_key, h.vod_id));
                  return (
                    <>
                      <button
                        type="button"
                        className={`card-action-btn ${isFav ? "fav-on" : ""}`}
                        title={isFav ? "取消收藏" : "收藏"}
                        aria-label={isFav ? "取消收藏" : "收藏"}
                        aria-pressed={isFav}
                        onClick={() => toggleFavorite(h)}
                      >
                        {isFav ? "★" : "☆"}
                      </button>
                      <button
                        type="button"
                        className="card-action-btn danger"
                        title="删除观看记录"
                        aria-label="删除观看记录"
                        onClick={() => deleteHistory(h)}
                      >
                        ×
                      </button>
                    </>
                  );
                })()}
              />
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="loading">正在加载推荐位…</div>
      ) : sections.length === 0 ? (
        <div className="empty">
          当前订阅没有可展示的内容。
          <br />
          请到「设置」添加或刷新订阅，或到「影视源」直接浏览站点。
        </div>
      ) : (
        sections.map((sec) => (
          <div className="section" key={sec.title + sec.site_key}>
            <div className="section-head">
              <h3>{sec.title}</h3>
              <span className="from">来自 {sec.site_name}</span>
            </div>
            <div className="hscroll">
              {sec.items.map((c) => (
                <PosterCard key={`${c.site_key}-${c.vod_id}`} card={c} />
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
