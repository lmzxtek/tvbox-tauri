# 订阅格式兼容与结构映射

本项目参考 [NextTV](https://github.com/lmzxtek/NextTV) 的「订阅适配器」思路，在解析入口（`src-tauri/src/subscription_format.rs`）注册格式适配器，把外部订阅统一归一化为内部 `TvboxConfig`。所有订阅入口（`add_subscription_url` / `add_subscription_local` / `add_subscription_raw` / `refresh_subscription`）共用同一套解析逻辑。

## 1. 支持的格式与识别规则

| 格式 | 典型地址 / 特征 | 识别条件 |
| --- | --- | --- |
| TVBox A/B（原有） | 任意含 `sites` 的 JSON、`format: "tvbox-desktop/1"` | 未命中下面两个适配器时，沿用原 `serde_json` 反序列化 |
| LibreTV v2 | `https://sub.zwdk.org/ltv1`（301 → `libretv.json`） | 顶层 `sources` 为数组且无 `sites` |
| LunaTV / MoonTV | `https://sub.zwdk.org/mtv1`（301 → `lunatv.json`） | 顶层 `api_site` 为对象；或 `lives` 为对象 / `custom_category` 为数组且无 `api_site` |

解析顺序：

1. 文本去 BOM 与首尾空白；若为 JSON 直接解析，否则尝试 **Base58 解码后再解析 JSON**（LunaTV 官方订阅常以 Base58 文本下发，非加密）。
2. 若订阅地址路径/查询含 `libretv` / `ltv1` / `ltv2` / `/ltv` 或 `lunatv` / `moontv` / `mtv1` / `mtv2` / `/mtv`，优先尝试对应适配器（**仍须通过结构检测**，避免地址与内容不符时误判）。
3. 依次尝试 LibreTV、LunaTV 适配器；都不匹配时回退原生 TVBox A/B 解析。

识别结果写入 `Subscription.format`（`tvbox` / `libretv` / `lunatv`），设置页会以徽标显示。

## 2. 字段映射

### 2.1 LibreTV v2 → `TvboxConfig`

| 输入字段 | 类型 | 支持 | 输出字段 | 说明 |
| --- | --- | --- | --- | --- |
| `name` | string | ✅ | `TvboxConfig.name` | 订阅名称，空则回退订阅 URL |
| `version` | number/string | ✅ | `TvboxConfig.format = "libretv/<version>"` | 缺省按 `2` |
| `sources[].name` / `title` / `siteName` | string | ✅ | `sites[].name` | 与 NextTV 别名一致；为空用生成的 key |
| `sources[].url` / `api` / `apiUrl` / `baseUrl` | string | ✅ | `sites[].api` | 仅接受 `http(s)`，按 URL 去重 |
| `sources[].key` / `id` | string | ✅ | `sites[].key` | 无则按 `api` 做 FNV-1a 生成 `site_xxxxxxxx`，刷新前后稳定 |
| `sources[].isAdult` | bool | 识别但忽略 | — | 不做成人过滤，不改变站点数量 |
| `liveSources[].name` / `title` | string | ✅ | `lives[].name` | 为空用 `url` |
| `liveSources[].url` / `m3u` | string | ✅ | `lives[].url` | 与 B 格式远程直播源一致，可直接被 `live.rs` 拉取 |

所有映射出的站点统一置 `type = 3`（苹果 CMS V10 JSON）、`searchable = 1`，`normalize()` 后 `kind = "cms"`。

### 2.2 LunaTV / MoonTV → `TvboxConfig`

| 输入字段 | 类型 | 支持 | 输出字段 | 说明 |
| --- | --- | --- | --- | --- |
| `name` | string | ✅ | `TvboxConfig.name` | 可选，空则回退订阅 URL |
| `api_site` | object | ✅ | `sites[]` | 键为源 ID，按 key 排序输出 |
| `api_site.<key>` | string | ✅ | `sites[].key` | 对象内 `key`/`id` 存在时优先；重复 key 自动加 `_2` |
| `api_site.<key>.name` / `title` / `siteName` | string | ✅ | `sites[].name` | 为空用 key |
| `api_site.<key>.api` / `url` / `apiUrl` / `baseUrl` | string | ✅ | `sites[].api` | 仅接受 `http(s)`，按 URL 去重 |
| `api_site.<key>.detail` | string | 保留 | `sites[].detail` | 站点网页根地址；桌面端 CMS 链路暂不使用，避免信息丢失 |
| `lives` | object | ✅ | `lives[]` | 键为直播源 ID（注意 TVBox 的 `lives` 是数组） |
| `lives.<key>.name` / `title` | string | ✅ | `lives[].name` | 为空用 map key |
| `lives.<key>.url` / `m3u` | string | ✅ | `lives[].url` | 仅接受 `http(s)` |
| `lives.<key>.ua` / `epg` | string | 识别但忽略 | — | 本项目直播拉取使用全局 UA，不含 EPG |
| `cache_time` | number | 识别但忽略 | — | 本项目使用设置页的全局请求超时 |
| `custom_category` | array | 识别但忽略 | — | 豆瓣分类导航，与 TVBox 的 `tvboxDesktop.home.sections` 语义不同 |

`format` 固定为 `"lunatv/1"`；站点同样置 `type = 3`、`searchable = 1`、`kind = "cms"`。

### 2.3 主要格式差异

| 维度 | LibreTV | LunaTV | TVBox A/B |
| --- | --- | --- | --- |
| 站点集合 | `sources: [...]` 数组 | `api_site: { key: {...} }` 对象 | `sites: [...]` 数组 |
| 站点地址字段 | `url` | `api` | `api` |
| 站点 key | 无（由 URL 生成）或 `key`/`id` | map 键 | 必填 `key` |
| 站点类型 | 无，默认 CMS V10 | 无，默认 CMS V10 | `type`（0-4 / 字符串） |
| 直播源 | `liveSources: [...]` 数组 | `lives: { key: {...} }` 对象 | `lives: [...]` 数组（或 `groups` 内嵌） |
| 编码 | JSON | JSON 或 Base58(JSON) | JSON |
| 扩展字段 | `version`、`isAdult` | `cache_time`、`custom_category`、`detail`、`ua`、`epg` | `headers`、`parses`、`tvboxDesktop` |

## 3. 预期输出结构

### 3.1 归一化配置 `TvboxConfig`（写入 `Subscription.config`）

```json
{
  "format": "libretv/2",
  "name": "LTV1",
  "sites": [
    {
      "key": "site_9a1b2c3d",
      "name": "无水印1",
      "api": "http://cjwsy.133119.xyz/cjapi/mc10/vod/json.html",
      "type": 3,
      "searchable": 1,
      "quick_search": 0,
      "filterable": 0,
      "categories": [],
      "header": {},
      "enabled": null,
      "kind": "cms",
      "rules": null,
      "unsupported_reason": ""
    }
  ],
  "lives": [
    { "name": "大陆", "url": "https://iptv-org.github.io/iptv/countries/cn.m3u", "type": 0, "groups": [] }
  ],
  "parses": [],
  "headers": [],
  "tvboxDesktop": { "home": { "sections": [] } }
}
```

LunaTV 订阅（`https://sub.zwdk.org/mtv1`）输出形态相同，差异仅在 `format: "lunatv/1"`、站点 `key` 使用 `api_site` 的键（如 `"wsy"`、`"hh"`）、可选 `detail` 字段以及 `lives` 来源。

### 3.2 订阅接口返回 `Subscription`

```json
{
  "id": "sub-...",
  "name": "LTV1",
  "url": "https://sub.zwdk.org/ltv1",
  "created_at": 1766640000000,
  "updated_at": 1766640000000,
  "enabled": true,
  "format": "libretv",
  "config": { "...": "与 3.1 一致的 TvboxConfig" }
}
```

`mtv1` 对应 `format: "lunatv"`；原有 TVBox 订阅为 `format: "tvbox"`（历史 `subscriptions.json` 中缺该字段时按兼容值读取，不影响加载）。

## 4. 兼容性说明

- 原生 TVBox A/B 订阅、内置订阅、本地 JSON、粘贴 JSON 走原有解析路径，行为不变。
- 刷新订阅复用 `merge_refreshed`：LibreTV 站点 key 由 URL 哈希生成，LunaTV 站点 key 为 `api_site` 键，因此刷新后仍能保留用户在设置页设置的启用/停用状态。
- 非 `http(s)` 站点地址、重复 URL 会被跳过；单条结构异常不影响其它条目。
- 测试夹具取自两个真实示例地址，见 `src-tauri/tests/fixtures/`；运行 `cargo test --offline` 验证。
