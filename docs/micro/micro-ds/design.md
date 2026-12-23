# 设计思路

micro-ds 的核心设计是「注解路由全关、编程式 API 唯一入口、strict 强制路由、无效数据源一律抛异常」。数据源信息由维护端（micro-ds-manager）落库到主库 `ds_source` 表，使用端（micro-ds-client）按编码懒建池并纳入池注册表管理，业务代码通过 `DsApi.use(dsCode, action)` 在调用时动态指定数据源。整条链路上任何无效数据源（编码为空、不存在、停用、建池失败）都抛出异常，绝不回退主库。

## 设计要点

### 整体架构

```
sh-mdm-ui 管理页（数据源管理）
    ↓ REST /micro-ds/source/*
micro-ds-manager（维护端）
    DsSourceRest → DsSourceService / DsConnectionService / DsCodeHelper
    （CRUD · 编码生成 · 密码加密 · 测试连接）
    │ 变更后调用 client.refresh(dsCode)
    ↓ 依赖
micro-ds-client（使用方唯一依赖）
    业务代码：dsApi.use("order_db", () -> mapper.xxx())
        ↓
    DsApi（校验编码 → 事务检查 → acquire → push/poll → release）
        ├─ DsPoolManager（池注册表：懒建池 / 引用计数 / 失效 / 失败冷却 / 容量上限 LRU / 空闲回收 / refresh）
        │     └─ DsSourceLoader（编码 → 主库 ds_source 只读查询 → 解密 → URL 组装 → DataSourceProperty）
        │           └─ DefaultDataSourceCreator（Druid 建池）
        └─ DynamicRoutingDataSource（@Primary，strict=true，主库为 primary）
              ▲ DsReadOnlyInterceptor（只读数据源写操作 → 异常）
```

两个二级模块的分工（依赖方向 manager → client，client 不依赖 manager）：

| 模块 | 包 | 职责 |
|------|-----|------|
| micro-ds-client | `com.wkclz.micro.ds.client` | 运行时多数据源能力：路由入口、池注册表、数据源加载、只读强制、上下文传递；对数据库仅具备读取 `ds_source` 的功能 |
| micro-ds-manager | `com.wkclz.micro.ds.manager` | 数据源信息维护：REST 接口（前缀 `/micro-ds`）、编码生成、密码加密、测试连接；变更后调用 client 刷新活跃池 |

### 内核装配要点

client 内核由 `DsRoutingConfig` 装配以下 Bean：

| Bean | 说明 |
|------|------|
| `dataSource` | 主库 Druid 池，按 `spring.datasource.*` 建池并绑定 `spring.datasource.druid.*`，宿主已定义同名 bean 时不创建 |
| `dsPrimaryDataSourceProvider` | 将主库 bean 注册为路由的 primary（key 取 `spring.datasource.dynamic.primary`，默认 `master`） |
| `dynamicRoutingDataSource` | `@Primary` 路由数据源，启动仅注册主库；`strict=true`，key 未命中抛 `CannotFindDataSourceException`，不回退主库 |
| `dsPropertiesCustomizer` | 强制 `strict=true`、`aop.enabled=false`（`LOWEST_PRECEDENCE`，晚于宿主 customizer） |

装配上的三个关键决策：

1. **装配顺序**：`DsClientAutoConfig` 以 `@AutoConfigureBefore(DynamicDataSourceAutoConfiguration)` + `@Import(DsRoutingConfig)` 装配。Spring Framework 7 会将扫描出的配置类 @Bean 定义推迟到全部自动配置之后，仅靠包扫描会使 baomidou 的同名 routing 数据源抢先注册为主库 bean。
2. **强制关闭注解 AOP**：由 `DsEnvironmentPostProcessor`（`META-INF/spring.factories` 注册）以最高优先级属性强制 `spring.datasource.dynamic.aop.enabled=false`。原因：baomidou advisor 的开关条件 `@ConditionalOnProperty` 直接读取 Environment（`matchIfMissing=true`），普通配置属性 Bean 上的 `aop.enabled` 不参与判定，必须用属性源覆盖，宿主无法开启。全链路无注解路由，路由仅经 `DsApi`。
3. **strict 强制开启**：由 `dsPropertiesCustomizer` 强制 `strict=true`，路由 key 未命中直接抛异常，配合「无效数据源一律抛异常」的设计原则，杜绝静默回退主库。

连接池参数约定：动态数据源连接池参数取 `spring.datasource.dynamic.druid.*`（baomidou 全局配置），主库参数取 `spring.datasource.druid.*`；baomidou `DruidConfig` 默认不设置 `testWhileIdle` / `validationQuery`，Druid 对 MySQL 驱动自动安装 `MySqlValidConnectionChecker`（ping 校验），未设置 `validationQuery` 不会报错，故 client 不补默认值。

### 路由入口与池生命周期

`DsApi` 是对外唯一路由入口，四个方法：

| 方法 | 语义 |
|------|------|
| `<T> T use(String dsCode, Supplier<T> action)` / `void use(String dsCode, Runnable action)` | 唯一路由入口：编码为空抛 `ValidationException`；线程存在活跃事务且当前路由 key 与目标不同抛 `ValidationException("事务内禁止切换数据源: a -> b")`；取池引用 → `push(dsCode)` → 同步执行 action → `finally` 中 `poll()` 并释放引用。action 异常 `log.error` 后原样抛出 |
| `void refresh(String dsCode)` | 数据源信息变更后调用：标记活跃池失效，引用归零即销毁，下次使用按最新信息重建（进程内调用） |
| `List<DsOptionDto> options()` | 启用中的数据源选项（dsCode/dsName/readonly），按 sort 排序 |
| `boolean pooled(String dsCode)` | 当前实例是否已建池 |

`use` 的执行链路：

```
dsApi.use("order_db", () -> mapper.xxx())
    │
    ▼
校验编码（为空抛 ValidationException，不触碰上下文）
    │
    ▼
事务检查（活跃事务内且路由 key 变化 → 抛 ValidationException）
    │
    ▼
DsPoolManager.acquire("order_db")     // 取池引用，不存在则建池
    │
    ▼
DynamicDataSourceContextHolder.push("order_db")
    │
    ▼
action.get()                          // 调用线程同步执行，异常 log.error 后原样抛出
    │
    ▼
finally: poll() + release(entry)      // 弹栈并释放引用
```

池注册表以 `DsPoolEntry{dsCode, dataSource, readonly, lastAccessTime, refCount, stale}` 为条目，所有条目操作在按编码的锁内执行（锁对象随销毁清理，进入后复核锁归属并重试，杜绝并发重复建池）。各操作语义：

| 操作 | 语义 |
|------|------|
| `acquire(code)` | 冷却检查 → 未失效条目引用 +1；已失效销毁旧池重建；不存在则容量检查（超限先 LRU 淘汰）→ 提交异步建池任务并限时等待。建池任务在专用 daemon 线程池（`ds-create-%d`，固定 4 线程）执行：查库 → 建池 → 注册条目（引用 0，等待方取得结果后计入引用）；等待超时抛异常但任务继续，完成后后续访问复用结果（同编码并发首访经 pendingCreates 共享同一次建池）；等待被中断恢复中断标记并抛异常，任务不取消 |
| `release(entry)` | 引用 -1；已失效且引用归零则销毁 |
| `refresh(code)` | 标记 stale，引用归零立即销毁；在途操作在旧池上正常完成 |
| 失败冷却 | 仅建池阶段（`createDataSource`）失败记录冷却起点（编码缺失等校验失败不冷却，避免新建编码立即使用被误伤）；冷却期内 acquire 快速抛异常（含剩余时长），不查库不建池；冷却结束恢复正常流程，建池成功即清除冷却记录 |
| 容量上限 LRU | 提交建池前检查：`pools + pendingCreates ≥ max-active-data-sources` 时在 refCount=0 条目中淘汰 lastAccessTime 最小者（受害条目锁内复核后销毁）；全部在途抛异常；被淘汰池再次 use 自动重建；主库不在注册表，天然豁免 |
| 空闲回收 | daemon 调度线程（`ds-evict`）按 `micro-ds.evict-interval-seconds` 扫描，销毁 refCount=0 且空闲超过 `micro-ds.idle-seconds` 的条目 |

各阈值均有开关语义：`failure-cooldown-seconds=0` 关闭冷却、`max-active-data-sources=0` 无上限、`idle-seconds=0` 不启动回收线程、`create-wait-timeout=0` 表示建池同步等待至完成。

### 无效数据源处理矩阵

所有无效场景均不路由默认数据源：

| 场景 | 行为 |
|------|------|
| 编码为空 / 与主库路由 key（默认 `master`）相同 | `ValidationException`，不触碰上下文 |
| 编码不存在 / 已停用 / 已删除 | `ValidationException("数据源[x]不存在或已停用")`，不建池、不压栈 |
| 建池失败（网络/密码错误） | 异常透传（日志含编码），不压栈，注册表无残留；进入失败冷却，冷却期内快速失败 |
| 池已回收（空闲超时） | 下次 `use` 自动重建 |
| 绕过 `DsApi` 直接 `push` 未建池的 key | strict 模式抛 `CannotFindDataSourceException` |

### 数据源信息加载与只读强制

数据源信息的加载链路：`DsSourceLoader` 经只读 Mapper 查主库 `ds_source`，转为建池属性后交给 `DefaultDataSourceCreator`（Druid）建池。

- **DsSourceLoader**：经只读 Mapper `DsSourceReadMapper`（不继承 BaseMapper，XML 字段依赖宿主全局驼峰转换映射）查主库。关键细节：**查询前暂存并清空路由栈、查询后按原顺序恢复**——数据源信息存于主库，若当前线程已路由到动态库，主库查询必须挂起路由，避免嵌套切换时串库。`toProperty` 转建池属性：poolName=编码、密码解密、URL 组装、驱动按数据库类型。
- **DsJdbcUrlHelper**：按 `{DsTypeEnum.urlPrefix}host:port/db?k=v` 组装 JDBC URL，参数按顺序追加且 key/value URL 编码；只读 MySQL 数据源追加 `sessionVariables=transaction_read_only=1`（已有 sessionVariables 时用户值在前逗号合并）；参数名重复/为空、JSON 非法、数据库类型不在 `DsTypeEnum` 内抛 `ValidationException`。
- **DsPasswordHelper**：使用 sh-spring `ConfigCryptoHelper`（AES-GCM，密文 `ENC(...)` 格式，`micro-ds.aes-key` 作口令）。未配置密钥时原样返回并 `log.warn` 一次；已配置密钥时，非 `ENC(...)` 的历史明文同样原样返回。
- **DsReadOnlyInterceptor**：`@Intercepts` MyBatis `Executor.update`，当前路由 key 对应池只读 → `ValidationException("数据源[x]为只读，禁止写操作")`，SQL 不下发；主库与未建池 key 放行。对池注册表使用 `ObjectProvider` 延迟获取，避免 SqlSessionFactory 装配期循环依赖。

只读数据源因此形成**双重只读保障**：MyBatis 拦截器拦截常规写操作（SQL 不下发），JDBC 会话级只读（连接建立即 `transaction_read_only=1`）兜底拦截绕过 MyBatis 的写法。

### 跨线程上下文传递

路由栈的跨线程传递由 `DsContextAccessor` 实现：以 Micrometer `ThreadLocalAccessor` 注册（key `sh.datasource`，常量归集 `DsConstants`），value 为整栈快照（栈顶在前 List）：

| 方法 | 语义 |
|------|------|
| `getValue` | 取出整栈供快照（空栈返回 null，快照不含该 key） |
| `setValue` | 清空后按原顺序压入，恢复后进先出语义 |
| `reset` | 清空当前栈（异步任务结束后由 Scope 关闭回调触发） |

随 client 自动装配注册（同 key 重复注册由 ContextRegistry 替换防重），`@PreDestroy` 注销（同 key 已被顶替时跳过，不误删他人注册）。

与 sh-core `IdentityContext`（key `sh.identity`）同机制：sh-web `ContextPropagationConfig` 已为 Boot task executor（线程池/虚拟线程）注册 `ContextPropagatingTaskDecorator`，`@Async` / executor 任务提交时自动快照、执行前恢复、执行后清理——**异步任务内直接执行 Mapper 即路由外层数据源**，无需在任务内部重复 `use`。

补充约定：

- 未开启 `use` 的线程快照为空，异步线程恢复后路由主库，不误路由
- 自建线程池沿用框架既有约定：任务用 `ContextSnapshot.wrap(runnable)` 包装后上下文正确传递，client 不额外封装
- baomidou 4.6.0 的 `DynamicDataSourceContextHolder` 仅公开 `peek/push/poll/clear`，整栈快照经「peek+poll 取出 → 逆序 push 恢复」实现；`DsSourceLoader` 主库查询挂起路由共用同一实现（`captureStack` / `restoreStack`）

### 维护端编码规则

数据源编码是路由的唯一凭据，维护端对编码实施全链路约束（`DsSourceService.resolveCode` + `DsCodeHelper`）：

| 约束 | 规则 |
|------|------|
| 格式校验 | `^[A-Za-z][A-Za-z0-9_-]{1,63}$`（字母开头，仅字母/数字/下划线/中划线，长度 2~64），trim 后校验，大小写敏感 |
| 自动生成 | 留空时生成：`micro-ds.code-prefix`（默认 `ds_`）+ 6 位随机码（小写字母数字，去除易混淆字符 o/l/0/1）；唯一性冲突重试最多 5 次后报错 |
| 唯一性约束 | 唯一性检查含已逻辑删除记录（冲突报"编码已存在"）；与路由数据源已注册 key（含主库 `master`）冲突直接拒绝；落库唯一索引冲突（并发）转 `ValidationException` |
| 不可修改 | 编码创建后不可修改 |

其他维护约束：写操作（create/update/remove）`@Transactional(rollbackFor = Exception.class)`；update/remove 依赖 id/version 乐观锁；remove 依赖 `@AtLeastOneNotNull(id, ids)`；端口 1~65535；连接参数经 `DsJdbcUrlHelper.buildUrl` 校验后以 JSON 落库（不落 jdbcUrl）；所有 Resp 不回传 password。

## 核心组件速查

| 组件 | 模块 | 说明 |
|------|------|------|
| DsApi | client | 唯一路由入口（@Component）：use（校验 → 事务检查 → acquire → push/poll → release）、refresh、options、pooled；无效数据源一律抛异常 |
| DsPoolManager | client | 池注册表（内存表）：按编码懒建池、引用计数、失效重建、失败冷却、容量上限 LRU、空闲回收；所有条目操作在按编码的锁内执行 |
| DsPoolEntry | client | 池条目：dsCode、dataSource、readonly、lastAccessTime、refCount、stale |
| DsSourceLoader | client | 数据源信息加载：只读 Mapper 查主库 ds_source（查询前挂起路由栈、查询后恢复）、密码解密、URL 组装、转建池属性 |
| DsJdbcUrlHelper | client | JDBC URL 组装：按数据库类型 urlPrefix + host:port/db + 连接参数（URL 编码）；只读 MySQL 追加会话级只读参数 |
| DsPasswordHelper | client | 密码解密：sh-spring ConfigCryptoHelper（AES-GCM，ENC(...) 密文，micro-ds.aes-key 作口令） |
| DsReadOnlyInterceptor | client | 只读强制（MyBatis 级）：拦截 Executor.update，只读池写操作抛异常、SQL 不下发；ObjectProvider 延迟获取池注册表避免循环依赖 |
| DsContextAccessor | client | 路由栈跨线程传递：Micrometer ThreadLocalAccessor（key sh.datasource），整栈快照、@Async 自动传递；captureStack/restoreStack 供主库查询挂起路由复用 |
| DsClientAutoConfig / DsRoutingConfig | client | 内核装配：@AutoConfigureBefore baomidou 自动配置，装配主库池、primary 注册、@Primary 路由数据源、strict 强制 |
| DsEnvironmentPostProcessor | client | 强制关闭 baomidou 注解 AOP：spring.factories 注册，以最高优先级属性源覆盖 aop.enabled=false |
| DsSourceRest / DsSourceService | manager | 维护端 REST（前缀 /micro-ds，7 端点）与 CRUD：编码生成、乐观锁更新、逻辑删除、变更后调用 client.refresh |
| DsConnectionService | manager | 测试连接：临时 Druid 池 finally 关闭，不注册路由、不进池注册表 |
| DsCodeHelper | manager | 编码工具：格式校验（^[A-Za-z][A-Za-z0-9_-]{1,63}$）、6 位随机码生成（去除易混淆字符） |
