# micro-ds 功能集成文档

micro-ds（数据源管理）是动态数据源微模块，底层基于 baomidou dynamic-datasource starter，**不使用注解路由**（无 `@DS` / `@DSTransactional`），数据源仅在调用时按编码动态指定。数据源无效（编码为空 / 不存在 / 已停用 / 建池失败）时一律抛异常，绝不回退默认数据源。模块按角色拆分为两个 artifact：

- `micro-ds-client`：运行时多数据源能力，对数据库仅具备读取 `ds_source` 的功能，使用方唯一依赖
- `micro-ds-manager`：数据源信息维护（REST 前缀 `/micro-ds`），自动传递依赖 client

---

## 1. Maven 依赖引入

### 1.1 使用方（仅需多数据源能力）

在主应用的 `pom.xml` 中添加以下依赖：

```xml
<dependency>
    <groupId>com.wkclz.microapp</groupId>
    <artifactId>micro-ds-client</artifactId>
</dependency>
```

`micro-ds-client` 由父工程 `com.wkclz.microapp:sh-microapp` 统一管理版本（`${revision}`），引入时无需（也不应）显式声明 `<version>`。接入步骤：

1. 在主库建表 `ds_source`（表结构见下文「3. 建表说明」；数据源信息可由维护端录入，见 1.2）
2. 按需配置 `micro-ds.aes-key`（密码加解密口令，与维护端一致；**约定仅经环境变量注入**）与 `spring.datasource.dynamic.druid.*`（动态池全局参数）；主库连接配置 `spring.datasource.*` 不变
3. 业务代码经 `DsApi` 按编码路由：

```java
@Resource
private DsApi dsApi;

// 读：路由到 order_db（首次访问自动建池）
List<Order> orders = dsApi.use("order_db", () -> orderMapper.selectList(null));

// 写：数据源须为读写（readonly=0），否则被只读拦截器拒绝
dsApi.use("order_db", () -> orderMapper.insert(order));

// 数据源信息自行改表变更后，刷新本实例活跃池
dsApi.refresh("order_db");

// 未包裹 use 的调用仍走主库
```

### 1.2 维护端（需要数据源管理能力）

```xml
<dependency>
    <groupId>com.wkclz.microapp</groupId>
    <artifactId>micro-ds-manager</artifactId>
</dependency>
```

- `micro-ds-manager` 自动传递依赖 `micro-ds-client`，无需重复引入
- 权限系统配置菜单后，经 sh-mdm-ui「数据源管理」页维护数据源（前端页面 `src/views/micro/config/ds/`，API 封装 `src/api/micro/config/ds.js`）：录入编码 / 名称 / 数据库类型 / 主机 / 端口 / 数据库名 / 用户名 / 密码 / 连接参数，密码加密落库，支持连接测试
- 管理页保存 / 删除成功后，client 自动刷新本实例的活跃池，在途操作在旧池上正常完成

---

## 2. 自动装配要点

模块经 Spring Boot 自动配置机制生效（`META-INF/spring/…AutoConfiguration.imports`），无需手动配置：

- `DsClientAutoConfig` 以 `@AutoConfigureBefore(DynamicDataSourceAutoConfiguration)` 装配路由内核：主库 Druid 池按 `spring.datasource.*` 建池并绑定 `spring.datasource.druid.*`，注册为路由 primary（key 取 `spring.datasource.dynamic.primary`，默认 `master`）
- `dynamicRoutingDataSource` 为 `@Primary` 路由数据源，启动仅注册主库，动态池按编码懒创建
- `strict` 强制开启（编码未命中抛异常，不回退主库）、注解 AOP 强制关闭（全链路无注解路由，路由仅经 `DsApi`），均无需配置
- 数据源统一经 `DsApi` 路由，不直接操作 `DynamicDataSourceContextHolder`；跨数据源写操作不在同一事务内进行（事务内切换数据源直接抛异常）

---

## 3. 建表说明

在主库建表 `ds_source`。client 只读该表，manager 全权维护。DDL：

```sql
CREATE TABLE IF NOT EXISTS ds_source (
    id             bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    ds_code        varchar(64)     NOT NULL                                                       COMMENT '数据源编码，路由 key，创建后不可修改',
    ds_name        varchar(128)    NOT NULL                                                       COMMENT '数据源名称',
    db_type        varchar(32)              DEFAULT 'MYSQL'                                       COMMENT '数据库类型（一期仅 MYSQL）',
    host           varchar(255)    NOT NULL                                                       COMMENT '主机地址',
    port           int                      DEFAULT 3306                                          COMMENT '端口',
    database_name  varchar(128)    NOT NULL                                                       COMMENT '数据库名',
    username       varchar(128)    NOT NULL                                                       COMMENT '用户名',
    password       varchar(512)    NOT NULL                                                       COMMENT '密码，配置 micro-ds.aes-key 时为 ENC(...) 密文（AES-GCM），未配置则明文',
    connect_params varchar(2000)            DEFAULT '[]'                                          COMMENT '连接参数 JSON 数组 [{"key":"useSSL","value":"false"}]，JDBC URL 实时组装，不落 jdbcUrl',
    readonly       tinyint                  DEFAULT 1                                             COMMENT '只读标记 1-只读 0-读写',
    status         tinyint                  DEFAULT 1                                             COMMENT '状态 1-启用 0-停用',
    -- 以上是业务字段

    sort           int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time    datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by      varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time    datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by      varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark         varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version        int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted        bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    UNIQUE KEY uq_ds_code_deleted (ds_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '动态数据源';
```

要点：

- 唯一索引 `uk_ds_code(ds_code, deleted)`：编码唯一性含已逻辑删除记录，`deleted` 参与索引使逻辑删除行不阻碍新编码
- 密码以 `ENC(...)` 密文落库（AES-GCM，`micro-ds.aes-key` 作口令），所有 Resp 不回传密码
- `connect_params` 为 JSON 数组落库，JDBC URL 经 `DsJdbcUrlHelper.buildUrl` 按 host/port/database_name + 参数实时组装并校验

---

## 4. 配置项

| 配置 | 所属 | 默认值 | 说明 |
|------|------|--------|------|
| `micro-ds.aes-key` | client | 无 | 密码加解密口令（client 解密、manager 加密）；未配置则密码明文；**约定仅经环境变量注入**，装配时检测到其他来源输出 `log.warn`（不阻断） |
| `micro-ds.idle-seconds` | client | 600 | 动态池空闲回收阈值（秒），0 表示不回收（不启动回收线程） |
| `micro-ds.evict-interval-seconds` | client | 60 | 空闲回收扫描间隔（秒） |
| `micro-ds.create-wait-timeout` | client | 5 | 建池限时等待秒数，超时抛异常但建池任务继续；0 表示不限时（同步等待至完成） |
| `micro-ds.failure-cooldown-seconds` | client | 30 | 建池失败冷却秒数，冷却期内快速失败不查库不建池；0 表示关闭熔断 |
| `micro-ds.max-active-data-sources` | client | 64 | 动态池数量上限，达到上限先淘汰无引用且最久未访问的池；0 表示无上限 |
| `micro-ds.code-prefix` | manager | `ds_` | 自动生成编码的前缀 |
| `spring.datasource.dynamic.druid.*` | client | starter 默认 | 动态数据源连接池全局参数 |
| `spring.datasource.dynamic.grace-destroy` | client | false | 销毁池时是否等待活跃连接释放 |

主库连接配置 `spring.datasource.*` 不变；`strict` 强制开启、注解 AOP 强制关闭，均无需配置。

---

## 5. 互斥约束

- **宿主不得同时引入 micro-dbview**：两者均装配 `@Primary DynamicRoutingDataSource`，同时存在会冲突
