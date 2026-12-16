# 设计思路

micro-shorturl 是短网址微服务模块。它基于数据库表 `su_link` 维护「短码 → 目标地址」映射，通过 Redis 正/负缓存、失效惰性判断与访问埋点构成完整跳转链路，通过同目标复用、短码冲突升位与唯一索引兜底保证短码唯一、短链不重复建链。模块共三个入口：宿主应用经 `ShortUrlApi` 创建短链、用户经 `GET /d/{shortCode}` 公开跳转、管理端经 `SuLinkRest` / `SuStatRest` 管理短链与查看统计。

## 整体架构（三入口）

```
入口一：宿主应用创建短链
    ShortUrlApi.create(ShortUrlCreateReq)
        └─► SuLinkService（目标校验 → 复用判定 → 短码生成 → 落库 → 清缓存）

入口二：用户公开跳转（免鉴权）
    GET /d/{shortCode} → RedirectRest
        └─► RedirectService（正负缓存 → 回源 → 失效判断 → 访问埋点 → 302/404）

入口三：管理端管理（sh-mdm-ui，前缀 /micro-shorturl，需鉴权）
    SuLinkRest（分页/详情/改目标/启停/删除） ──► SuLinkService
    SuStatRest（PV/UV 汇总/访问明细分页）   ──► SuVisitLogService
        └─► SuLinkMapper / SuVisitLogMapper → su_link / su_visit_log
            缓存：Redis  micro-shorturl:code:{shortCode}
```

三个入口职责边界：

1. **创建入口**：`ShortUrlApi` 为宿主应用唯一编程式入口，委托 `SuLinkService` 完成复用判定与短码生成；创建成功落库后删除对应短码缓存（正负缓存共用同一 key，删除即同时清除）
2. **跳转入口**：`RedirectRest` 不挂模块前缀，是模块中唯一免鉴权路径；`RedirectService` 负责缓存解析、回源、失效判断与访问埋点，最终返回 302 或 404
3. **管理入口**：管理端经 `SuLinkRest` 维护短链、经 `SuStatRest` 查看统计；三个写操作（改目标/启停/删除）成功后均清除对应短码缓存，保证跳转即时生效

## 跳转链路

```
GET /d/{shortCode} → RedirectRest → RedirectService.resolve(shortCode, request)
    │
    ├─ 1. 短码规范化（统一小写）+ 格式校验（32 字符集、长度 6~16）
    │        格式非法 → 直接 404（不回源、不写缓存）
    ├─ 2. 读缓存（key：micro-shorturl:code:{code}）
    │        值为 "N"           → 负缓存命中 → 404
    │        值为 JSON          → 正缓存命中（TTL 1h）
    │        未命中 / JSON 损坏 → 按未命中处理 ↓
    ├─ 3. 回源 su_link（按短码查询）
    │        不存在 → 写负缓存（TTL 300s）→ 404
    │        存在   → 序列化写正缓存（失败仅记日志，不影响本次跳转）
    ├─ 4. 失效判断（对正缓存命中与回源结果统一生效）：非启用 或 已过期
    │        → 写负缓存 → 404
    ├─ 5. 访问埋点：写 su_visit_log（IP/User-Agent/Referer）+ su_link.visit_count 累加
    │        失败仅记日志，不影响跳转
    ▼
    6. 302 Location: targetUrl（UriComponentsBuilder 编码，构造非法 → 404）
```

关键设计：

- **正缓存（TTL 3600s）**：热点短链命中缓存即完成解析，跳转不依赖数据库；缓存对象为 JSON 序列化的 `CachedLink`（targetUrl/bizType/status/过期时间戳），`expireTime` 为空按近似永久处理
- **负缓存（TTL 300s，占位值 `N`）**：不存在/已停用/已过期的短码写入负缓存，防止恶意扫描与失效短码反复穿透回源；正负缓存共用同一 key，管理端写操作删除该 key 即一并清除，下一次跳转回源取最新状态
- **缓存损坏按未命中处理**：正缓存值反序列化失败不抛错，视同未命中走回源，跳转链路不因脏缓存中断
- **失效判断对缓存命中同样生效**：正缓存对象携带 status 与过期时间戳，TTL 内过期的短链不会多服务 1 小时；停用/改目标/删除的即时生效则依赖管理端写操作后的缓存清除
- **埋点与缓存写入均不阻塞跳转**：埋点失败、正缓存写入失败仅记日志，用户侧跳转不受影响

## 短码机制

- **字符集**：32 字符 `abcdefghijkmnpqrstuvwxyz23456789`，去除易混淆的 `o`/`l`/`0`/`1`，降低抄写、口播场景的误读率
- **随机短码**：`SecureRandom` 生成，起始长度默认 6（配置 `micro-shorturl.code-length`，范围 6~8）；同一长度下冲突重试 5 次（`RETRY_PER_LENGTH`），重试耗尽自动升位至 8 位，8 位仍冲突报错终止。6 位空间 32⁶ ≈ 10.7 亿、8 位 32⁸ ≈ 1.1 万亿，升位机制保证短码空间耗尽前不会无谓加长短链
- **自定义短码**：6~16 位（`MAX_CUSTOM_LENGTH = 16`），仅允许短码字符集内字符（统一小写），冲突直接报错、不自动重试——自定义短码是调用方显式指定的语义化标识，静默替换会违背其意图
- **大小写不敏感**：生成与查询统一转小写；`short_code` 列 collation 为 `utf8mb4_unicode_ci`，唯一索引与 SQL 查询天然不区分大小写，用户输入 `AB3K9X` 与 `ab3k9x` 等价
- **唯一索引兜底**：应用层重试/报错之外，`uk_short_code(short_code, deleted)` 是并发下唯一性的最终防线；并发落库冲突转为友好提示——自定义短码报"已存在"、随机短码提示重新提交，冲突时不清缓存

## 防重复复用

- 复用条件：同 `bizType + targetUrl` 已存在**启用且未过期**的短链时直接复用返回，不新建记录
- `bizType` 归一化：`null`/空白统一归一化为空串（空串即"无分类"），复用判定按 `biz_type` 精确等值，"未传分类"与"传空串"语义一致
- 复用收益：同一目标地址重复创建不产生冗余短链，统计口径收敛在同一条短链上
- 创建前目标地址按 `^https?://\S+$` 校验，仅允许 http/https 协议

## 有效期与过期处理

- `expireTime` 可选，缺省 `2099-12-31 23:59:59`（`MAX_EXPIRE_TIME`，近似永久）
- 过期为**惰性判断**：跳转时判定并写负缓存，无定时任务扫表，无"过期清理"的后台负担
- 停用/改目标/删除的即时生效不靠扫表，依赖管理端写操作后的缓存清除

## 404 单一文案与重定向语义

- **单一文案**：不存在、已停用、已过期、目标地址编码失败等所有失败路径统一返回 404 + 同一段 HTML："链接不存在或已失效"（`NOT_FOUND_HTML`，UTF-8、内联样式、无外部资源），不区分具体原因，防止通过响应差异枚举/探测短码
- **302 而非 301**：保证每次访问都到达服务端，访问统计不因浏览器/中间层缓存而丢失
- **Location 编码**：`UriComponentsBuilder.fromUriString(target).encode().build().toUri()`，非 ASCII 目标地址正确编码可跳转；构造抛 `IllegalArgumentException` 时按 404 处理

## 统计口径

| 指标 | 口径 | 说明 |
|------|------|------|
| PV | `su_visit_log` 明细行数（`COUNT(*)`） | 每次有效跳转同时写明细并累加 `su_link.visit_count`，列表累计 PV 与统计 PV 口径一致 |
| UV | `COUNT(DISTINCT ip)` | 同一 IP 多人访问计为 1，访客 IP 取自 `IpHelper` |

- 明细表冗余 `biz_type`（取自短链），支持按业务分类聚合 PV/UV；`user_agent`/`referer` 入库前截断至 512，与列宽一致
- 埋点失败仅记日志、不影响跳转，失败的那次访问不计入统计

## 数据模型

两张表：`su_link`（短链主表）与 `su_visit_log`（短链访问明细表），建表语句见 [功能集成](./integration)。

| 索引 | 表 | 设计动机 |
|------|------|----------|
| `uk_short_code(short_code, deleted)` | su_link | 短码全局唯一；`deleted` 参与唯一索引，逻辑删除后该短码不可被新短链占用（短码不回收复用），也是并发创建的最终防线 |
| `idx_biz_type(biz_type)` | su_link | 按业务分类过滤短链列表 |
| `idx_code_time(short_code, create_time)` | su_visit_log | 访问明细按「短码 + 访问时间范围」分页与聚合的高频查询路径 |
| `idx_biz_type(biz_type)` | su_visit_log | 按业务分类聚合 PV/UV |

其他要点：

- 访问时间复用公共字段 `create_time`，由数据库默认值 `CURRENT_TIMESTAMP` 填充（insert 排除时间字段），明细的时间统计/过滤依赖该默认值
- `target_url` varchar(2048)，容纳长 URL 与带参链接；`biz_type` `NOT NULL DEFAULT ''`，空串为无分类
- `su_visit_log` 随访问持续增长且无自动清理，量级大时需按 `create_time` 归档清理
