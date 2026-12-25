// 全局状态：应用状态（订阅）+ 应用设置 + 轻提示 + 聚合搜索（跨页面保活）+ 搜索历史
import { create } from "zustand";
import { api } from "./api";
import { DEFAULT_AD_FILTER } from "./types";
import type {
  AppStateDto,
  AppSettings,
  AdRulePayload,
  CmsClass,
  FavoriteItem,
  HistoryItem,
  PagedVideos,
  SearchResultGroup,
} from "./types";

interface Toast {
  id: number;
  text: string;
  kind: "info" | "error" | "success";
}

interface AppStore {
  state: AppStateDto | null;
  stateLoading: boolean;
  settings: AppSettings | null;
  favorites: FavoriteItem[];
  history: HistoryItem[];
  toasts: Toast[];
  toast: (text: string, kind?: Toast["kind"]) => void;
  reloadState: () => Promise<void>;
  reloadSettings: () => Promise<void>;
  /** 局部更新并持久化设置（播放器设置菜单开关等） */
  patchSettings: (patch: Partial<AppSettings>) => Promise<AppSettings | null>;
  /** 将远程广告规则写入设置并持久化 */
  applyAdRules: (payload: AdRulePayload, url: string) => Promise<AppSettings | null>;
  applyAppearance: (s: AppSettings) => void;
  reloadFavorites: () => Promise<void>;
  reloadHistory: () => Promise<void>;
  reloadAll: () => Promise<void>;
}

let toastSeq = 0;

// 强调色 -> 浅背景色（浅色主题透明度 12%，深色主题 20% 才看得出来）
function accentSoft(hex: string, theme: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const alpha = theme === "light" ? 0.12 : 0.2;
  if (!m) return `rgba(37, 99, 235, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export const useApp = create<AppStore>((set, get) => ({
  state: null,
  stateLoading: true,
  settings: null,
  favorites: [],
  history: [],
  toasts: [],

  toast: (text, kind = "info") => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, kind === "error" ? 6000 : 3200);
  },

  reloadState: async () => {
    try {
      const st = await api.getAppState();
      set({ state: st, stateLoading: false });
    } catch (e) {
      get().toast(String(e), "error");
      set({ stateLoading: false });
    }
  },

  reloadSettings: async () => {
    try {
      const s = await api.getSettings();
      set({ settings: s });
      get().applyAppearance(s);
    } catch {
      /* 忽略 */
    }
  },

  patchSettings: async (patch) => {
    const cur = get().settings;
    if (!cur) return null;
    try {
      const saved = await api.saveSettings({ ...cur, ...patch });
      set({ settings: saved });
      get().applyAppearance(saved);
      return saved;
    } catch (e) {
      get().toast(String(e), "error");
      return null;
    }
  },

  applyAdRules: async (payload, url) => {
    const cur = get().settings;
    if (!cur) return null;
    const af = { ...DEFAULT_AD_FILTER, ...cur.ad_filter };
    return get().patchSettings({
      ad_filter: {
        ...af,
        remote_rules_url: url,
        remote_ad_domains: payload.ad_domains,
        remote_safe_domains: payload.safe_domains,
        remote_force_ad_domains: payload.force_ad_domains,
      },
    });
  },

  // 主题 / 强调色 / 密度写入 CSS 与窗口（标题栏跟随），全局生效
  applyAppearance: (s: AppSettings) => {
    const root = document.documentElement;
    const theme = s.theme === "light" ? "light" : "dark";
    root.dataset.theme = theme;
    root.style.setProperty("--accent", s.accent);
    root.style.setProperty("--accent-soft", accentSoft(s.accent, theme));
    document.body.classList.toggle("compact", s.density === "compact");
    api.setTheme(theme).catch(() => undefined);
  },

  reloadFavorites: async () => {
    try {
      set({ favorites: await api.getFavorites() });
    } catch {
      /* 忽略 */
    }
  },

  reloadHistory: async () => {
    try {
      set({ history: await api.getHistory() });
    } catch {
      /* 忽略 */
    }
  },

  reloadAll: async () => {
    await Promise.all([
      get().reloadState(),
      get().reloadSettings(),
      get().reloadFavorites(),
      get().reloadHistory(),
    ]);
  },
}));

// ---------------- 搜索历史（localStorage 持久化，最多 20 条） ----------------

const HIST_KEY = "tvbox.searchHistory";
const HIST_MAX = 20;

export function loadSearchHistory(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(HIST_KEY) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveSearchHistory(list: string[]) {
  localStorage.setItem(HIST_KEY, JSON.stringify(list.slice(0, HIST_MAX)));
}

export function addSearchHistory(kw: string) {
  const w = kw.trim();
  if (!w) return;
  const list = loadSearchHistory().filter((x) => x !== w);
  list.unshift(w);
  saveSearchHistory(list);
}

export function removeSearchHistory(kw: string) {
  saveSearchHistory(loadSearchHistory().filter((x) => x !== kw));
}

export function clearSearchHistory() {
  localStorage.removeItem(HIST_KEY);
}

// ---------------- 聚合搜索状态（放全局 store：切页面再回来不丢结果） ----------------

export interface SearchProgress {
  done: number;
  total: number;
  siteKey: string;
  siteName: string;
  ok: boolean;
  count: number;
}

interface SearchStore {
  kw: string;
  results: SearchResultGroup[];
  searching: boolean;
  error: string;
  progress: SearchProgress | null;
  /** 已发起搜索的关键词（用于判断是否需要自动重搜） */
  searchedKw: string;
  /** 是否过滤解说（工具栏临时开关，会话内保留） */
  filterOn: boolean;
  /** 来源站点筛选（空 = 全部，会话内保留） */
  siteFilter: string;
  /** 上次从设置页同步的过滤默认值，避免返回页面时覆盖用户临时切换 */
  lastFilterSetting: boolean | undefined;
  setKw: (kw: string) => void;
  setProgress: (p: SearchProgress | null) => void;
  setFilterOn: (v: boolean | ((prev: boolean) => boolean)) => void;
  setSiteFilter: (v: string | ((prev: string) => string)) => void;
  syncFilterSetting: (v: boolean) => void;
  search: (word: string) => Promise<void>;
  /** 清空结果（搜索页「清空结果」按钮） */
  clearResults: () => void;
}

export const useSearch = create<SearchStore>((set, get) => ({
  kw: "",
  results: [],
  searching: false,
  error: "",
  progress: null,
  searchedKw: "",
  filterOn: true,
  siteFilter: "",
  lastFilterSetting: undefined,

  setKw: (kw) => set({ kw }),
  setProgress: (p) => set({ progress: p }),
  setFilterOn: (v) =>
    set((s) => ({
      filterOn: typeof v === "function" ? v(s.filterOn) : v,
    })),
  setSiteFilter: (v) =>
    set((s) => ({
      siteFilter: typeof v === "function" ? v(s.siteFilter) : v,
    })),
  syncFilterSetting: (v) => {
    if (get().lastFilterSetting !== v) {
      set({ lastFilterSetting: v, filterOn: v });
    }
  },

  clearResults: () =>
    set({
      results: [],
      progress: null,
      error: "",
      searching: false,
      searchedKw: "",
      siteFilter: "",
    }),

  search: async (word) => {
    const w = word.trim();
    if (!w) return;
    set({
      kw: w,
      searching: true,
      error: "",
      progress: null,
      searchedKw: w,
      siteFilter: "",
    });
    addSearchHistory(w);
    try {
      const res = await api.aggregateSearch(w);
      // 只保留当前关键词的结果，防止竞态
      if (get().kw === w) set({ results: res, searching: false });
    } catch (e) {
      if (get().kw === w) set({ error: String(e), searching: false });
    } finally {
      if (get().kw === w) set({ progress: null, searching: false });
    }
  },
}));

// ---------------- 分类浏览状态（会话内保活，按站点缓存分类/页码/列表） ----------------

export interface BrowseView {
  classes: CmsClass[];
  classId: string;
  page: number;
  data: PagedVideos | null;
}

export const EMPTY_BROWSE_VIEW: BrowseView = {
  classes: [],
  classId: "",
  page: 1,
  data: null,
};

interface BrowseStore {
  current: string;
  views: Record<string, BrowseView>;
  setCurrent: (key: string) => void;
  patchView: (siteKey: string, patch: Partial<BrowseView>) => void;
  reset: () => void;
}

export const useBrowse = create<BrowseStore>((set) => ({
  current: "",
  views: {},
  setCurrent: (current) => set({ current }),
  patchView: (siteKey, patch) =>
    set((s) => ({
      views: {
        ...s.views,
        [siteKey]: { ...(s.views[siteKey] ?? EMPTY_BROWSE_VIEW), ...patch },
      },
    })),
  reset: () => set({ current: "", views: {} }),
}));

// ---------------- 页面滚动位置（会话内按路由键保存） ----------------

interface ScrollStore {
  positions: Record<string, number>;
  set: (path: string, top: number) => void;
  get: (path: string) => number;
  /** 新搜索/翻页后归零，并同步滚动当前主区域 */
  reset: (path: string) => void;
}

export const useScrollMemory = create<ScrollStore>((set, get) => ({
  positions: {},
  set: (path, top) =>
    set((s) =>
      s.positions[path] === top
        ? s
        : { positions: { ...s.positions, [path]: top } }
    ),
  get: (path) => get().positions[path] ?? 0,
  reset: (path) => {
    set((s) => ({ positions: { ...s.positions, [path]: 0 } }));
    const curPath = window.location.hash.replace(/^#/, "").split("?")[0] || "/";
    if (curPath === path) {
      document.querySelector<HTMLElement>(".main")?.scrollTo({ top: 0 });
    }
  },
}));

// ---------------- 全局播放状态（画中画标题、侧边栏播放状态图标） ----------------

export interface PlaybackStore {
  pipActive: boolean;
  playing: boolean;
  title: string;
  /** 返回播放页用的路由路径 */
  route: string;
  /** 由 Player 注册的播放/暂停切换函数 */
  togglePlay: (() => void) | null;
  update: (patch: Partial<PlaybackStore>) => void;
}

export const usePlayback = create<PlaybackStore>((set) => ({
  pipActive: false,
  playing: false,
  title: "",
  route: "",
  togglePlay: null,
  update: (patch) => set(patch),
}));
