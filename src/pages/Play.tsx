import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import Player from "../components/Player";
import EpisodeGrid from "../components/EpisodeGrid";
import { api, openExternal } from "../api";
import { useApp, usePlayback } from "../store";
import { isRoomUrl, onlyM3u8Sources } from "../types";
import { getSourcePool } from "./pool";
import type { LineSpeed, PlaySource, PoolEntry, VideoDetail } from "../types";

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), hi);
}

/** 片源列表中一行 = 一个视频源（站点 + 线路） */
interface PlaySourceRow {
  key: string;
  siteKey: string;
  siteName: string;
  vodId: number;
  lineIdx: number;
  lineName: string;
  count: number;
  testUrl: string;
  isCur: boolean;
  isCurSite: boolean;
}

export default function Play() {
  const { siteKey, vodId } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { toast, history } = useApp();
  const { playing, togglePlay, update: updatePlayback } = usePlayback();

  // 搜索页/详情页跳转的自动播放参数：?src=线路序号&ep=集序号&auto=1
  const autoKey = `${sp.get("auto") ?? ""}|${sp.get("src") ?? ""}|${sp.get("ep") ?? ""}`;
  // 从分类浏览进入：不搜索其它片源，默认线路仅显示 m3u8
  const fromBrowse = sp.get("from") === "browse";

  const [detail, setDetail] = useState<VideoDetail | null>(null);
  /** 当前可见线路（分类浏览来源仅含 m3u8），所有线路索引均以此为基准 */
  const [sources, setSources] = useState<PlaySource[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceIdx, setSourceIdx] = useState(0);
  const [epIdx, setEpIdx] = useState(-1);
  const [playUrl, setPlayUrl] = useState("");
  const [startPos, setStartPos] = useState(0);
  const [lastEnded, setLastEnded] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiText, setAiText] = useState("");
  const [pool, setPool] = useState<PoolEntry[] | null>(null);
  // 右侧栏选项卡：默认选集，其次片源
  const [sideTab, setSideTab] = useState<"episodes" | "sources">("episodes");
  // 片源测速结果：row.key -> 测速状态
  const [speedMap, setSpeedMap] = useState<
    Record<string, { testing: boolean; ok: boolean; ms: number }>
  >({});
  const [batchTesting, setBatchTesting] = useState(false);

  const detailRef = useRef<VideoDetail | null>(null);
  const sourcesRef = useRef<PlaySource[]>([]);
  const curRef = useRef<{ sourceIdx: number; epIdx: number }>({
    sourceIdx: 0,
    epIdx: -1,
  });
  detailRef.current = detail;
  sourcesRef.current = sources;
  curRef.current = { sourceIdx, epIdx };

  // 指向最新一版 playEpisode，供详情加载 effect 调用（避免依赖顺序问题）
  const playRef = useRef<(si: number, ei: number) => void>(() => undefined);

  // 供侧边栏画中画状态按钮返回播放页使用
  useEffect(() => {
    if (siteKey && vodId) {
      updatePlayback({ route: `/play/${siteKey}/${vodId}` });
    }
  }, [siteKey, vodId, updatePlayback]);

  // 加载详情 + 自动播放（来自详情页/搜索页）+ 历史恢复
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setDetail(null);
      setSources([]);
      setSpeedMap({});
      setPlayUrl("");
      setEpIdx(-1);
      setStartPos(0);
      setLastEnded(false);
      try {
        const d = await api.getDetail(siteKey!, Number(vodId));
        if (!alive) return;
        // 分类浏览进入时仅保留 m3u8 线路，避免播放非 m3u8 源
        const list = fromBrowse ? onlyM3u8Sources(d.sources) : d.sources;
        setDetail(d);
        setSources(list);
        detailRef.current = d; // 同步更新 ref，确保紧随其后的 playRef.current 能立即取到详情
        sourcesRef.current = list;
        const [auto, srcParam, epParam] = autoKey.split("|");
        if (auto === "1") {
          // 带参数自动播放：按指定线路/集数
          const si = clamp(
            Number(srcParam) || 0,
            0,
            Math.max(0, list.length - 1)
          );
          const srcObj = list[si];
          const ei = clamp(
            Number(epParam) || 0,
            0,
            Math.max(0, (srcObj?.episodes.length ?? 1) - 1)
          );
          setSourceIdx(si);
          setEpIdx(ei);
          if (srcObj) playRef.current(si, ei);
        } else {
          const h = history.find(
            (x) => x.site_key === siteKey && x.vod_id === Number(vodId)
          );
          if (h) {
            // 有观看记录：从上次位置继续
            const si = list.findIndex((s) => s.name === h.source_name);
            const useSi = si >= 0 ? si : 0;
            const src = list[useSi];
            const ei =
              h.episode_index >= 0 && h.episode_index < (src?.episodes.length ?? 0)
                ? h.episode_index
                : 0;
            setSourceIdx(useSi);
            setEpIdx(ei);
            setStartPos(h.position_sec > 5 ? h.position_sec : 0);
            if (src?.episodes[ei]) {
              playRef.current(useSi, ei);
            }
          } else if (list.length > 0 && list[0].episodes.length > 0) {
            // 无记录：直接播第 1 集（对应详情页「立即播放」）
            setSourceIdx(0);
            setEpIdx(0);
            playRef.current(0, 0);
          }
        }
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
  }, [siteKey, vodId, autoKey, fromBrowse]);

  // 后台聚合跨站片源池（分类浏览进入时不搜索其它片源）
  useEffect(() => {
    if (fromBrowse || !detail?.name) {
      setPool(null);
      return;
    }
    let alive = true;
    setPool(null);
    getSourcePool(detail.name)
      .then((list) => {
        if (alive) setPool(list);
      })
      .catch(() => {
        if (alive) setPool([]);
      });
    return () => {
      alive = false;
    };
  }, [detail?.name, fromBrowse]);

  // 点击/切换/自动衔接剧集：一律直接交给内置播放器播放，不触发嗅探或外部窗口
  const playEpisode = async (si: number, ei: number) => {
    const d = detailRef.current;
    if (!d) return;
    const ep = sourcesRef.current[si]?.episodes[ei];
    if (!ep) return;
    setSourceIdx(si);
    setEpIdx(ei);
    setStartPos(0);
    setPlayUrl("");
    setLastEnded(false);
    if (isRoomUrl(ep.url)) {
      // 直播房间地址需要先解析为 m3u8，仍在同一窗口内播放
      try {
        toast(`正在解析房间 ${ep.url} …`);
        const real = await api.resolveRoomUrl(ep.url);
        setPlayUrl(real);
      } catch (e) {
        toast(`播放地址解析失败: ${String(e)}`, "error");
      }
    } else {
      setPlayUrl(ep.url);
    }
  };

  playRef.current = playEpisode;

  // 进度记忆（传入该播放器创建时的线路/集数，避免切集时错记）
  const handleProgress = useCallback(
    (pos: number, dur: number, si: number, ei: number) => {
      const d = detailRef.current;
      if (!d || ei < 0) return;
      const src = sourcesRef.current[si];
      const ep = src?.episodes[ei];
      if (!ep) return;
      api
        .saveProgress({
          site_key: d.site_key,
          site_name: d.site_name,
          vod_id: d.vod_id,
          name: d.name,
          pic: d.pic,
          remarks: d.remarks,
          source_name: src.name,
          episode_index: ei,
          episode_name: ep.name,
          episode_url: ep.url,
          position_sec: pos,
          duration_sec: dur,
          updated_at: 0,
        })
        .catch(() => undefined);
    },
    []
  );

  // 本集播完：保持当前线路不变，自动衔接下一集；最后一集则停止并提示
  const handleEnded = useCallback(() => {
    const d = detailRef.current;
    const { sourceIdx: si, epIdx: ei } = curRef.current;
    if (!d || ei < 0) return;
    const episodes = sourcesRef.current[si]?.episodes ?? [];
    if (ei + 1 >= episodes.length) {
      setLastEnded(true);
      toast(
        `已是「${sourcesRef.current[si]?.name || "当前线路"}」最后一集，播放结束`,
        "info"
      );
      return;
    }
    playRef.current(si, ei + 1);
  }, [toast]);

  // 上一集 / 下一集
  const stepEpisode = (delta: number) => {
    if (!detail) return;
    const si = curRef.current.sourceIdx;
    const cur = curRef.current.epIdx;
    const next = cur + delta;
    if (next < 0) {
      toast("已经是第一集");
      return;
    }
    if (next >= (sources[si]?.episodes.length ?? 0)) {
      toast("已经是最后一集");
      return;
    }
    playEpisode(si, next);
  };

  // AI 总结本集（只发送元信息，不发送播放地址）
  const runAiSummary = async () => {
    if (!detail || aiBusy) return;
    setAiBusy(true);
    setAiText("");
    const { sourceIdx: si, epIdx: ei } = curRef.current;
    const ep = sources[si]?.episodes[ei];
    try {
      const text = await api.aiSummary({
        name: detail.name,
        episode: ep?.name ?? "",
        typeName: detail.type_name,
        year: detail.year,
        actor: detail.actor,
        content: detail.content,
      });
      setAiText(text);
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setAiBusy(false);
    }
  };

  const copyUrl = async () => {
    if (!playUrl) return;
    try {
      await navigator.clipboard.writeText(playUrl);
      toast("已复制播放地址", "success");
    } catch {
      toast("复制失败，请手动选择地址文本复制", "error");
    }
  };

  if (loading) return <div className="loading">加载详情…</div>;
  if (!detail) return <div className="empty">详情加载失败，请重试</div>;

  const src = sources[sourceIdx];
  const curEp = src?.episodes[epIdx];
  const totalEp = src?.episodes.length ?? 0;

  // 片源视频源列表：有跨站片源池时展示池内每条线路，否则展示当前站点线路
  const sourceRows: PlaySourceRow[] = pool
    ? pool.flatMap((e) =>
        e.lines.map((l, li) => {
          const isCurSite = e.site_key === detail.site_key;
          return {
            key: `${e.site_key}-${e.vod_id}-${li}`,
            siteKey: e.site_key,
            siteName: e.site_name,
            vodId: e.vod_id,
            lineIdx: li,
            lineName: l.name,
            count: l.count,
            testUrl: isCurSite
              ? sources[li]?.episodes[0]?.url ?? l.url ?? ""
              : l.url ?? "",
            isCurSite,
            isCur: isCurSite && li === sourceIdx,
          };
        })
      )
    : sources.map((s, li) => ({
        key: `${detail.site_key}-${detail.vod_id}-${li}`,
        siteKey: detail.site_key,
        siteName: detail.site_name,
        vodId: detail.vod_id,
        lineIdx: li,
        lineName: s.name,
        count: s.episodes.length,
        testUrl: s.episodes[0]?.url ?? "",
        isCurSite: true,
        isCur: li === sourceIdx,
      }));

  const setSpeed = (
    key: string,
    state: { testing: boolean; ok: boolean; ms: number }
  ) => setSpeedMap((m) => ({ ...m, [key]: state }));

  // 单个视频源测速（复用直播线路 GET Range 探测）
  const testSource = async (row: PlaySourceRow) => {
    if (!row.testUrl) {
      toast("该线路没有可测速的播放地址", "info");
      return;
    }
    setSpeed(row.key, { testing: true, ok: false, ms: -1 });
    try {
      const res = await api.speedTestLines([row.testUrl]);
      const r = res[0];
      setSpeed(row.key, { testing: false, ok: !!r?.ok, ms: r?.delay_ms ?? -1 });
    } catch {
      setSpeed(row.key, { testing: false, ok: false, ms: -1 });
    }
  };

  // 全部视频源测速：后端并发 6 路，返回顺序不保证，按 url 对齐
  const testAllSources = async () => {
    const targets = sourceRows.filter((r) => r.testUrl);
    if (targets.length === 0) return;
    setBatchTesting(true);
    setSpeedMap((m) => {
      const next = { ...m };
      for (const r of targets) next[r.key] = { testing: true, ok: false, ms: -1 };
      return next;
    });
    try {
      const results = await api.speedTestLines(targets.map((r) => r.testUrl));
      const byUrl = new Map<string, LineSpeed>();
      for (const r of results) if (!byUrl.has(r.url)) byUrl.set(r.url, r);
      setSpeedMap((m) => {
        const next = { ...m };
        for (const r of targets) {
          const hit = byUrl.get(r.testUrl);
          next[r.key] = {
            testing: false,
            ok: !!hit?.ok,
            ms: hit?.delay_ms ?? -1,
          };
        }
        return next;
      });
    } catch {
      setSpeedMap((m) => {
        const next = { ...m };
        for (const r of targets)
          next[r.key] = { testing: false, ok: false, ms: -1 };
        return next;
      });
    } finally {
      setBatchTesting(false);
    }
  };

  const switchSource = (row: PlaySourceRow) => {
    if (row.isCur) return;
    if (row.isCurSite) {
      // 同站点换线路：保留当前集数并自动播放（新线路集数不足则取最后一集）
      const ei = clamp(
        curRef.current.epIdx,
        0,
        Math.max(0, (sources[row.lineIdx]?.episodes.length ?? 1) - 1)
      );
      playEpisode(row.lineIdx, ei);
    } else {
      // 跨站点换线路：带当前集数跳转，详情页加载后会按新线路集数裁剪
      nav(
        `/play/${row.siteKey}/${row.vodId}?src=${row.lineIdx}&ep=${Math.max(
          0,
          curRef.current.epIdx
        )}&auto=1`
      );
    }
  };

  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn small" onClick={() => window.history.back()}>
          ← 返回
        </button>
        <b>{detail.name}</b>
        {src && (
          <span style={{ color: "var(--text2)", fontSize: 13 }}>
            {src.name}
            {curEp ? ` · ${curEp.name}` : ""}
          </span>
        )}
      </div>

      <div className="play-layout">
        {/* 左：内嵌播放器 + 操作 */}
        <div style={{ minWidth: 0 }}>
          {playUrl ? (
            <Player
              url={playUrl}
              poster={detail.pic}
              startPos={startPos}
              title={`${detail.name}${curEp ? ` · ${curEp.name}` : ""}`}
              onProgress={(pos, dur) => handleProgress(pos, dur, sourceIdx, epIdx)}
              onEnded={handleEnded}
            />
          ) : (
            <div className="player-box play-idle">
              <div className="play-idle-hint">在右侧选集列表中点击集数开始播放</div>
            </div>
          )}

          <div className="row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
            <button className="btn small" onClick={() => stepEpisode(-1)}>
              ‹ 上一集
            </button>
            <button className="btn small" onClick={() => stepEpisode(1)}>
              下一集 ›
            </button>
            <div className="spacer" />
            {playUrl && (
              <>
                <button
                  className="btn small"
                  onClick={() => openExternal(playUrl, toast)}
                  title="用 PotPlayer / VLC / mpv 打开当前直链（命令可在设置页配置）"
                >
                  外部播放器
                </button>
                <button className="btn small" onClick={copyUrl}>
                  复制地址
                </button>
              </>
            )}
          </div>

          {lastEnded && (
            <div className="field-hint" style={{ marginBottom: 10 }}>
              当前线路已全部播放完毕，可切换线路或点击选集重新观看。
            </div>
          )}

          {playUrl && (
            <div className="url-row">
              <code className="url-text" title={playUrl}>
                {playUrl}
              </code>
              <button
                className="btn small"
                onClick={() => api.openInBrowser(playUrl).catch((e) => toast(String(e), "error"))}
              >
                浏览器打开
              </button>
            </div>
          )}

          {/* AI 剧情总结 */}
          <div className="card ai-card" style={{ marginTop: 12, padding: 14 }}>
            <div className="row" style={{ marginBottom: curEp ? 6 : 0 }}>
              <b>AI 剧情总结</b>
              <div className="spacer" />
              {curEp && (
                <>
                  <button
                    className="btn small"
                    disabled={aiBusy}
                    onClick={() =>
                      toast(`第 ${epIdx + 1} 集「${curEp.name}」：${detail.name}，${detail.remarks || "无备注"}`, "info")
                    }
                    title="只看本集资料，不调用 AI"
                  >
                    只看资料
                  </button>
                  <button
                    className="btn small primary"
                    disabled={aiBusy}
                    onClick={runAiSummary}
                    title="把片名/集名/类型/年份/演员/简介发给已配置的 AI 模型，生成本集剧情梗概（设置页配置 API Key）"
                  >
                    {aiBusy ? "AI 总结中…" : "看一遍再总结"}
                  </button>
                </>
              )}
            </div>
            {curEp && (
              <div style={{ color: "var(--text2)", fontSize: 13 }}>
                {curEp.name} · 让 DeepSeek 看一遍这一集
                {aiBusy && "（首次调用可能需要几十秒）"}
              </div>
            )}
            {aiText && (
              <div
                style={{
                  lineHeight: 1.8,
                  whiteSpace: "pre-wrap",
                  marginTop: 10,
                }}
              >
                {aiText}
              </div>
            )}
          </div>

          <div style={{ color: "#9ca3af", fontSize: 12, marginTop: 8 }}>
            点击选集或切换线路后会在当前窗口直接自动播放；观看进度每 8 秒自动保存，也可用外部播放器打开当前地址。
          </div>
        </div>

        {/* 右：片源 + 选集 */}
        <div className="card play-side">
          <div className="row" style={{ marginBottom: 12 }}>
            {detail.pic ? (
              <img
                className="side-poster"
                src={detail.pic}
                alt={detail.name}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              <div className="side-poster" />
            )}
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 700,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {detail.name}
              </div>
              <div style={{ color: "var(--text3)", fontSize: 12, marginTop: 4 }}>
                {src?.name}
                <br />
                第 {epIdx >= 0 ? epIdx + 1 : 1} / {totalEp} 集
              </div>
            </div>
            <div className="spacer" />
            <button
              type="button"
              className={`play-status-btn ${playing ? "playing" : ""}`}
              disabled={!playUrl}
              onClick={() => togglePlay?.()}
              title={playing ? "播放中，点击暂停" : playUrl ? "已暂停，点击播放" : "尚未开始播放"}
              aria-label={playing ? "播放中，点击暂停" : "已暂停，点击播放"}
              aria-pressed={playing}
            >
              <span className="play-status-icon">
                {playing ? "⏸" : playUrl ? "▶" : "⏹"}
              </span>
              <span>{playing ? "播放中" : playUrl ? "已暂停" : "未播放"}</span>
            </button>
          </div>

          {/* 选项卡：选集（默认） / 片源 */}
          <div
            className="side-tabs"
            role="tablist"
            aria-label="选集与片源"
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              setSideTab((t) => (t === "episodes" ? "sources" : "episodes"));
            }}
          >
            <button
              type="button"
              role="tab"
              id="side-tab-episodes"
              aria-selected={sideTab === "episodes"}
              aria-controls="side-panel-episodes"
              className={`side-tab ${sideTab === "episodes" ? "active" : ""}`}
              onClick={() => setSideTab("episodes")}
            >
              选集
            </button>
            <button
              type="button"
              role="tab"
              id="side-tab-sources"
              aria-selected={sideTab === "sources"}
              aria-controls="side-panel-sources"
              className={`side-tab ${sideTab === "sources" ? "active" : ""}`}
              onClick={() => setSideTab("sources")}
            >
              片源
              <span className="side-tab-count">{sourceRows.length}</span>
            </button>
          </div>

          {sideTab === "episodes" ? (
            <div
              role="tabpanel"
              id="side-panel-episodes"
              aria-labelledby="side-tab-episodes"
            >
              {/* 选集网格（当前线路，含排序切换与分组） */}
              {src ? (
                <EpisodeGrid
                  episodes={src.episodes}
                  activeIndex={epIdx}
                  onSelect={(ei) => playEpisode(sourceIdx, ei)}
                  className="side-ep-grid"
                />
              ) : (
                <div className="side-tab-empty">暂无可播放的选集</div>
              )}
            </div>
          ) : (
            <div
              role="tabpanel"
              id="side-panel-sources"
              aria-labelledby="side-tab-sources"
            >
              {/* 视频源列表：每个视频源单独一行，支持单条/批量测速 */}
              <div className="row" style={{ marginBottom: 10, gap: 8 }}>
                <span className="side-tab-note" style={{ marginBottom: 0 }}>
                  {fromBrowse
                    ? "分类浏览仅显示当前 m3u8 线路，未搜索其它片源"
                    : pool === null
                      ? "当前站点线路（正在匹配其它片源…）"
                      : `共 ${sourceRows.length} 个视频源，点击切换并自动播放当前集`}
                </span>
                <div className="spacer" />
                <button
                  className="btn small"
                  disabled={batchTesting || sourceRows.length === 0}
                  onClick={testAllSources}
                >
                  {batchTesting ? "测速中…" : "全部测速"}
                </button>
              </div>
              <div className="source-list">
                {sourceRows.map((row) => {
                  const sp = speedMap[row.key];
                  return (
                    <div
                      key={row.key}
                      className={`source-row ${row.isCur ? "active" : ""}`}
                      onClick={() => switchSource(row)}
                      title={row.testUrl || `${row.siteName} · ${row.lineName}`}
                    >
                      <span className="source-play">
                        {row.isCur ? "✓" : "▶"}
                      </span>
                      <div className="source-main">
                        <div className="source-name">
                          {row.siteName}
                          <span className="source-line"> · {row.lineName}</span>
                        </div>
                        <div className="source-sub">{row.count} 集</div>
                      </div>
                      <span className="source-speed">
                        {sp?.testing ? (
                          <span className="spin">⟳</span>
                        ) : sp ? (
                          sp.ok ? (
                            <span className="speed-val">
                              <span className="dot ok" />
                              {sp.ms >= 0 ? `${sp.ms}ms` : "成功"}
                            </span>
                          ) : (
                            <span className="speed-val bad">
                              <span className="dot bad" />
                              失败
                            </span>
                          )
                        ) : (
                          <span style={{ color: "var(--text3)", fontSize: 12 }}>
                            未测
                          </span>
                        )}
                      </span>
                      <button
                        className="btn small"
                        disabled={sp?.testing || !row.testUrl}
                        onClick={(e) => {
                          e.stopPropagation();
                          testSource(row);
                        }}
                      >
                        {sp?.testing ? "测速中" : "测速"}
                      </button>
                    </div>
                  );
                })}
                {sourceRows.length === 0 && (
                  <div className="side-tab-empty">暂无可用视频源</div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
