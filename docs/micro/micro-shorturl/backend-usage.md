# micro-shorturl 后端使用文档

Micro-Shorturl 是短网址微服务模块，提供短链生成、公开跳转与 PV/UV 访问统计。后端接入只需三步：引入依赖、执行建表 SQL、注入 `ShortUrlApi` 调用 `create`；管理端维护与统计查询通过 `/micro-shorturl` 前缀的 REST 接口提供，公开跳转走免鉴权的 `GET /d/{shortCode}`。

## 1. 编程式 API（ShortUrlApi）

### 1.1 注入

`ShortUrlApi` 位于 `com.wkclz.micro.shorturl.api`，在任意 Spring 组件中注入即可：

```java
@Service
public class MarketingService {

    @Autowired
    private ShortUrlApi shortUrlApi;

}
```

### 1.2 create 调用示例

```java
// 最简调用：仅目标地址，有效期默认 2099-12-31 23:59:59（近似永久）
ShortUrlCreateReq req = new ShortUrlCreateReq();
req.setTargetUrl("https://example.com/activity/2026/landing?page=1");
ShortUrlCreateResp resp = shortUrlApi.create(req);
// resp.getShortUrl()   完整短链（如 https://s.example.com/d/ab3k9x）
// resp.getShortCode()  短码
// resp.getExpireTime() 过期时间
```

```java
// 完整参数示例：业务分类（仅统计维度）、过期时间与自定义短码均可选
ShortUrlCreateReq req = new ShortUrlCreateReq();
req.setTargetUrl("https://example.com/activity/2026/landing?page=1");
req.setBizType("marketing");
req.setExpireTime(LocalDateTime.of(2027, 12, 31, 23, 59, 59));
req.setCustomCode("spring2027");
ShortUrlCreateResp resp = shortUrlApi.create(req);
```

### 1.3 请求参数（ShortUrlCreateReq）

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `targetUrl` | String | 是 | 目标地址，格式校验 `^https?://\S+$`（仅允许 http/https），为空或非法抛出校验异常 |
| `bizType` | String | 否 | 业务分类（自由字符串，仅统计维度），空白归一化为空串（空串为无分类） |
| `expireTime` | LocalDateTime | 否 | 过期时间，缺省 `2099-12-31 23:59:59`（近似永久） |
| `customCode` | String | 否 | 自定义短码，6~16 位，仅限短码字符集（小写字母与数字，不含 `0`/`1`/`o`/`l`），冲突直接报错 |

### 1.4 返回字段（ShortUrlCreateResp）

| 字段 | 类型 | 说明 |
|------|------|------|
| `shortUrl` | String | 完整短链地址（短链域名回退顺序：配置 `micro-shorturl.domain` > 请求 Host > 相对路径 `/d/{code}`） |
| `shortCode` | String | 短码 |
| `expireTime` | LocalDateTime | 过期时间 |

## 2. 创建语义说明

- **同目标复用**：同 `bizType + targetUrl` 存在启用且未过期的短链时直接复用返回，不新建记录；`bizType` 归一化为空串（空串为无分类），复用判定按 `biz_type` 精确等值
- **自定义短码冲突**：6~16 位，冲突直接报错（"自定义短码已存在"），不自动重试、不升位
- **随机短码冲突升位**：起始长度默认 6（配置 `micro-shorturl.code-length` 可调 6~8），同一长度冲突重试 5 次后自动升位至 8 位，8 位仍冲突报错（"短码生成冲突次数过多，请稍后重试"）
- **唯一索引冲突兜底**：并发落库触发 `uk_short_code` 唯一索引冲突时转为友好提示——自定义短码报"已存在"、随机短码提示重新提交，冲突时不清缓存
- **创建成功清缓存**：短链成功落库后删除对应短码缓存（正负缓存共用同一 key，删除即一并清除）
- **短码不回收**：删除为逻辑删除，`uk_short_code(short_code, deleted)` 保证已删短码不会被新短链占用

## 3. 管理端 REST API

所有接口前缀 `/micro-shorturl`，需鉴权。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/micro-shorturl/link/page` | 短链分页（短码精确/关键字模糊/业务分类/状态/过期过滤），记录附带完整短链地址 |
| GET | `/micro-shorturl/link/info` | 短链详情（附带完整短链地址） |
| POST | `/micro-shorturl/link/update` | 修改目标地址与备注（id+version 乐观锁），成功后清缓存 |
| POST | `/micro-shorturl/link/status` | 启用/停用切换，成功后清缓存 |
| POST | `/micro-shorturl/link/remove` | 逻辑删除（id 或 ids），删除后逐个清缓存 |

响应体中的 `SuLinkResp`（分页/详情/修改/启停均返回）继承 `EntityResp`（含 `id` 等公共字段），业务字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `shortCode` | String | 短码 |
| `targetUrl` | String | 目标地址 |
| `bizType` | String | 业务分类 |
| `expireTime` | LocalDateTime | 过期时间 |
| `status` | Integer | 状态 1-启用 0-停用 |
| `visitCount` | Long | 累计访问次数（PV） |
| `customFlag` | Integer | 是否自定义短码 1-是 0-否 |
| `shortUrl` | String | 完整短链地址 |

### 3.1 分页查询（GET /micro-shorturl/link/page）

Query 参数（`SuLinkPageReq`，继承 `PageReq`）：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `current` | Long | 否 | 页码 |
| `size` | Long | 否 | 每页大小 |
| `shortCode` | String | 否 | 短码【精确查询】 |
| `keyword` | String | 否 | 关键字【短码/目标地址模糊查询】 |
| `bizType` | String | 否 | 业务分类【精确查询】 |
| `status` | Integer | 否 | 状态 1-启用 0-停用 |
| `expired` | Boolean | 否 | 是否已过期 |

响应 `R<PageData<SuLinkResp>>`。

### 3.2 详情（GET /micro-shorturl/link/info）

Query 参数：`id`（主键 ID，必填）。id 不存在返回 `R.error("id is error")`。

响应 `R<SuLinkResp>`，字段见上表。

### 3.3 修改目标地址（POST /micro-shorturl/link/update）

Body 参数（`SuLinkUpdateReq`，继承 `UpdateReq`，JSON）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | Long | 是 | 主键 ID |
| `version` | Integer | 是 | 数据版本（乐观锁），不一致报"数据不存在或已不是最新的！" |
| `targetUrl` | String | 是 | 新目标地址（`^https?://\S+$` 校验） |
| `remark` | String | 否 | 备注 |

成功后清除对应短码缓存；响应 `R<SuLinkResp>`。

### 3.4 启用/停用（POST /micro-shorturl/link/status）

Body 参数（`SuLinkStatusReq`，JSON）：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | Long | 是 | 主键 ID |
| `status` | Integer | 是 | 1-启用 0-停用，非法值报"非法的状态值" |

成功后清除对应短码缓存；响应 `R<SuLinkResp>`。

### 3.5 删除（POST /micro-shorturl/link/remove）

Body 参数（框架 `RemoveReq`，JSON）：`id` 或 `ids` 填写其中一个，均空报"id 或 ids 必须填写其中一个"。

逻辑删除，删除后逐个清除对应短码缓存；响应 `R<Integer>`（删除记录数）。

## 4. 统计 API

### 4.1 PV/UV 汇总（GET /micro-shorturl/stat/summary）

Query 参数（`SuStatSummaryReq`）：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `groupBy` | String | 是 | 聚合维度：`code`-按短码聚合，`bizType`-按业务分类聚合；缺省或非法值报"groupBy 仅支持 code 或 bizType" |
| `shortCode` | String | 否 | 短码【精确查询】 |
| `bizType` | String | 否 | 业务分类【精确查询】 |
| `timeFrom` | LocalDateTime | 否 | 访问时间从（yyyy-MM-dd HH:mm:ss） |
| `timeTo` | LocalDateTime | 否 | 访问时间到（yyyy-MM-dd HH:mm:ss） |

响应 `R<List<SuStatSummaryResp>>`，列表项字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `shortCode` | String | 短码（groupBy=code 时返回） |
| `bizType` | String | 业务分类（groupBy=bizType 时返回） |
| `pv` | Long | 访问次数（PV） |
| `uv` | Long | 独立访客数（UV） |

统计口径：PV = 明细行数（`COUNT(*)`）；UV = `COUNT(DISTINCT ip)`，同一 IP 多人访问计为 1。

### 4.2 访问明细分页（GET /micro-shorturl/stat/page）

Query 参数（`SuVisitLogPageReq`，继承 `PageReq`）：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `current` | Long | 否 | 页码 |
| `size` | Long | 否 | 每页大小 |
| `shortCode` | String | 否 | 短码【精确查询】 |
| `bizType` | String | 否 | 业务分类【精确查询】 |
| `timeFrom` | LocalDateTime | 否 | 访问时间从（yyyy-MM-dd HH:mm:ss） |
| `timeTo` | LocalDateTime | 否 | 访问时间到（yyyy-MM-dd HH:mm:ss） |

响应 `R<PageData<SuVisitLogPageResp>>`，列表项业务字段：`shortCode` / `bizType` / `ip` / `userAgent` / `referer`。

## 5. 公开跳转（GET /d/{shortCode}）

免鉴权：路由不挂模块前缀，宿主应用 iam-session `whiteList` 需放行 `/d/**`；短码大小写不敏感（统一小写解析）。

| 场景 | 行为 |
|------|------|
| 命中（启用且未过期） | `302` 重定向，`Location` 为编码后的目标地址；同时写入访问明细并累加 `visit_count` |
| 格式非法 / 未命中 / 不存在 / 已过期 / 已停用 / 目标地址编码失败 | `404`，返回单一文案 HTML"链接不存在或已失效"，不区分具体原因（防枚举猜测） |

验证示例：

```bash
# 302 重定向（观察 Location 响应头）
curl -i "http://localhost:8080/d/ab3k9x"

# 404 单一文案
curl -i "http://localhost:8080/d/notexist"
```
