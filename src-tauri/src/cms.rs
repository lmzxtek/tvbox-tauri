// 苹果CMS v10 JSON 接口客户端
// 支持：分类、分页列表、详情、搜索、播放地址解析、API 占位符模板、站点级 headers
use crate::error::{AppError, AppResult};
use crate::http::fetch_text;
use crate::models::{
    CmsClass, CmsListResponse, CmsVod, Episode, PagedVideos, PlaySource, SiteConfig, VideoCard,
    VideoDetail,
};
use std::collections::HashMap;

const DEFAULT_TIMEOUT: u64 = 15;

fn site_headers(site: &SiteConfig) -> HashMap<String, String> {
    let mut h = site.header.clone();
    h.entry("Referer".into()).or_insert_with(|| {
        // 从 api 推断站点 Referer，规避部分防盗链
        if let Some(idx) = site.api.find("://") {
            let rest = &site.api[idx + 3..];
            let host = rest.split('/').next().unwrap_or("");
            if !host.is_empty() {
                return format!("https://{host}/");
            }
        }
        String::new()
    });
    h.retain(|_, v| !v.is_empty());
    h
}

fn timeout_of(site: &SiteConfig) -> u64 {
    site.timeout.unwrap_or(DEFAULT_TIMEOUT)
}

/// 解析 api 地址：返回 (基础地址, 是否占位符模板)
fn split_template(api: &str) -> (String, bool) {
    const PLACEHOLDERS: [&str; 14] = [
        "{ac}", "{wd}", "{kw}", "{key}", "{keyword}", "{pg}", "{page}", "{t}", "{type}",
        "{typeid}", "{class}", "{ids}", "{id}", "{h}",
    ];
    (api.to_string(), PLACEHOLDERS.iter().any(|k| api.contains(k)))
}

fn apply_template(tpl: &str, ac: &str, t: &str, pg: &str, wd: &str, ids: &str) -> String {
    tpl.replace("{ac}", ac)
        .replace("{t}", t)
        .replace("{type}", t)
        .replace("{typeid}", t)
        .replace("{class}", t)
        .replace("{pg}", pg)
        .replace("{page}", pg)
        .replace("{wd}", wd)
        .replace("{kw}", wd)
        .replace("{key}", wd)
        .replace("{keyword}", wd)
        .replace("{ids}", ids)
        .replace("{id}", ids)
        .replace("{h}", "")
}

fn join_query(base: &str, kv: &[(&str, String)]) -> String {
    let sep = if base.contains('?') { '&' } else { '?' };
    let qs: Vec<String> = kv
        .iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(k, v)| format!("{k}={v}"))
        .collect();
    if qs.is_empty() {
        base.to_string()
    } else {
        format!("{base}{sep}{}", qs.join("&"))
    }
}

/// 手写 percent-encode（避免额外依赖；reqwest 内部还会兜底编码一次）
pub fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.as_bytes() {
        let c = *b as char;
        let unreserved = c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~');
        if unreserved {
            out.push(c);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// 构造 CMS 请求 URL。ac: "list" | "videolist" | "detail"
/// t 支持字符串分类 ID（CMS 变体如 obx1 的 "movie"/"tv"/"netflix"）。
pub fn build_cms_url(site: &SiteConfig, ac: &str, t: &str, pg: i64, wd: &str, ids: &str) -> String {
    let (tpl, is_tpl) = split_template(&site.api);
    let enc_wd = url_encode(wd);
    let enc_t = url_encode(t);
    let enc_ids = url_encode(ids);
    if is_tpl {
        return apply_template(&tpl, ac, &enc_t, &pg.to_string(), &enc_wd, &enc_ids);
    }
    let mut kv: Vec<(&str, String)> = vec![("ac", ac.to_string())];
    if ac != "list" {
        if !t.is_empty() {
            kv.push(("t", enc_t));
        }
        kv.push(("pg", pg.to_string()));
        if !wd.is_empty() {
            kv.push(("wd", enc_wd));
        }
        if !ids.is_empty() {
            kv.push(("ids", enc_ids));
        }
    }
    join_query(&tpl, &kv)
}

async fn fetch_cms(
    client: &reqwest::Client,
    ua: &str,
    site: &SiteConfig,
    url: &str,
) -> AppResult<CmsListResponse> {
    let text = fetch_text(client, url, ua, &site_headers(site), timeout_of(site)).await?;
    let trimmed = text.trim_start();
    if !trimmed.starts_with('{') && !trimmed.starts_with('[') {
        return Err(AppError::Parse(format!(
            "站点 {} 返回非 JSON（可能接口失效）",
            site.name
        )));
    }
    serde_json::from_str::<CmsListResponse>(&text)
        .map_err(|e| AppError::Parse(format!("站点 {} 响应解析失败: {e}", site.name)))
}

/// 评分统一转文本：数字去尾零（7.90 -> 7.9，7.0 -> 7），字符串原样，空/无效 -> 空
fn score_text(v: &Option<serde_json::Value>) -> String {
    match v {
        Some(serde_json::Value::Number(n)) => {
            let s = n.to_string();
            if let Ok(f) = s.parse::<f64>() {
                if f <= 0.0 {
                    return String::new();
                }
                if f.fract() == 0.0 {
                    return format!("{}", f as i64);
                }
                return format!("{:.1}", f);
            }
            s
        }
        Some(serde_json::Value::String(s)) => {
            let t = s.trim();
            if t == "0" || t == "0.0" {
                String::new()
            } else {
                t.to_string()
            }
        }
        _ => String::new(),
    }
}

fn vod_to_card(site: &SiteConfig, v: CmsVod) -> VideoCard {
    VideoCard {
        site_key: site.key.clone(),
        site_name: site.name.clone(),
        vod_id: v.vod_id,
        name: v.vod_name,
        pic: v.vod_pic,
        remarks: v.vod_remarks,
        time: v.vod_time,
        score: score_text(&v.vod_score),
    }
}

pub async fn fetch_categories(
    client: &reqwest::Client,
    ua: &str,
    site: &SiteConfig,
) -> AppResult<Vec<CmsClass>> {
    if !site.is_cms() {
        return Err(AppError::msg("该站点不是 CMS 类型"));
    }
    let url = build_cms_url(site, "list", "", 1, "", "");
    let resp = fetch_cms(client, ua, site, &url).await?;
    if resp.class.is_empty() {
        // 部分 CMS list 接口为空时回退 videolist 带回 class
        let url2 = build_cms_url(site, "videolist", "", 1, "", "");
        let resp2 = fetch_cms(client, ua, site, &url2).await?;
        if resp2.class.is_empty() {
            return Err(AppError::msg("站点未返回分类信息"));
        }
        return Ok(resp2.class);
    }
    Ok(resp.class)
}

pub async fn fetch_videolist(
    client: &reqwest::Client,
    ua: &str,
    site: &SiteConfig,
    type_id: &str,
    page: i64,
) -> AppResult<PagedVideos> {
    let url = build_cms_url(site, "videolist", type_id, page, "", "");
    let resp = fetch_cms(client, ua, site, &url).await?;
    Ok(PagedVideos {
        page: resp.page,
        pagecount: resp.pagecount,
        total: resp.total,
        items: resp.list.into_iter().map(|v| vod_to_card(site, v)).collect(),
    })
}

pub async fn search_cms(
    client: &reqwest::Client,
    ua: &str,
    site: &SiteConfig,
    wd: &str,
) -> AppResult<Vec<VideoCard>> {
    let url = build_cms_url(site, "videolist", "", 1, wd, "");
    let resp = fetch_cms(client, ua, site, &url).await?;
    Ok(resp.list.into_iter().map(|v| vod_to_card(site, v)).collect())
}

fn vod_to_detail(site: &SiteConfig, vod: CmsVod) -> VideoDetail {
    let sources = parse_play_urls(&vod.vod_play_from, &vod.vod_play_url);
    VideoDetail {
        site_key: site.key.clone(),
        site_name: site.name.clone(),
        vod_id: vod.vod_id,
        name: vod.vod_name,
        pic: vod.vod_pic,
        remarks: vod.vod_remarks,
        content: vod.vod_content,
        year: vod.vod_year,
        area: vod.vod_area,
        actor: vod.vod_actor,
        director: vod.vod_director,
        score: vod
            .vod_score
            .map(|v| match v {
                serde_json::Value::String(s) => s,
                other => other.to_string(),
            })
            .unwrap_or_default(),
        type_name: vod.type_name,
        sources,
    }
}

pub async fn fetch_detail(
    client: &reqwest::Client,
    ua: &str,
    site: &SiteConfig,
    vod_id: i64,
) -> AppResult<VideoDetail> {
    // CMS 变体（type 4 / api，如 obx1）详情使用 ac=detail&ids=，
    // 标准苹果 CMS 使用 ac=videolist&ids=；两种路径互为兜底。
    let primary = if site.is_cms_variant() { "detail" } else { "videolist" };
    let fallback = if site.is_cms_variant() { "videolist" } else { "detail" };
    let mut first_match: Option<CmsVod> = None;
    for ac in [primary, fallback] {
        let url = build_cms_url(site, ac, "", 1, "", &vod_id.to_string());
        let Ok(resp) = fetch_cms(client, ua, site, &url).await else {
            continue;
        };
        let Some(vod) = resp.list.into_iter().find(|v| v.vod_id == vod_id) else {
            continue;
        };
        if !vod.vod_play_url.trim().is_empty() {
            return Ok(vod_to_detail(site, vod));
        }
        if first_match.is_none() {
            first_match = Some(vod);
        }
    }
    match first_match {
        Some(vod) => Ok(vod_to_detail(site, vod)),
        None => Err(AppError::msg("详情未找到该视频")),
    }
}

/// 仅非 http(s) 地址才标记为网页线路。
/// 不能仅凭 URL 缺少 .m3u8/.mp4 后缀就判为需要嗅探：大量采集站用无扩展名的
/// http(s) 播放地址（带 token/路由参数），误判会导致点击剧集时弹出嗅探窗口。
fn is_web_url(url: &str) -> bool {
    let lower = url.trim().to_lowercase();
    !(lower.starts_with("http://") || lower.starts_with("https://"))
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// 解码 percent-encode（如 obx1 返回的 https%3A%2F%2F...%2Findex.m3u8）
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 归一化 CMS 变体播放地址：去掉 `|||签名/附加信息` 并做 percent-decode
pub fn normalize_episode_url(raw: &str) -> String {
    let cleaned = raw.split("|||").next().unwrap_or(raw).trim();
    percent_decode(cleaned)
}

/// 解析 vod_play_from / vod_play_url
/// from: "dbm3u8$$$ydm3u8"；url: "第01集$https://a.m3u8#第02集$https://b.m3u8$$$第01集$https://c.m3u8"
pub fn parse_play_urls(from: &str, urls: &str) -> Vec<PlaySource> {
    let url_groups: Vec<&str> = urls.split("$$$").collect();
    let from_names: Vec<&str> = if from.is_empty() {
        vec![]
    } else {
        from.split("$$$").collect()
    };
    if url_groups.is_empty() {
        return vec![];
    }
    let mut sources = Vec::with_capacity(url_groups.len());
    for (gi, group) in url_groups.iter().enumerate() {
        let name = from_names
            .get(gi)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("线路{}", gi + 1));
        let mut episodes = Vec::new();
        for (ei, ep) in group.split('#').enumerate() {
            let ep = ep.trim();
            if ep.is_empty() {
                continue;
            }
            let (name, url) = match ep.split_once('$') {
                Some((n, u)) => (n.trim().to_string(), u.trim().to_string()),
                None => (format!("第{}集", ei + 1), ep.to_string()),
            };
            let url = normalize_episode_url(&url);
            if url.is_empty() {
                continue;
            }
            let is_web = is_web_url(&url);
            episodes.push(Episode { name, url, is_web });
        }
        if !episodes.is_empty() {
            sources.push(PlaySource { name, episodes });
        }
    }
    sources
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_play_urls() {
        let from = "dbm3u8$$$web";
        let urls = "第01集$https://a.com/1.m3u8#第02集$https://a.com/2.m3u8$$$第01集$https://a.com/play/1#第02集$csp_xxx.jar";
        let sources = parse_play_urls(from, urls);
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[0].name, "dbm3u8");
        assert_eq!(sources[0].episodes.len(), 2);
        assert!(!sources[0].episodes[0].is_web);
        assert!(!sources[1].episodes[0].is_web); // 无扩展名但仍是可直接播放的 http(s) 地址
        assert!(sources[1].episodes[1].is_web);
    }

    #[test]
    fn test_build_url_plain() {
        let mut site = SiteConfig::default();
        site.api = "https://x.com/api.php/provide/vod".into();
        let u = build_cms_url(&site, "videolist", "6", 2, "", "");
        assert_eq!(u, "https://x.com/api.php/provide/vod?ac=videolist&t=6&pg=2");
        let u2 = build_cms_url(&site, "videolist", "", 1, "海贼", "");
        assert_eq!(
            u2,
            "https://x.com/api.php/provide/vod?ac=videolist&pg=1&wd=%E6%B5%B7%E8%B4%BC"
        );
    }

    #[test]
    fn test_build_url_template() {
        let mut site = SiteConfig::default();
        site.api = "https://x.com/vod?ac={ac}&t={t}&pg={pg}&wd={wd}&ids={ids}".into();
        let u = build_cms_url(&site, "list", "0", 1, "", "");
        assert_eq!(u, "https://x.com/vod?ac=list&t=0&pg=1&wd=&ids=");
    }

    #[test]
    fn test_cms_variant_url_and_encoded_play_urls() {
        let mut site = SiteConfig::default();
        site.api = "https://obox.zwdk.org/api/tvbox/source/1?conv=2&token=abc".into();
        site.type_raw = serde_json::json!(4);
        site.normalize();
        assert!(site.is_cms_variant());
        assert_eq!(
            build_cms_url(&site, "detail", "", 1, "", "576088"),
            "https://obox.zwdk.org/api/tvbox/source/1?conv=2&token=abc&ac=detail&pg=1&ids=576088"
        );
        assert_eq!(
            build_cms_url(&site, "videolist", "movie", 2, "", ""),
            "https://obox.zwdk.org/api/tvbox/source/1?conv=2&token=abc&ac=videolist&t=movie&pg=2"
        );
        let from = "高清线路1$$$高清线路2";
        let urls = "第01集$https%3A%2F%2Fsvip.example.com%2Findex.m3u8%3Ftoken%3Da%26b%3D1|||eyJzaWQiOiI1NzYwODgifQ#第02集$https%3A%2F%2Fsvip.example.com%2F2.m3u8$$$第01集$https%3A%2F%2Fv2.example.com%2F1.m3u8";
        let sources = parse_play_urls(from, urls);
        assert_eq!(sources.len(), 2);
        assert_eq!(sources[0].name, "高清线路1");
        assert_eq!(sources[0].episodes.len(), 2);
        assert_eq!(sources[0].episodes[0].url, "https://svip.example.com/index.m3u8?token=a&b=1");
        assert_eq!(sources[0].episodes[1].url, "https://svip.example.com/2.m3u8");
        assert_eq!(sources[1].episodes[0].url, "https://v2.example.com/1.m3u8");
        assert!(!sources[0].episodes[0].is_web);
    }

    #[test]
    fn test_cms_variant_response_with_null_and_string_class() {
        let payload = r#"{
            "class": [null, {"type_id": "movie", "type_name": "选电影"}, {"type_id": 2, "type_name": "电视剧"}],
            "list": [null, {"vod_id": "576088", "vod_name": "无声的回响", "vod_play_from": "", "vod_play_url": ""}]
        }"#;
        let resp: crate::models::CmsListResponse = serde_json::from_str(payload).unwrap();
        assert_eq!(resp.class.len(), 2);
        assert_eq!(resp.class[0].type_id, "movie");
        assert_eq!(resp.class[1].type_id, "2");
        assert_eq!(resp.list.len(), 1);
        assert_eq!(resp.list[0].vod_id, 576088);
    }
}
