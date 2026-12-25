// 应用设置：settings.json（与订阅同目录），设置页可视化修改
// 对齐原版 tvbox-desktop 的「通用」「AI 总结」设置区
use crate::error::AppResult;
use crate::state::USER_AGENT;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AiSettings {
    /// OpenAI 兼容 API Key（DeepSeek 等），仅存本机
    pub api_key: String,
    /// 模型名，默认 deepseek-flash
    pub model: String,
    /// 接口地址，留空 = https://api.deepseek.com（自动拼 /chat/completions）
    pub base_url: String,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            api_key: String::new(),
            model: "deepseek-flash".into(),
            base_url: String::new(),
        }
    }
}

/// 广告过滤高级配置（参考 NextTV：域名规则 / 结构化 URL / DISCONTINUITY 智能识别）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AdFilterSettings {
    /// 启用广告域名 / URL 规则
    pub enable_domain_rule: bool,
    /// 启用基于 #EXT-X-DISCONTINUITY 分组的智能识别
    pub enable_heuristic_rule: bool,
    /// 启用主机名 / 路径 / 查询参数结构化匹配
    pub enable_structured_rules: bool,
    /// 启发式广告组最短时长（秒）
    pub min_ad_duration: u32,
    /// 启发式广告组最长时长（秒）
    pub max_ad_duration: u32,
    /// 启发式广告组最多分段数
    pub max_consecutive_ad_segments: u32,
    /// 启发式删除时长占比上限，超过则回退到仅域名规则
    pub max_removal_ratio: f64,
    /// 清理残留的 #EXT-X-DISCONTINUITY 标记
    pub strip_discontinuity: bool,
    /// 用户自定义广告域名关键词（每行一条）
    pub custom_ad_domains: Vec<String>,
    /// 用户自定义白名单域名关键词（每行一条）
    pub custom_safe_domains: Vec<String>,
    /// 远程规则 JSON 地址（仅允许 https 或本机）
    pub remote_rules_url: String,
    /// 远程规则：广告域名
    pub remote_ad_domains: Vec<String>,
    /// 远程规则：白名单域名
    pub remote_safe_domains: Vec<String>,
    /// 远程规则：强制广告域名（无视白名单）
    pub remote_force_ad_domains: Vec<String>,
    /// 打开设置页时自动刷新远程规则
    pub auto_update_rules: bool,
}

impl Default for AdFilterSettings {
    fn default() -> Self {
        Self {
            enable_domain_rule: true,
            enable_heuristic_rule: true,
            enable_structured_rules: true,
            min_ad_duration: 3,
            max_ad_duration: 180,
            max_consecutive_ad_segments: 15,
            max_removal_ratio: 0.35,
            strip_discontinuity: true,
            custom_ad_domains: Vec::new(),
            custom_safe_domains: Vec::new(),
            remote_rules_url: String::new(),
            remote_ad_domains: Vec::new(),
            remote_safe_domains: Vec::new(),
            remote_force_ad_domains: Vec::new(),
            auto_update_rules: false,
        }
    }
}

impl AdFilterSettings {
    pub fn sanitized(mut self) -> Self {
        self.min_ad_duration = self.min_ad_duration.clamp(0, 600);
        self.max_ad_duration = self.max_ad_duration.clamp(1, 3600);
        if self.max_ad_duration < self.min_ad_duration {
            self.max_ad_duration = self.min_ad_duration;
        }
        self.max_consecutive_ad_segments = self.max_consecutive_ad_segments.clamp(1, 500);
        if !self.max_removal_ratio.is_finite() {
            self.max_removal_ratio = 0.35;
        }
        self.max_removal_ratio = self.max_removal_ratio.clamp(0.05, 1.0);
        self.custom_ad_domains = normalize_rules(self.custom_ad_domains);
        self.custom_safe_domains = normalize_rules(self.custom_safe_domains);
        self.remote_ad_domains = normalize_rules(self.remote_ad_domains);
        self.remote_safe_domains = normalize_rules(self.remote_safe_domains);
        self.remote_force_ad_domains = normalize_rules(self.remote_force_ad_domains);
        self.remote_rules_url = self.remote_rules_url.trim().to_string();
        if !self.remote_rules_url.is_empty() && !is_allowed_rule_url(&self.remote_rules_url) {
            self.remote_rules_url.clear();
        }
        self
    }
}

fn normalize_rules(list: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for raw in list {
        let s = raw.trim().to_lowercase();
        if s.is_empty() || s.len() > 200 || s.chars().any(|c| c.is_control()) {
            continue;
        }
        if !out.contains(&s) {
            out.push(s);
            if out.len() >= 500 {
                break;
            }
        }
    }
    out
}

/// 远程规则源仅允许 https（本机调试允许 localhost/127.0.0.1）
pub fn is_allowed_rule_url(value: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(value) else {
        return false;
    };
    if parsed.username() != "" || parsed.password().is_some() {
        return false;
    }
    if parsed.scheme() == "https" {
        return true;
    }
    parsed.scheme() == "http"
        && matches!(parsed.host_str(), Some("localhost" | "127.0.0.1"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    /// 聚合搜索并发数（1-32）
    pub search_concurrency: usize,
    /// 站点请求超时（秒）
    pub request_timeout: u64,
    /// 搜索结果过滤「解说/速看/混剪」
    pub hide_commentary: bool,
    /// 广告过滤主开关（默认开启）
    pub ad_filter_enabled: bool,
    /// 广告过滤高级配置
    pub ad_filter: AdFilterSettings,
    /// 界面密度：cozy | compact
    pub density: String,
    /// 强调色 #RRGGBB
    pub accent: String,
    /// 自定义 User-Agent，留空用内置默认
    pub ua: String,
    /// 外部播放器命令模板，{url} 代表播放地址，空 = 自动探测
    /// 例：C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe --fullscreen {url}
    pub ext_player: String,
    /// 界面主题：dark（默认）| light，同步控制窗口标题栏颜色
    pub theme: String,
    /// 检查更新的地址：返回 {"version":"x.y.z","notes":"...","url":"下载页"} 或纯文本版本号
    pub update_url: String,
    /// AI 总结（OpenAI 兼容接口）
    pub ai: AiSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            search_concurrency: 8,
            request_timeout: 20,
            hide_commentary: true,
            ad_filter_enabled: true,
            ad_filter: AdFilterSettings::default(),
            density: "cozy".into(),
            accent: "#2563eb".into(),
            ua: String::new(),
            ext_player: String::new(),
            theme: "dark".into(),
            update_url: String::new(),
            ai: AiSettings::default(),
        }
    }
}

impl AppSettings {
    pub fn effective_ua(&self) -> String {
        let ua = self.ua.trim();
        if ua.is_empty() {
            USER_AGENT.to_string()
        } else {
            ua.to_string()
        }
    }

    /// 保存前的钳制，防止前端传非法值
    pub fn sanitized(mut self) -> Self {
        self.search_concurrency = self.search_concurrency.clamp(1, 32);
        self.request_timeout = self.request_timeout.clamp(1, 120);
        if !self.density.eq("compact") {
            self.density = "cozy".into();
        }
        let a = self.accent.trim();
        self.accent = if is_hex_color(a) { a.to_lowercase() } else { "#2563eb".into() };
        if !self.theme.eq("light") {
            self.theme = "dark".into();
        }
        self.update_url = self.update_url.trim().to_string();
        self.ad_filter = self.ad_filter.sanitized();
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ad_filter_defaults_enabled_and_backward_compatible() {
        let old_json = r#"{"search_concurrency":8,"hide_commentary":true}"#;
        let s: AppSettings = serde_json::from_str(old_json).unwrap();
        assert!(s.ad_filter_enabled);
        assert!(s.ad_filter.enable_domain_rule);
        assert!(s.ad_filter.enable_heuristic_rule);
        assert_eq!(s.ad_filter.min_ad_duration, 3);
        assert_eq!(s.ad_filter.max_removal_ratio, 0.35);
    }

    #[test]
    fn ad_filter_sanitization_clamps_and_normalizes() {
        let mut s = AppSettings {
            ad_filter_enabled: false,
            ad_filter: AdFilterSettings {
                min_ad_duration: 9999,
                max_ad_duration: 1,
                max_removal_ratio: 9.0,
                custom_ad_domains: vec![" AdCdn.COM ".into(), "adcdn.com".into(), "".into()],
                remote_rules_url: "javascript:alert(1)".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        s = s.sanitized();
        assert!(!s.ad_filter_enabled);
        assert_eq!(s.ad_filter.min_ad_duration, 600);
        assert_eq!(s.ad_filter.max_ad_duration, 600);
        assert_eq!(s.ad_filter.max_removal_ratio, 1.0);
        assert_eq!(s.ad_filter.custom_ad_domains, vec!["adcdn.com"]);
        assert!(s.ad_filter.remote_rules_url.is_empty());
    }
}

fn is_hex_color(s: &str) -> bool {
    let b = s.strip_prefix('#').unwrap_or(s);
    b.len() == 6 && b.chars().all(|c| c.is_ascii_hexdigit())
}

fn settings_path(dir: &Path) -> PathBuf {
    dir.join("settings.json")
}

pub fn load_settings(dir: &Path) -> AppSettings {
    match std::fs::read_to_string(settings_path(dir)) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
        Err(_) => AppSettings::default(),
    }
}

pub fn save_settings(dir: &Path, s: &AppSettings) -> AppResult<()> {
    let p = settings_path(dir);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(s).unwrap_or_default())?;
    std::fs::rename(&tmp, &p)?;
    Ok(())
}
