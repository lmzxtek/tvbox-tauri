import { useEffect, useMemo, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import PosterCard from "../components/PosterCard";
import PageHeader from "../components/PageHeader";
import Icon from "../components/Icon";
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
    try {
      await api.removeHistory(h.site_key, h.vod_id);
      toast("已删除观看记录");
      await reloadHistory();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="首页"
        desc="来自当前订阅的推荐内容"
        actions={
          <>
            <div className="search-field home-search">
              <Icon name="search" size="sm" />
              <input
                className="input"
                placeholder="搜索影视名，回车聚合搜索…"
                value={kw}
                onChange={(e) => setKw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && kw.trim()) {
                    nav(`/search?q=${encodeURIComponent(kw.trim())}`);
                  }
                }}
              />
            </div>
            <button className="btn" onClick={load}>
              <Icon name="refresh" size="sm" />
              刷新推荐
            </button>
          </>
        }
      />

      {continueList.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3>继续观看</h3>
            <span className="section-head__meta">观看进度已自动保存</span>
            <div className="section-head__actions">
              <button className="btn ghost small" onClick={() => nav("/history")}>
                全部历史
                <Icon name="chevron-right" size="xs" />
              </button>
            </div>
          </div>
          <div className="hscroll">
            {continueList.map((h) => {
              const isFav = favSet.has(favKey(h.site_key, h.vod_id));
              return (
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
                  actions={
                    <>
                      <button
                        type="button"
                        className={`card-action-btn ${isFav ? "fav-on" : ""}`}
                        title={isFav ? "取消收藏" : "收藏"}
                        aria-label={isFav ? "取消收藏" : "收藏"}
                        aria-pressed={isFav}
                        onClick={() => toggleFavorite(h)}
                      >
                        <Icon name="star" size="sm" filled={isFav} />
                      </button>
                      <button
                        type="button"
                        className="card-action-btn danger"
                        title="删除观看记录"
                        aria-label="删除观看记录"
                        onClick={() => deleteHistory(h)}
                      >
                        <Icon name="close" size="sm" />
                      </button>
                    </>
                  }
                  footer={
                    <button
                      type="button"
                      className="btn small primary card-continue-btn"
                      title={`继续播放《${h.name}》${h.episode_name ? ` · ${h.episode_name}` : ""}`}
                      aria-label={`继续播放《${h.name}》`}
                      onClick={() =>
                        // 播放页按 site_key/vod_id 读取历史记录自动恢复线路、集数与进度，无需 URL 参数
                        nav(`/play/${h.site_key}/${h.vod_id}`)
                      }
                    >
                      <Icon name="play" size="sm" filled />
                    </button>
                  }
                />
              );
            })}
          </div>
        </section>
      )}

      {loading ? (
        <div className="loading">正在加载推荐位…</div>
      ) : sections.length === 0 ? (
        <div className="empty empty--panel">
          当前订阅没有可展示的内容。
          <br />
          请到「设置」添加或刷新订阅，或到「影视源」直接浏览站点。
        </div>
      ) : (
        sections.map((sec) => (
          <section className="section" key={sec.title + sec.site_key}>
            <div className="section-head">
              <h3>{sec.title}</h3>
              <span className="section-head__meta">来自 {sec.site_name}</span>
            </div>
            <div className="hscroll">
              {sec.items.map((c) => (
                <PosterCard key={`${c.site_key}-${c.vod_id}`} card={c} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
