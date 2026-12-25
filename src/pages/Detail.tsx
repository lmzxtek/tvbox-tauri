import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api";
import EpisodeGrid from "../components/EpisodeGrid";
import Icon from "../components/Icon";
import { useApp } from "../store";
import { getSourcePool } from "./pool";
import { onlyM3u8Sources } from "../types";
import type { PlaySource, PoolEntry, VideoDetail } from "../types";

export default function Detail() {
  const { siteKey, vodId } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { toast, favorites, reloadFavorites } = useApp();
  // 从分类浏览进入：不搜索其它片源，默认线路仅显示 m3u8
  const fromBrowse = sp.get("from") === "browse";

  const [detail, setDetail] = useState<VideoDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [lineIdx, setLineIdx] = useState(0);
  // 跨站片源池：同一部影片在各站点的线路（异步聚合 + 缓存）
  const [pool, setPool] = useState<PoolEntry[] | null>(null);
  const [poolErr, setPoolErr] = useState(false);

  // 加载详情
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setDetail(null);
      setLineIdx(0);
      try {
        const d = await api.getDetail(siteKey!, Number(vodId));
        if (!alive) return;
        setDetail(d);
      } catch (e) {
        if (alive) toast(String(e), "error");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey, vodId]);

  // 后台聚合跨站片源池（不阻塞详情展示；分类浏览进入时不搜索其它片源）
  useEffect(() => {
    if (fromBrowse || !detail?.name) {
      setPool(null);
      return;
    }
    let alive = true;
    setPool(null);
    setPoolErr(false);
    getSourcePool(detail.name)
      .then((list) => {
        if (alive) setPool(list);
      })
      .catch(() => {
        if (alive) setPoolErr(true);
      });
    return () => {
      alive = false;
    };
  }, [detail?.name, fromBrowse]);

  // 分类浏览进入时仅保留 m3u8 线路及 m3u8 剧集
  const detailSources: PlaySource[] = useMemo(
    () =>
      detail
        ? fromBrowse
          ? onlyM3u8Sources(detail.sources)
          : detail.sources
        : [],
    [detail, fromBrowse]
  );

  // 收藏
  const isFav =
    detail &&
    favorites.some(
      (f) => f.site_key === detail.site_key && f.vod_id === detail.vod_id
    );
  const toggleFav = async () => {
    if (!detail) return;
    if (isFav) {
      await api.removeFavorite(detail.site_key, detail.vod_id);
      toast("已取消收藏");
    } else {
      await api.addFavorite({
        site_key: detail.site_key,
        site_name: detail.site_name,
        vod_id: detail.vod_id,
        name: detail.name,
        pic: detail.pic,
        remarks: detail.remarks,
        added_at: 0,
      });
      toast("已收藏", "success");
    }
    reloadFavorites();
  };

  const lineCount = detailSources.length;
  const epCount = useMemo(
    () => detailSources.reduce((n, s) => n + s.episodes.length, 0),
    [detailSources]
  );
  const otherPoolCount = fromBrowse ? 0 : (pool?.length ?? 0);

  if (loading) return <div className="page"><div className="loading">加载详情…</div></div>;
  if (!detail) return <div className="page"><div className="empty empty--panel">详情加载失败，请重试</div></div>;

  const src = detailSources[lineIdx];

  return (
    <div className="page">
      <div className="detail-backbar">
        <button className="btn small" onClick={() => window.history.back()}>
          <Icon name="chevron-left" size="xs" />
          返回
        </button>
        <span className="muted" style={{ fontSize: "var(--fs-base)" }}>
          {detail.site_name}（{detail.type_name || "影视源"}）
        </span>
      </div>

      {/* 上：视频介绍 */}
      <div className="detail-hero">
        <div>
          {detail.pic ? (
            <img className="detail-hero__poster" src={detail.pic} alt={detail.name} />
          ) : (
            <div className="detail-hero__poster" />
          )}
        </div>

        <div className="detail-info">
          <h2>{detail.name}</h2>
          <div className="detail-info__meta">
            {detail.score && !["0", "0.0"].includes(detail.score) && (
              <span className="big-score">{detail.score}</span>
            )}
            <div className="detail-info__tags">
              {detail.year && <span className="tag">{detail.year}</span>}
              {detail.area && <span className="tag">{detail.area}</span>}
              {detail.type_name && (
                <span className="tag">{detail.type_name}</span>
              )}
              {detail.remarks && <span className="tag">{detail.remarks}</span>}
            </div>
          </div>
          {detail.director && (
            <div className="detail-info__desc">导演 {detail.director}</div>
          )}
          {detail.actor && (
            <div className="detail-info__desc">主演 {detail.actor}</div>
          )}
          {detail.content && (
            <div className="detail-info__desc">{detail.content}</div>
          )}

          <div className="detail-actions">
            <button
              className="btn primary"
              onClick={() =>
                nav(
                  `/play/${detail.site_key}/${detail.vod_id}${
                    fromBrowse ? "?from=browse" : ""
                  }`
                )
              }
              title="进入播放页：有观看记录则从上次位置继续，否则从第 1 集开始"
            >
              <Icon name="play" size="sm" filled />
              立即播放
            </button>
            <button className="btn" onClick={toggleFav}>
              <Icon name="star" size="sm" filled={!!isFav} />
              {isFav ? "已收藏" : "收藏"}
            </button>
            <span className="section-hint tabular">
              共 {lineCount} 条线路，{epCount} 个剧集
            </span>
          </div>
          {otherPoolCount > 1 && (
            <div className="detail-note">
              还有 {otherPoolCount - 1} 个片源，可在下方选择一个片源
            </div>
          )}
        </div>
      </div>

      {/* 中：选择片源（跨站点换源；分类浏览进入时跳过） */}
      {!fromBrowse && (
        <>
          <div className="section-title" style={{ marginTop: "var(--sp-6)" }}>
            <h2>选择片源</h2>
            <div className="spacer" />
            <span className="section-hint">
              {pool === null
                ? poolErr
                  ? "片源匹配失败，可稍后重试"
                  : "正在匹配同一部影片的其它站点…"
                : otherPoolCount > 0
                  ? `同一部影片在 ${otherPoolCount} 个站点上都有，点一下换源，选集进度会重新加载`
                  : "其它站点没有匹配到这部影片"}
            </span>
          </div>
          {pool && pool.length > 0 && (
            <div className="pool-grid">
              {pool.map((e) => {
                const isCur = e.site_key === detail.site_key;
                return (
                  <button
                    type="button"
                    key={`${e.site_key}-${e.vod_id}`}
                    className={`pool-card ${isCur ? "active" : ""}`}
                    onClick={() => {
                      if (isCur) return;
                      nav(`/detail/${e.site_key}/${e.vod_id}`);
                    }}
                    title={
                      e.lines.length > 0
                        ? `${e.site_name} · ${e.lines
                            .map((l) => `${l.name}(${l.count}集)`)
                            .join(" / ")}`
                        : e.site_name
                    }
                  >
                    <span className="pool-play">
                      <Icon name={isCur ? "check" : "play"} size="xs" filled={!isCur} />
                    </span>
                    <div className="spacer">
                      <div className="pool-name">
                        {e.site_name}
                        {isCur && <span className="pool-cur">正在看</span>}
                      </div>
                      <div className="pool-sub ellipsis">
                        {e.remarks ||
                          (e.vod_name !== detail.name ? `该源片名: ${e.vod_name}` : "")}
                      </div>
                    </div>
                    {!isCur && <Icon name="chevron-right" size="sm" className="pool-switch" />}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* 下：线路与选集 */}
      <div className="section-title" style={{ marginTop: "var(--sp-6)" }}>
        <h2>播放源与选集</h2>
        <div className="spacer" />
        <span className="section-hint">
          {fromBrowse
            ? "仅显示 m3u8 线路 · 点击集数进入播放页内嵌播放"
            : "点击集数进入播放页内嵌播放"}
        </span>
      </div>
      <div className="episodes">
        <div className="src-tabs">
          {detailSources.map((s, i) => (
            <button
              type="button"
              key={s.name + i}
              className={`chip ${i === lineIdx ? "active" : ""}`}
              onClick={() => setLineIdx(i)}
            >
              {s.name}（{s.episodes.length}集）
            </button>
          ))}
          {detailSources.length === 0 && (
            <span className="section-hint">
              {fromBrowse ? "没有可播放的 m3u8 线路" : "没有可播放的选集"}
            </span>
          )}
        </div>

        {src && (
          <EpisodeGrid
            episodes={src.episodes}
            onSelect={(ei) =>
              nav(
                `/play/${detail.site_key}/${detail.vod_id}?src=${lineIdx}&ep=${ei}&auto=1${
                  fromBrowse ? "&from=browse" : ""
                }`
              )
            }
          />
        )}
      </div>
    </div>
  );
}
