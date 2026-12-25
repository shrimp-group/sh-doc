# micro-shorturl 功能集成文档

## 1. Maven 依赖引入

在主应用的 `pom.xml` 中添加以下依赖：

```xml
<dependency>
    <groupId>com.wkclz.microapp</groupId>
    <artifactId>micro-shorturl</artifactId>
</dependency>
```

`micro-shorturl` 由父工程 `com.wkclz.microapp:sh-microapp` 统一管理版本（`${revision}`），因此引入时无需（也不应）显式声明 `<version>`。

---

## 2. 自动配置

模块引入后，`ShorturlAutoConfig` 通过 Spring Boot 自动配置机制自动生效，无需手动配置：

- `resources/META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports` 中注册了 `com.wkclz.micro.shorturl.ShorturlAutoConfig`
- `ShorturlAutoConfig`（`com.wkclz.micro.shorturl.ShorturlAutoConfig`）声明为 `@Configuration`：
  - 通过 `@MapperScan({"com.wkclz.micro.shorturl.mapper"})` 自动扫描 Mapper（`SuLinkMapper` / `SuVisitLogMapper`）
  - 通过 `@ComponentScan(basePackages = {"com.wkclz.micro.shorturl"})` 自动扫描组件（Rest / Service / Api 等）

启动后即可注入 `com.wkclz.micro.shorturl.api.ShortUrlApi` 进行编程式短链生成：

```java
@Autowired
private ShortUrlApi shortUrlApi;

// 最简调用：仅目标地址，有效期默认 2099-12-31 23:59:59（近似永久）
ShortUrlCreateReq req = new ShortUrlCreateReq();
req.setTargetUrl("https://example.com/activity/2026/landing?page=1");
ShortUrlCreateResp resp = shortUrlApi.create(req);
// resp.getShortUrl()   完整短链（如 https://s.example.com/d/ab3k9x）
```

---

## 3. 数据库表结构

模块依赖两张表：`su_link`（短链主表）与 `su_visit_log`（短链访问明细表），完整建表语句如下（公共字段已按项目公共字段规范统一）：

```sql
-- micro-shorturl 短网址模块建表语句
-- 短链主表
CREATE TABLE su_link (
    id          bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    short_code  varchar(16)     NOT NULL                                                       COMMENT '短码',
    target_url  varchar(2048)   NOT NULL                                                       COMMENT '目标地址',
    biz_type    varchar(64)     NOT NULL DEFAULT ''                                            COMMENT '业务分类(仅统计维度,空串为无分类)',
    expire_time datetime        NOT NULL DEFAULT '2099-12-31 23:59:59'                         COMMENT '过期时间',
    status      tinyint         NOT NULL DEFAULT 1                                             COMMENT '状态 1-启用 0-停用',
    visit_count bigint          NOT NULL DEFAULT 0                                             COMMENT '累计访问次数(PV)',
    custom_flag tinyint         NOT NULL DEFAULT 0                                             COMMENT '是否自定义短码 1-是 0-否',
    -- 以上是业务字段

    sort        int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark      varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version     int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted     bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id) USING BTREE,
    UNIQUE KEY uq_short_code_deleted (short_code, deleted) USING BTREE,
    KEY idx_biz_type (biz_type) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci COMMENT = '短链表';

-- 短链访问明细表
CREATE TABLE su_visit_log (
    id          bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    short_code  varchar(16)     NOT NULL                                                       COMMENT '短码',
    biz_type    varchar(64)     NOT NULL DEFAULT ''                                            COMMENT '业务分类(冗余,便于聚合)',
    ip          varchar(64)              DEFAULT NULL                                          COMMENT '访客IP',
    user_agent  varchar(512)             DEFAULT NULL                                          COMMENT 'User-Agent',
    referer     varchar(512)             DEFAULT NULL                                          COMMENT '来源页',
    -- 以上是业务字段

    sort        int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark      varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version     int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted     bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id) USING BTREE,
    KEY idx_short_code_create_time (short_code, create_time) USING BTREE,
    KEY idx_biz_type (biz_type) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci COMMENT = '短链访问明细表';
```

### 3.1 su_link — 短链表字段说明

**业务字段**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `short_code` | varchar(16) | 短码，唯一索引 `uk_short_code(short_code, deleted)` |
| `target_url` | varchar(2048) | 目标地址 |
| `biz_type` | varchar(64) | 业务分类，`NOT NULL DEFAULT ''`，空串为无分类，仅统计维度；索引 `idx_biz_type` |
| `expire_time` | datetime | 过期时间，默认 `2099-12-31 23:59:59` |
| `status` | tinyint | 状态 1-启用 0-停用 |
| `visit_count` | bigint | 累计访问次数（PV） |
| `custom_flag` | tinyint | 是否自定义短码 1-是 0-否 |

**通用审计字段**（项目公共字段规范）：`id` / `sort` / `create_time` / `create_by` / `update_time` / `update_by` / `remark` / `version` / `deleted`

- `version` 为版本号（乐观锁），修改目标地址等写操作需携带最新版本
- `deleted` 为软删除标记，参与唯一索引 `uk_short_code(short_code, deleted)`，已删短码不会被新短链占用
- `create_time` / `update_time` 由数据库默认值 `CURRENT_TIMESTAMP` 填充（insert 排除时间字段）

### 3.2 su_visit_log — 短链访问明细表字段说明

**业务字段**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `short_code` | varchar(16) | 短码（业务编码关联，不用 id） |
| `biz_type` | varchar(64) | 业务分类（冗余，取自短链，便于聚合） |
| `ip` | varchar(64) | 访客 IP（`IpHelper` 获取，UV 统计口径） |
| `user_agent` | varchar(512) | User-Agent（入库前截断至 512，与列宽一致） |
| `referer` | varchar(512) | 来源页（入库前截断至 512，与列宽一致） |

- 访问时间复用公共字段 `create_time`，由数据库默认值 `CURRENT_TIMESTAMP` 填充，时间统计/过滤依赖该默认值
- 索引 `idx_code_time(short_code, create_time)` 支撑按短码 + 时间范围的明细查询与 PV/UV 聚合，`idx_biz_type(biz_type)` 支撑按业务分类聚合

---

## 4. 配置项

| 配置 | 默认值 | 说明 |
|------|--------|------|
| `micro-shorturl.domain` | 无 | 短链域名，如 `https://s.example.com`；未配置时回退取请求 Host；均无则返回相对路径 `/d/{code}` |
| `micro-shorturl.code-length` | 6 | 随机短码起始长度，范围 6~8；同长度冲突自动升位至 8 |

配置示例：

```yaml
micro-shorturl:
  domain: https://s.example.com
  code-length: 6
```

---

## 5. 部署要求

1. **建表**：在目标库执行第 3 节建表 SQL
2. **免鉴权放行**：宿主应用 iam-session `whiteList` 放行 `/d/**`（公开跳转免鉴权）
3. **管理端配置**：管理端页面位于 sh-mdm-ui `src/views/micro/config/shorturl/`（短链管理 + 统计查看），菜单需在权限系统配置
