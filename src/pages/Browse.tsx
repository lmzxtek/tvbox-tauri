import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useApp, useBrowse, useScrollMemory, EMPTY_BROWSE_VIEW } from "../store";
import PosterCard from "../components/PosterCard";
import PageHeader from "../components/PageHeader";
import Icon from "../components/Icon";
import ScrollFab from "../components/ScrollFab";
import { siteIsCms, siteKindOk } from "../types";
import type { SiteConfig } from "../types";

const EMPTY_SITES: SiteConfig[] = [];

// 分类浏览：按站点浏览分类与影片列表（站点启用/测速管理在「影视源」页）
// 当前站点、分类、页码、分类列表与影片数据按站点缓存在会话内，返回时直接还原
export default function Browse() {
  const { state, toast } = useApp();
  const nav = useNavigate();
  const allSites: SiteConfig[] = state?.activeConfig?.sites ?? EMPTY_SITES;
  const sites = useMemo(
    () =>
      allSites.filter(
        (s) => siteKindOk(s) && (s.enabled == null || s.enabled !== 0)
      ),
    [allSites]
  );

  const { current, views, setCurrent, patchView, reset: resetBrowse } = useBrowse();
  const view = views[current] ?? EMPTY_BROWSE_VIEW;
  const { classes, classId, page, data } = view;
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const curSite = sites.find((s) => s.key === current);

  // 首次进入或订阅切换后站点失效时，选中第一个可用的 CMS 站点
  useEffect(() => {
    if (sites.length === 0) return;
    const target = sites.find(siteIsCms) ?? sites[0];
    if (!current) {
      setCurrent(target.key);
    } else if (!sites.some((s) => s.key === current)) {
      resetBrowse();
      setCurrent(target.key);
    }
  }, [sites, current, setCurrent, resetBrowse]);

  const loadList = useCallback(
    async (siteKey: string, typeId: string, pg: number) => {
      setLoading(true);
      patchView(siteKey, { data: null });
      try {
        const res = await api.getVideolist(siteKey, typeId, pg);
        patchView(siteKey, { data: res });
      } catch (e) {
        toast(String(e), "error");
      } finally {
        setLoading(false);
      }
    },
    [patchView, toast]
  );

  // 切站点 -> 拉分类；已缓存过的站点直接展示上次状态，不重复请求（手动刷新时强制重拉）
  useEffect(() => {
    if (!curSite || !siteIsCms(curSite)) return;
    if (reloadKey === 0 && useBrowse.getState().views[curSite.key]) return;
    let alive = true;
    setRefreshing(true);
    (async () => {
      try {
        const cls = await api.getCategories(curSite.key);
        if (!alive) return;
        const first = cls[0]?.type_id ?? "";
        patchView(curSite.key, { classes: cls, classId: first, page: 1 });
        await loadList(curSite.key, first, 1);
      } catch (e) {
        if (alive) toast(`站点 ${curSite.name} 拉取分类失败: ${String(e)}`, "error");
      } finally {
        if (alive) setRefreshing(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curSite?.key, reloadKey, patchView, toast]);

  const switchClass = (id: string) => {
    if (!curSite) return;
    patchView(curSite.key, { classId: id, page: 1 });
    loadList(curSite.key, id, 1);
    useScrollMemory.getState().reset("/browse");
  };

  const switchPage = (pg: number) => {
    if (!curSite || !data) return;
    patchView(curSite.key, { page: pg });
    loadList(curSite.key, classId, pg);
    useScrollMemory.getState().reset("/browse");
  };

  if (sites.length === 0) {
    return (
      <div className="page">
        <div className="empty empty--panel">
          当前订阅没有已启用的站点。请到「影视源」启用站点或到「设置」添加订阅。
        </div>
      </div>
    );
  }

  const pages = data?.pagecount ?? 1;

  return (
    <div className="page">
      <PageHeader
        title="分类浏览"
        desc="浏览已启用站点的分类与影片；站点启用/测速管理请到「影视源」页"
      />

      <div className="browse-layout">
        {/* 站点列表 */}
        <div className="card panel-list panel-list--sticky" aria-label="站点列表">
          {sites.map((s) => (
            <div
              key={s.key}
              className={`list-item ${current === s.key ? "active" : ""}`}
              title={s.name}
              onClick={() => setCurrent(s.key)}
            >
              <span className="ellipsis">{s.name}</span>
              <span className="spacer" />
              <span className="list-item__meta">
                {s.kind === "cms" || s.kind === "api" ? "CMS" : "网页"}
              </span>
            </div>
          ))}
        </div>

        {/* 分类 + 列表 */}
        <div>
          {curSite && (
            <div className="browse-toolbar">
              <div className="browse-toolbar__title">{curSite.name}</div>
              <button
                type="button"
                className="btn small"
                disabled={refreshing || loading}
                title="重新加载当前站点的分类与影片列表"
                onClick={() => {
                  setReloadKey((n) => n + 1);
                  useScrollMemory.getState().reset("/browse");
                }}
              >
                <Icon
                  name={refreshing || loading ? "spinner" : "refresh"}
                  size="xs"
                  spin={refreshing || loading}
                />
                {refreshing || loading ? "刷新中…" : "刷新"}
              </button>
              {curSite.kind === "html" && (
                <span className="section-hint">
                  网页规则站仅支持聚合搜索，不支持分类浏览
                </span>
              )}
            </div>
          )}

          {classes.length > 0 && (
            <div className="filter-bar">
              {classes.map((c) => (
                <button
                  type="button"
                  key={c.type_id}
                  className={`chip ${classId === c.type_id ? "active" : ""}`}
                  onClick={() => switchClass(c.type_id)}
                >
                  {c.type_name}
                </button>
              ))}
            </div>
          )}

          {loading ? (
            <div className="loading">加载中…</div>
          ) : data && data.items.length > 0 ? (
            <>
              <div className="grid">
                {data.items.map((c) => (
                  <PosterCard
                    key={`${c.site_key}-${c.vod_id}`}
                    card={c}
                    onClick={() =>
                      nav(`/detail/${c.site_key}/${c.vod_id}?from=browse`)
                    }
                  />
                ))}
              </div>
              <div className="pagination">
                <button
                  className="btn small"
                  disabled={page <= 1}
                  onClick={() => switchPage(page - 1)}
                >
                  <Icon name="chevron-left" size="xs" />
                  上一页
                </button>
                <span>
                  第 {data.page} / {pages} 页 · 共 {data.total} 部
                </span>
                <button
                  className="btn small"
                  disabled={page >= pages}
                  onClick={() => switchPage(page + 1)}
                >
                  下一页
                  <Icon name="chevron-right" size="xs" />
                </button>
              </div>
            </>
          ) : (
            <div className="empty empty--panel">暂无内容</div>
          )}
        </div>
      </div>
      <ScrollFab />
    </div>
  );
}
