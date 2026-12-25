// 订阅格式适配器：参考 NextTV 的适配器注册思路，把不同生态的订阅统一归一化为 TvboxConfig。
// 支持：
//   - TVBox A/B 格式（sites / lives / parses / tvboxDesktop）— 沿用原有 serde 反序列化
//   - CMS 变体格式（type 4 / api，如 https://sub.zwdk.org/obx1 的 Omnibox 订阅）
//   - LibreTV v2 格式（name / version / sources[] / liveSources[]）
//   - LunaTV / MoonTV 格式（cache_time / api_site{} / custom_category[] / lives{}）
use crate::error::{AppError, AppResult};
use crate::models::{LiveGroup, SiteConfig, TvboxConfig};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};

/// 识别出的订阅格式
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubscriptionFormat {
    Tvbox,
    CmsVariant,
    LibreTv,
    LunaTv,
}

impl SubscriptionFormat {
    pub fn as_str(self) -> &'static str {
        match self {
            SubscriptionFormat::Tvbox => "tvbox",
            SubscriptionFormat::CmsVariant => "cms_variant",
            SubscriptionFormat::LibreTv => "libretv",
            SubscriptionFormat::LunaTv => "lunatv",
        }
    }

    /// 根据订阅地址推断格式，仅用于结构歧义时消解；实际以内容结构为准。
    /// 例如 https://sub.zwdk.org/ltv1 -> libretv.json，https://sub.zwdk.org/mtv1 -> lunatv.json，
    /// https://sub.zwdk.org/obx1 -> CMS 变体（Omnibox type 4 API）。
    pub fn from_url(url: &str) -> Option<Self> {
        let parsed = url::Url::parse(url).ok();
        let path_query = parsed
            .as_ref()
            .map(|u| {
                format!(
                    "{}?{}",
                    u.path().to_lowercase(),
                    u.query().unwrap_or("").to_lowercase()
                )
            })
            .unwrap_or_else(|| url.to_lowercase());

        if ["libretv", "ltv1", "ltv2", "/ltv"].iter().any(|k| path_query.contains(k)) {
            return Some(SubscriptionFormat::LibreTv);
        }
        if ["lunatv", "moontv", "mtv1", "mtv2", "/mtv"].iter().any(|k| path_query.contains(k)) {
            return Some(SubscriptionFormat::LunaTv);
        }
        if ["obx1", "obx2", "/obx", "cms-variant", "cms_variant"]
            .iter()
            .any(|k| path_query.contains(k))
        {
            return Some(SubscriptionFormat::CmsVariant);
        }
        None
    }
}

/// 订阅格式适配器（与 NextTV 的 registerSubscriptionAdapter 思路一致）
pub struct SubscriptionAdapter {
    pub name: SubscriptionFormat,
    /// 返回 true 表示认可该结构（空数组也算匹配）
    pub detect: fn(&Value) -> bool,
    /// 把原始 JSON 转换为归一化 TvboxConfig
    pub convert: fn(&Value) -> AppResult<TvboxConfig>,
}

pub const ADAPTERS: &[SubscriptionAdapter] = &[
    SubscriptionAdapter {
        name: SubscriptionFormat::LibreTv,
        detect: is_libretv,
        convert: convert_libretv,
    },
    SubscriptionAdapter {
        name: SubscriptionFormat::LunaTv,
        detect: is_lunatv,
        convert: convert_lunatv,
    },
    SubscriptionAdapter {
        name: SubscriptionFormat::CmsVariant,
        detect: is_cms_variant,
        convert: convert_cms_variant,
    },
];

/// 仅按内容结构识别格式
pub fn detect_format(value: &Value) -> SubscriptionFormat {
    for adapter in ADAPTERS {
        if (adapter.detect)(value) {
            return adapter.name;
        }
    }
    SubscriptionFormat::Tvbox
}

/// 解析订阅文本（自动识别格式）；返回归一化配置与识别出的格式
pub fn parse_subscription(text: &str) -> AppResult<(TvboxConfig, SubscriptionFormat)> {
    parse_subscription_with_hint(text, None)
}

/// 带订阅地址提示的解析：先按地址提示尝试对应适配器（仍需结构匹配），
/// 再按内容结构依次尝试各适配器，最后回退原生 TVBox A/B 解析。
pub fn parse_subscription_with_hint(
    text: &str,
    hint: Option<SubscriptionFormat>,
) -> AppResult<(TvboxConfig, SubscriptionFormat)> {
    let (value, base58_used) = parse_json_value(text)?;

    if let Some(hint) = hint {
        if let Some(adapter) = ADAPTERS.iter().find(|a| a.name == hint) {
            if (adapter.detect)(&value) {
                let mut cfg = (adapter.convert)(&value)?;
                normalize_sites(&mut cfg);
                return Ok((cfg, adapter.name));
            }
        }
    }
    for adapter in ADAPTERS {
        if (adapter.detect)(&value) {
            let mut cfg = (adapter.convert)(&value)?;
            normalize_sites(&mut cfg);
            return Ok((cfg, adapter.name));
        }
    }

    // 原有 TVBox A/B 解析路径保持不变
    let mut cfg = if base58_used {
        serde_json::from_value::<TvboxConfig>(value)
    } else {
        serde_json::from_str::<TvboxConfig>(text)
    }
    .map_err(|e| AppError::Parse(format!("不是合法的 TVBox 配置 JSON: {e}")))?;
    normalize_sites(&mut cfg);
    Ok((cfg, SubscriptionFormat::Tvbox))
}

fn normalize_sites(cfg: &mut TvboxConfig) {
    for site in cfg.sites.iter_mut() {
        site.normalize();
    }
}

/// 解析 JSON；兼容 UTF-8 BOM 与 LunaTV 官方的 Base58 编码订阅文本
fn parse_json_value(text: &str) -> AppResult<(Value, bool)> {
    let trimmed = text.trim().trim_start_matches('\u{feff}').trim();
    match serde_json::from_str::<Value>(trimmed) {
        Ok(v) => Ok((v, false)),
        Err(json_err) => {
            if let Ok(bytes) = bs58::decode(trimmed).into_vec() {
                if let Ok(s) = std::str::from_utf8(&bytes) {
                    let inner = s.trim().trim_start_matches('\u{feff}').trim();
                    if let Ok(v) = serde_json::from_str::<Value>(inner) {
                        return Ok((v, true));
                    }
                }
            }
            Err(AppError::Parse(format!(
                "不是合法的 TVBox 配置 JSON: {json_err}"
            )))
        }
    }
}

// ---------- 结构识别 ----------

/// LibreTV v2：顶层 sources 数组（且不是 TVBox 的 sites）
fn is_libretv(v: &Value) -> bool {
    v.get("sources").is_some_and(Value::is_array) && v.get("sites").is_none()
}

/// LunaTV / MoonTV：api_site 对象；或 lives 对象 / custom_category 数组（TVBox 的 lives 是数组）
fn is_lunatv(v: &Value) -> bool {
    if v.get("api_site").is_some_and(Value::is_object) {
        return true;
    }
    v.get("api_site").is_none()
        && (v.get("lives").is_some_and(Value::is_object)
            || v.get("custom_category").is_some_and(Value::is_array))
}

/// CMS 变体（type 4 / api）：如 https://sub.zwdk.org/obx1 的 Omnibox 订阅，
/// sites 为 http(s) 接口（常见 /api/tvbox/source/），携带 spider 字段，type 为 4/"api"。
fn is_cms_variant(v: &Value) -> bool {
    let Some(sites) = v.get("sites").and_then(Value::as_array) else {
        return false;
    };
    let has_variant_api = sites.iter().any(|s| {
        s.get("api")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_lowercase()
            .contains("/api/tvbox/source/")
    });
    let has_type4 = sites.iter().any(|s| match s.get("type") {
        Some(Value::Number(n)) => n.as_i64() == Some(4),
        Some(Value::String(t)) => {
            matches!(t.to_lowercase().as_str(), "api" | "json" | "4")
        }
        _ => false,
    });
    let has_spider = v
        .get("spider")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty());
    (has_variant_api && has_type4)
        || (has_spider && has_type4 && v.get("format").is_none())
}

fn convert_cms_variant(v: &Value) -> AppResult<TvboxConfig> {
    let mut cfg: TvboxConfig = serde_json::from_value(v.clone())
        .map_err(|e| AppError::Parse(format!("CMS 变体订阅解析失败: {e}")))?;
    for site in cfg.sites.iter_mut() {
        if site.api.to_lowercase().contains("/api/tvbox/source/") && site.kind != "api" {
            site.type_raw = json!(4);
        }
    }
    if cfg.name.as_deref().unwrap_or_default().trim().is_empty() {
        let omnibox = v
            .get("spider")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_lowercase()
            .contains("omnibox");
        cfg.name = Some(if omnibox {
            "Omnibox CMS 变体".into()
        } else {
            "CMS 变体订阅".into()
        });
    }
    cfg.format = Some("cms-variant/1".into());
    Ok(cfg)
}

// ---------- 字段提取与 key 生成 ----------

fn field_str(obj: &Map<String, Value>, keys: &[&str]) -> String {
    for k in keys {
        if let Some(s) = obj.get(*k).and_then(Value::as_str) {
            let s = s.trim();
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    String::new()
}

fn is_http_url(s: &str) -> bool {
    let lower = s.to_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

/// 与 htmlsite::link_hash 同款的 FNV-1a，保证同一 URL 刷新前后 key 稳定
fn stable_key(prefix: &str, seed: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in seed.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{prefix}_{:08x}", (h ^ (h >> 32)) as u32)
}

fn unique_key(seen: &mut HashSet<String>, preferred: &str, seed: &str) -> String {
    let base = if preferred.is_empty() {
        stable_key("site", seed)
    } else {
        preferred.to_string()
    };
    let mut key = base.clone();
    let mut n = 2;
    while !seen.insert(key.clone()) {
        key = format!("{base}_{n}");
        n += 1;
    }
    key
}

fn cms_site(key: String, name: String, api: String) -> SiteConfig {
    SiteConfig {
        key,
        name,
        api,
        type_raw: json!(3), // 苹果 CMS V10 JSON 接口 -> normalize() 后 kind="cms"
        searchable: 1,
        quick_search: 0,
        filterable: 0,
        ..Default::default()
    }
}

// ---------- LibreTV v2 适配器 ----------

fn convert_libretv(v: &Value) -> AppResult<TvboxConfig> {
    let version = match v.get("version") {
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::String(s)) if !s.trim().is_empty() => s.trim().to_string(),
        _ => "2".to_string(),
    };
    let mut cfg = TvboxConfig {
        format: Some(format!("libretv/{version}")),
        name: v.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        ..Default::default()
    };
    let mut seen_keys = HashSet::new();
    let mut seen_urls = HashSet::new();

    for item in v.get("sources").and_then(Value::as_array).into_iter().flatten() {
        let Some(obj) = item.as_object() else { continue };
        // 兼容 NextTV 的字段别名（url / api / apiUrl / baseUrl，name / title / siteName）
        let api = field_str(obj, &["url", "api", "apiUrl", "baseUrl"]);
        if !is_http_url(&api) || !seen_urls.insert(api.clone()) {
            continue;
        }
        let name = field_str(obj, &["name", "title", "siteName"]);
        let preferred = field_str(obj, &["key", "id"]);
        let key = unique_key(&mut seen_keys, &preferred, &api);
        cfg.sites.push(cms_site(
            key.clone(),
            if name.is_empty() { key } else { name },
            api,
        ));
    }

    for item in v.get("liveSources").and_then(Value::as_array).into_iter().flatten() {
        let Some(obj) = item.as_object() else { continue };
        let url = field_str(obj, &["url", "m3u"]);
        if !is_http_url(&url) {
            continue;
        }
        let name = field_str(obj, &["name", "title"]);
        cfg.lives.push(LiveGroup {
            name: if name.is_empty() { url.clone() } else { name },
            url,
            ..Default::default()
        });
    }

    Ok(cfg)
}

// ---------- LunaTV / MoonTV 适配器 ----------

fn convert_lunatv(v: &Value) -> AppResult<TvboxConfig> {
    let mut cfg = TvboxConfig {
        format: Some("lunatv/1".into()),
        name: v.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
        ..Default::default()
    };
    let mut seen_keys = HashSet::new();
    let mut seen_urls = HashSet::new();

    if let Some(map) = v.get("api_site").and_then(Value::as_object) {
        for (map_key, entry) in sorted_entries(map) {
            let Some(obj) = entry.as_object() else { continue };
            let api = field_str(obj, &["api", "url", "apiUrl", "baseUrl"]);
            if !is_http_url(&api) || !seen_urls.insert(api.clone()) {
                continue;
            }
            let name = field_str(obj, &["name", "title", "siteName"]);
            let preferred = field_str(obj, &["key", "id"]);
            let preferred = if preferred.is_empty() { map_key } else { &preferred };
            let key = unique_key(&mut seen_keys, preferred, &api);
            let mut site = cms_site(
                key.clone(),
                if name.is_empty() { key } else { name },
                api,
            );
            // LunaTV 的 detail 为站点网页根地址，本项目暂不用于 CMS 接口链路，但保留字段避免信息丢失
            site.detail = non_empty_str(v_field(obj, "detail"));
            cfg.sites.push(site);
        }
    }

    if let Some(map) = v.get("lives").and_then(Value::as_object) {
        for (map_key, entry) in sorted_entries(map) {
            let Some(obj) = entry.as_object() else { continue };
            let url = field_str(obj, &["url", "m3u"]);
            if !is_http_url(&url) {
                continue;
            }
            let name = field_str(obj, &["name", "title"]);
            cfg.lives.push(LiveGroup {
                name: if name.is_empty() { map_key.to_string() } else { name },
                url,
                ..Default::default()
            });
        }
    }

    Ok(cfg)
}

fn sorted_entries(map: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let btree: BTreeMap<&String, &Value> = map.iter().collect();
    btree.into_iter().collect()
}

fn v_field<'a>(obj: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    obj.get(key).and_then(Value::as_str)
}

fn non_empty_str(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_url_hint() {
        assert_eq!(
            SubscriptionFormat::from_url("https://sub.zwdk.org/ltv1"),
            Some(SubscriptionFormat::LibreTv)
        );
        assert_eq!(
            SubscriptionFormat::from_url("https://ypora.zwdk.org/d/sh/libretv.json"),
            Some(SubscriptionFormat::LibreTv)
        );
        assert_eq!(
            SubscriptionFormat::from_url("https://sub.zwdk.org/mtv1"),
            Some(SubscriptionFormat::LunaTv)
        );
        assert_eq!(
            SubscriptionFormat::from_url("https://ypora.zwdk.org/d/sh/lunatv.json"),
            Some(SubscriptionFormat::LunaTv)
        );
        assert_eq!(
            SubscriptionFormat::from_url("https://example.com/config.json"),
            None
        );
    }

    #[test]
    fn test_libretv_parse() {
        let json = r#"{
          "name": "LTV1",
          "version": 2,
          "sources": [
            {"name": "无水印1", "url": "http://cjwsy.133119.xyz/cjapi/mc10/vod/json.html", "isAdult": false},
            {"name": "光速", "url": "https://api.guangsuapi.com/api.php/provide/vod/josn"},
            {"name": "光速重复", "url": "https://api.guangsuapi.com/api.php/provide/vod/josn"},
            {"name": "忽略非http", "url": "csp_xxx.jar"}
          ],
          "liveSources": [
            {"name": "大陆", "url": "https://iptv-org.github.io/iptv/countries/cn.m3u"}
          ]
        }"#;
        let (cfg, fmt) = parse_subscription_with_hint(json, SubscriptionFormat::from_url("https://sub.zwdk.org/ltv1")).unwrap();
        assert_eq!(fmt, SubscriptionFormat::LibreTv);
        assert_eq!(cfg.format.as_deref(), Some("libretv/2"));
        assert_eq!(cfg.name.as_deref(), Some("LTV1"));
        assert_eq!(cfg.sites.len(), 2);
        assert_eq!(cfg.sites[0].name, "无水印1");
        assert_eq!(cfg.sites[0].api, "http://cjwsy.133119.xyz/cjapi/mc10/vod/json.html");
        assert_eq!(cfg.sites[0].kind, "cms");
        assert_eq!(cfg.sites[0].searchable, 1);
        assert_eq!(cfg.lives.len(), 1);
        assert_eq!(cfg.lives[0].name, "大陆");
        assert_eq!(cfg.lives[0].url, "https://iptv-org.github.io/iptv/countries/cn.m3u");

        // 同一 URL 刷新后 key 稳定
        let (cfg2, _) = parse_subscription(json).unwrap();
        assert_eq!(cfg.sites[0].key, cfg2.sites[0].key);
    }

    #[test]
    fn test_lunatv_parse() {
        let json = r#"{
          "cache_time": 7200,
          "api_site": {
            "wsy": {"name": "无水印", "api": "https://api.wsyzy.net/api.php/provide/vod"},
            "hh": {"name": "豪华", "api": "https://hhzyapi.com/api.php/provide/vod/at/json", "detail": "https://hhzyapi.com"}
          },
          "custom_category": [{"name": "华语", "type": "movie", "query": "华语"}],
          "lives": {"cctv": {"name": "央视", "url": "https://example.com/tv.m3u", "ua": "okhttp/3.15", "epg": "https://example.com/epg.xml"}}
        }"#;
        let (cfg, fmt) = parse_subscription_with_hint(json, SubscriptionFormat::from_url("https://sub.zwdk.org/mtv1")).unwrap();
        assert_eq!(fmt, SubscriptionFormat::LunaTv);
        assert_eq!(cfg.format.as_deref(), Some("lunatv/1"));
        assert_eq!(cfg.sites.len(), 2);
        assert_eq!(cfg.sites[0].key, "hh");
        assert_eq!(cfg.sites[0].name, "豪华");
        assert_eq!(cfg.sites[0].detail.as_deref(), Some("https://hhzyapi.com"));
        assert_eq!(cfg.sites[0].kind, "cms");
        assert_eq!(cfg.sites[1].key, "wsy");
        assert_eq!(cfg.lives.len(), 1);
        assert_eq!(cfg.lives[0].name, "央视");
        assert_eq!(cfg.lives[0].url, "https://example.com/tv.m3u");
    }

    #[test]
    fn test_lunatv_base58() {
        let json = r#"{"api_site":{"a":{"name":"A","api":"https://a.com/api.php/provide/vod"}}}"#;
        let encoded = bs58::encode(json).into_string();
        let (cfg, fmt) = parse_subscription(&encoded).unwrap();
        assert_eq!(fmt, SubscriptionFormat::LunaTv);
        assert_eq!(cfg.sites.len(), 1);
        assert_eq!(cfg.sites[0].key, "a");
    }

    #[test]
    fn test_tvbox_compat() {
        let json = r#"{
          "format": "tvbox-desktop/1",
          "name": "原生订阅",
          "sites": [
            {"key": "a", "name": "A", "api": "https://a.com/api.php/provide/vod", "type": 3, "searchable": 1}
          ],
          "lives": [{"name": "直播", "url": "https://a.com/tv.m3u"}]
        }"#;
        let (cfg, fmt) = parse_subscription(json).unwrap();
        assert_eq!(fmt, SubscriptionFormat::Tvbox);
        assert_eq!(cfg.format.as_deref(), Some("tvbox-desktop/1"));
        assert_eq!(cfg.name.as_deref(), Some("原生订阅"));
        assert_eq!(cfg.sites[0].kind, "cms");
        assert_eq!(cfg.sites[0].key, "a");
        assert_eq!(cfg.lives.len(), 1);
    }

    #[test]
    fn test_real_ltv1_fixture() {
        // https://sub.zwdk.org/ltv1 -> https://ypora.zwdk.org/d/sh/libretv.json
        let text = include_str!("../tests/fixtures/libretv-ltv1.json");
        let (cfg, fmt) = parse_subscription_with_hint(
            text,
            SubscriptionFormat::from_url("https://sub.zwdk.org/ltv1"),
        )
        .unwrap();
        assert_eq!(fmt, SubscriptionFormat::LibreTv);
        assert_eq!(cfg.name.as_deref(), Some("LTV1"));
        assert_eq!(cfg.format.as_deref(), Some("libretv/2"));
        assert_eq!(cfg.sites.len(), 23);
        assert!(cfg.sites.iter().all(|s| s.kind == "cms" && s.searchable == 1));
        assert_eq!(cfg.lives.len(), 2);
        assert_eq!(cfg.lives[0].name, "大陆");
    }

    #[test]
    fn test_real_mtv1_fixture() {
        // https://sub.zwdk.org/mtv1 -> https://ypora.zwdk.org/d/sh/lunatv.json
        let text = include_str!("../tests/fixtures/lunatv-mtv1.json");
        let (cfg, fmt) = parse_subscription_with_hint(
            text,
            SubscriptionFormat::from_url("https://sub.zwdk.org/mtv1"),
        )
        .unwrap();
        assert_eq!(fmt, SubscriptionFormat::LunaTv);
        assert_eq!(cfg.format.as_deref(), Some("lunatv/1"));
        assert_eq!(cfg.sites.len(), 23);
        assert_eq!(cfg.sites[0].key, "360");
        assert_eq!(cfg.sites[0].name, "360");
        assert!(cfg.sites.iter().all(|s| s.kind == "cms" && s.searchable == 1));
        assert!(cfg.lives.is_empty());
    }

    #[test]
    fn test_nexttv_sources_api_alias() {
        let json = r#"{"sources":[{"name":"别名源","key":"alias","api":"https://a.com/api.php/provide/vod"}]}"#;
        let (cfg, fmt) = parse_subscription(json).unwrap();
        assert_eq!(fmt, SubscriptionFormat::LibreTv);
        assert_eq!(cfg.sites[0].key, "alias");
        assert_eq!(cfg.sites[0].api, "https://a.com/api.php/provide/vod");
    }

    #[test]
    fn test_cms_variant_obx1() {
        // https://sub.zwdk.org/obx1 形态：type 4 + /api/tvbox/source/ + spider + lives
        let json = r#"{
          "lives": [{"name": "大陆", "type": 0, "url": "https://live.example.com/iptv.m3u"}],
          "sites": [
            {"api": "https://obox.zwdk.org/api/tvbox/source/2131575119909228544?conv=2&token=abc", "filterable": 0, "indexs": 1, "key": "2131575119909228544", "name": "豆瓣推荐", "searchable": 1, "type": 4},
            {"api": "https://obox.zwdk.org/api/tvbox/source/2131603032482254848?conv=2&token=abc", "filterable": 0, "key": "2131603032482254848", "name": "荐片", "searchable": 1, "type": 4}
          ],
          "spider": "https://obox.zwdk.org/Omnibox.jar;md5;16e1a670c0f8ce12bd993c1b488aacde"
        }"#;
        let hint = SubscriptionFormat::from_url("https://sub.zwdk.org/obx1");
        assert_eq!(hint, Some(SubscriptionFormat::CmsVariant));
        let (cfg, fmt) = parse_subscription_with_hint(json, hint).unwrap();
        assert_eq!(fmt, SubscriptionFormat::CmsVariant);
        assert_eq!(cfg.format.as_deref(), Some("cms-variant/1"));
        assert_eq!(cfg.name.as_deref(), Some("Omnibox CMS 变体"));
        assert_eq!(cfg.sites.len(), 2);
        assert!(cfg.sites.iter().all(|s| s.kind == "api" && s.is_cms_variant()));
        assert_eq!(cfg.lives.len(), 1);
    }
}
