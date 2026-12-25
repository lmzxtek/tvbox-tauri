// M3U8 广告过滤引擎（参考 NextTV：域名规则 + SCTE-35 标记 + DISCONTINUITY 分组启发式 + 误杀保护）
// 纯函数实现，不依赖播放器；由 adFilter.ts 的常驻 Hls.js loader 在每次请求播放列表时调用。
import type { AdFilterSettings } from "../types";
import { DEFAULT_AD_FILTER } from "../types";

export interface AdFilterResult {
  filtered: string;
  changed: boolean;
  adsRemoved: number;
  adsDuration: number;
  strategy: string;
}

export interface AdFilterNotice {
  adsRemoved: number;
  adsDuration: number;
  strategy: string;
}

const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const MAIN_CONTENT_MIN_RATIO = 0.5;
const MIN_REMAINING_RATIO = 0.5;

/** 命中即强制判广告，无视白名单 */
const FORCE_AD_PATTERNS = [
  "ffzyad", "vip.ffzyad.com", "bytegoofy.com", "mimg.0c1q0l.cn",
  "mc.usihnbcq.cn", "wan.51img1.com", "iqiyi.hbuioo.com", "casino",
  "macau", "aomen", "gambling", "bet365", "1xbet", "188bet", "22bet",
  "bookmaker", "sportsbook",
];

/** 默认广告域名 / URL 子串规则 */
const DEFAULT_AD_PATTERNS = [
  ...FORCE_AD_PATTERNS,
  "doubleclick", "googlesyndication", "googleadservices", "adsystem",
  "adservice", "rubiconproject", "baidu.com/adm", "pos.baidu.com",
  "cpro.baidu", "eclick.baidu", "baidustatic.com/adm", "gdt.qq.com",
  "e.qq.com", "adsmind.gdtimg", "tanx.com", "alimama.com", "mmstat.com",
  "atanx.alicdn", "ykad.", "ykimg.com/material", "iusmob.", "csjad.",
  "iqiyiad.", "iqiyi.com/cupid", "cupid.iqiyi", "mgtvad.", "admaster.",
  "miaozhen.", "pangle.", "pangolin.", "bytedance.com/ad", "oceanengine.",
  "adcdn.", "ad-cdn.", "/ad/", "/ads/", "advert", "adsrv", "adpush",
  "adx.", "dsp.", "rtb.", "ssp.", "tracking", "analytics", "commercial",
  "insert.", "preroll", "midroll", "postroll",
];

/** 常见正常 CDN / 源站白名单 */
const DEFAULT_SAFE_DOMAINS = [
  "hhuus.com", "bvvvvvvvvv1f.com", "play-cdn", "modujx", "ffzy", "sdzy",
  "wujin", "heimuer", "lzizy", "alicdn.com", "aliyuncs.com", "aliyun",
  "qcloud", "myqcloud.com", "ksyun", "ks-cdn", "huaweicloud", "hwcdn",
  "baidubce", "bcebos.com", "cdn.bcebos", "cdn.jsdelivr", "bootcdn",
  "staticfile", "unpkg", "cdnjs",
];

/** 结构化广告 Host（精确或子域名匹配） */
const DEFAULT_AD_HOST_PATTERNS = [
  "doubleclick.net", "googlesyndication.com", "googleadservices.com",
  "adservice.google.com", "adnxs.com", "rubiconproject.com", "openx.net",
  "pubmatic.com", "criteo.com", "taboola.com", "outbrain.com",
  "exoclick.com", "adcolony.com", "applovin.com", "unityads.com",
  "vungle.com", "chartboost.com", "adsmind.gdtimg.com", "iqiyiad.com",
  "mgtvad.com", "pangle.io", "pangolin.com", "oceanengine.com",
];

const AD_PATH_RE =
  /(?:^|\/)(?:ad(?:s|vert|vertisement)?|sponsor|preroll|midroll|postroll|bumper|interstitial|vast|vmap|ima|adunit|adtag|clicktrack|impression|tracking|analytics|beacon)(?:[/_]|$)/i;
const AD_QUERY_RE =
  /(?:^|[?&])(?:ad|adid|adunit|adtag|ad_zone|zoneid|vast|vmap|impression|clickid|cmp|tracking|analytics|beacon|pix)(?:=|$)/i;
const AD_SEGMENT_RE =
  /(?:^|[/_-])(?:ads|advert|advertisement|preroll|midroll|postroll|bumper|interstitial|adunit|adtag)[-_]?\d*(?:\.[a-z0-9]+)?$/i;

function normalizeList(...lists: (string[] | undefined)[]): string[] {
  const out = new Set<string>();
  for (const list of lists) {
    for (const raw of list ?? []) {
      const s = raw.trim().toLowerCase();
      if (s) out.add(s);
    }
  }
  return [...out];
}

interface Rules {
  force: string[];
  customAd: string[];
  safe: string[];
  ad: string[];
  hosts: string[];
  enableDomainRule: boolean;
  enableStructuredRules: boolean;
}

function buildRules(s: AdFilterSettings): Rules {
  return {
    force: normalizeList(FORCE_AD_PATTERNS, s.remote_force_ad_domains),
    customAd: normalizeList(s.custom_ad_domains),
    safe: normalizeList(DEFAULT_SAFE_DOMAINS, s.remote_safe_domains, s.custom_safe_domains),
    ad: normalizeList(DEFAULT_AD_PATTERNS, s.remote_ad_domains),
    hosts: normalizeList(DEFAULT_AD_HOST_PATTERNS),
    enableDomainRule: s.enable_domain_rule,
    enableStructuredRules: s.enable_structured_rules,
  };
}

function urlParts(url: string): { host: string; path: string; query: string } {
  try {
    const u = new URL(url, "https://nexttv.invalid/");
    return { host: u.hostname.toLowerCase(), path: u.pathname.toLowerCase(), query: u.search.toLowerCase() };
  } catch {
    const lower = url.toLowerCase();
    const q = lower.indexOf("?");
    return {
      host: (lower.match(/^https?:\/\/([^/?#]+)/)?.[1] ?? "").split(":")[0],
      path: q >= 0 ? lower.slice(0, q) : lower,
      query: q >= 0 ? lower.slice(q) : "",
    };
  }
}

/** 优先级：强制广告 > 自定义广告 > 白名单 > 内置广告子串 > 结构化规则 */
function isAdUrl(url: string, rules: Rules): boolean {
  const lower = url.toLowerCase();
  if (rules.force.some((p) => lower.includes(p))) return true;
  if (rules.customAd.some((p) => lower.includes(p))) return true;
  if (rules.safe.some((p) => lower.includes(p))) return false;
  if (rules.enableDomainRule && rules.ad.some((p) => lower.includes(p))) return true;
  if (!rules.enableStructuredRules) return false;
  const { host, path, query } = urlParts(url);
  if (rules.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  return AD_PATH_RE.test(path) || AD_QUERY_RE.test(query) || AD_SEGMENT_RE.test(path);
}

interface Segment {
  duration: number;
  group: number;
  extinfLine: number;
  urlLine: number;
  url: string;
  isAdDomain: boolean;
}

interface Parsed {
  lines: string[];
  segments: Segment[];
  discontinuityLines: Set<number>;
  cueLines: Set<number>;
  cueSignals: boolean;
  totalDuration: number;
}

function isDiscontinuity(line: string): boolean {
  const t = line.trim();
  return t === "#EXT-X-DISCONTINUITY" || /^#EXT-X-DISCONTINUITY\s*:/.test(t);
}

function parseM3U8(content: string, rules: Rules): Parsed {
  const lines = content.split(/\r?\n/);
  const segments: Segment[] = [];
  const discontinuityLines = new Set<number>();
  const cueLines = new Set<number>();
  let group = 0;
  let pending: { duration: number; line: number } | null = null;
  let totalDuration = 0;
  let cueSignals = false;

  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (isDiscontinuity(line)) {
      group += 1;
      discontinuityLines.add(i);
      return;
    }
    if (line.startsWith("#EXTINF:")) {
      const dur = Number(line.slice(8).split(",")[0]);
      pending = { duration: Number.isFinite(dur) && dur > 0 ? dur : 0, line: i };
      return;
    }
    if (/^#EXT-X-(CUE-OUT|CUE-IN|SCTE35|DATERANGE)/i.test(line) || /^#EXT-OATCLS-SCTE35/i.test(line)) {
      if (/SCTE35|CUE-OUT|CUE-IN/i.test(line)) {
        cueSignals = true;
        cueLines.add(i);
      }
      return;
    }
    if (line.startsWith("#")) return;
    if (pending) {
      segments.push({
        duration: pending.duration,
        group,
        extinfLine: pending.line,
        urlLine: i,
        url: line,
        isAdDomain: rules.enableDomainRule && isAdUrl(line, rules),
      });
      totalDuration += pending.duration;
      pending = null;
    }
  });
  return { lines, segments, discontinuityLines, cueLines, cueSignals, totalDuration };
}

function detectCueAds(parsed: Parsed): Set<number> {
  const ads = new Set<number>();
  let inAd = false;
  let segIdx = 0;
  parsed.lines.forEach((raw, i) => {
    const line = raw.trim();
    const isIn = /^#EXT-X-CUE-IN\b/i.test(line) || (/SCTE35-IN/i.test(line) && /^#EXT-X-DATERANGE/i.test(line));
    const isOut = /^#EXT-X-CUE-OUT\b/i.test(line) || (/SCTE35/i.test(line) && !isIn && /^#EXT-X-(DATERANGE|SCTE35)/i.test(line));
    if (isIn) inAd = false;
    else if (isOut) inAd = true;
    else if (inAd && parsed.segments[segIdx]?.urlLine === i) {
      ads.add(segIdx);
      segIdx += 1;
    } else if (parsed.segments[segIdx]?.urlLine === i) {
      segIdx += 1;
    }
  });
  return ads;
}

function detectHeuristicAds(parsed: Parsed, s: AdFilterSettings): Set<number> {
  const ads = new Set<number>();
  const groups = new Map<number, Array<{ seg: Segment; idx: number }>>();
  parsed.segments.forEach((seg, idx) => {
    const list = groups.get(seg.group) ?? [];
    list.push({ seg, idx });
    groups.set(seg.group, list);
  });
  if (groups.size <= 1) return ads;
  let mainDuration = 0;
  for (const list of groups.values()) {
    const dur = list.reduce((n, item) => n + item.seg.duration, 0);
    if (dur > mainDuration) mainDuration = dur;
  }
  if (mainDuration <= 0) return ads;
  for (const list of groups.values()) {
    const dur = list.reduce((n, item) => n + item.seg.duration, 0);
    if (dur >= mainDuration * MAIN_CONTENT_MIN_RATIO) continue;
    if (
      dur >= s.min_ad_duration &&
      dur <= s.max_ad_duration &&
      list.length <= s.max_consecutive_ad_segments
    ) {
      for (const item of list) ads.add(item.idx);
    }
  }
  return ads;
}

function sumDuration(segments: Segment[], indices: Set<number>): number {
  let total = 0;
  for (const idx of indices) total += segments[idx]?.duration ?? 0;
  return total;
}

function unchanged(content: string): AdFilterResult {
  return { filtered: content, changed: false, adsRemoved: 0, adsDuration: 0, strategy: "" };
}

/** 过滤 M3U8 播放列表中的广告分段，附带多层误杀保护 */
export function filterM3U8(content: string, settings: AdFilterSettings = DEFAULT_AD_FILTER): AdFilterResult {
  if (!content || content.length > MAX_PLAYLIST_BYTES || !content.includes("#EXTM3U")) {
    return unchanged(content);
  }
  // 主播放列表交由 hls.js 选变体，变体播放列表请求时再过滤
  if (content.includes("#EXT-X-STREAM-INF")) return unchanged(content);

  const rules = buildRules(settings);
  const parsed = parseM3U8(content, rules);
  if (parsed.segments.length === 0) return unchanged(content);

  const domainAds = new Set<number>();
  parsed.segments.forEach((seg, idx) => {
    if (seg.isAdDomain) domainAds.add(idx);
  });
  const cueAds = detectCueAds(parsed);
  const hasCue = cueAds.size > 0 || parsed.cueSignals;
  let heuristicAds = new Set<number>();
  if (settings.enable_heuristic_rule && domainAds.size === 0 && !hasCue) {
    heuristicAds = detectHeuristicAds(parsed, settings);
  }

  let ads = new Set<number>([...domainAds, ...cueAds, ...heuristicAds]);
  let strategy = cueAds.size
    ? "广告标记"
    : domainAds.size
      ? "域名规则"
      : heuristicAds.size
        ? "智能识别"
        : "";
  if ([cueAds.size > 0, domainAds.size > 0, heuristicAds.size > 0].filter(Boolean).length > 1) {
    strategy = "组合规则";
  }

  // 误杀保护 1：启发式删除占比过高时回退到仅域名 + CUE 标记
  let adsDuration = sumDuration(parsed.segments, ads);
  if (heuristicAds.size > 0 && parsed.totalDuration > 0) {
    const ratio = adsDuration / parsed.totalDuration;
    const remaining = (parsed.totalDuration - adsDuration) / parsed.totalDuration;
    if (
      ratio > Math.min(0.35, settings.max_removal_ratio) ||
      (parsed.totalDuration >= 600 && remaining < 0.5)
    ) {
      ads = new Set<number>([...domainAds, ...cueAds]);
      adsDuration = sumDuration(parsed.segments, ads);
      strategy = cueAds.size ? "广告标记" : domainAds.size ? "域名规则" : "";
    }
  }

  if (ads.size === 0 && !settings.strip_discontinuity) return unchanged(content);

  const remove = new Set<number>(parsed.cueLines);
  for (const idx of ads) {
    remove.add(parsed.segments[idx].extinfLine);
    remove.add(parsed.segments[idx].urlLine);
  }
  if (settings.strip_discontinuity) {
    // 部分播放器在残留 DISCONTINUITY 处会重置音频采样率，默认全部移除
    for (const line of parsed.discontinuityLines) remove.add(line);
  } else {
    // 清理首段前与连续多余的 DISCONTINUITY
    const firstSegLine = parsed.segments[0]?.extinfLine ?? Number.MAX_SAFE_INTEGER;
    for (const line of parsed.discontinuityLines) {
      if (line < firstSegLine || parsed.discontinuityLines.has(line - 1)) remove.add(line);
    }
  }
  const filtered = parsed.lines.filter((_, i) => !remove.has(i)).join("\n");

  // 误杀保护 2：过滤后异常变短则放弃本次过滤
  if (parsed.segments.length >= 8 && parsed.totalDuration >= 300) {
    const remainingSegs = parsed.segments.length - ads.size;
    const remainingDur = parsed.totalDuration - adsDuration;
    if (
      remainingSegs <= 0 ||
      remainingDur <= 0 ||
      remainingSegs / parsed.segments.length < MIN_REMAINING_RATIO ||
      remainingDur / parsed.totalDuration < MIN_REMAINING_RATIO
    ) {
      return unchanged(content);
    }
  }

  return {
    filtered,
    changed: true,
    adsRemoved: ads.size,
    adsDuration,
    strategy,
  };
}

