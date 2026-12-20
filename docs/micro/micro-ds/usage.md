# 功能使用

micro-ds 提供运行时动态数据源能力，底层基于 baomidou dynamic-datasource，不使用注解路由（无 `@DS` / `@DSTransactional`），数据源仅经编程式 `DsApi` 按编码动态指定。数据源无效（编码为空 / 不存在 / 已停用 / 建池失败）时一律抛异常，绝不回退主库。

- 编程式路由：注入 `DsApi`，`use(dsCode, action)` 在指定数据源上执行读写操作
- 懒建池：首次访问按编码自动建池（异步 + 限时等待），空闲超时自动回收
- 只读强制：`readonly=1` 的数据源拒绝写操作，SQL 不下发；MySQL 另有会话级只读兜底
- 跨线程传递：@Async / Boot task executor 任务内自动路由外层数据源，自建线程池用 `ContextSnapshot.wrap` 包装
- REST 维护接口：数据源信息维护、选项查询与测试连接（维护端）

## 依赖与前置条件

引入 `com.wkclz.microapp:micro-ds-client`（维护端引入 `micro-ds-manager`），主库建表 `ds_source` 并完成配置，接入步骤见[功能集成](./integration)。在任意 Spring 组件中注入 `DsApi`（`com.wkclz.micro.ds.client.api.DsApi`）：

```java
@Resource
private DsApi dsApi;
```

## 按编码路由（use）

`use` 是唯一路由入口，提供两个重载：

```java
// 有返回值：action 返回什么，use 返回什么
<T> T use(String dsCode, Supplier<T> action)

// 无返回值
void use(String dsCode, Runnable action)
```

### 读操作

```java
// 路由到 order_db（首次访问自动建池），返回查询结果
List<Order> orders = dsApi.use("order_db", () -> orderMapper.selectList(null));
```

### 写操作

```java
// order_db 须为读写数据源（readonly=0），否则被只读拦截器拒绝
dsApi.use("order_db", () -> orderMapper.insert(order));
```

### 执行语义

- `action` 在调用线程同步执行，异常记录后原样抛出
- 执行结束后自动弹出路由栈并释放池引用，无需手动清理
- 未包裹 `use` 的调用路由主库
- 编码为空抛 `ValidationException`（数据源编码不能为空）；活跃事务内切换数据源抛 `ValidationException`（事务内禁止切换数据源: a -> b）
- 编码不存在 / 已停用 / 已删除抛 `ValidationException`（数据源[x]不存在或已停用），不建池、不压栈；编码与主库路由 key（默认 `master`）相同同样拒绝
- 建池失败（网络不通 / 密码错误）异常透传，并进入失败冷却，冷却期内快速失败

## 嵌套 use

嵌套调用按后进先出（LIFO）弹栈：内层 `action` 在内层数据源上执行，内层结束后自动回到外层：

```java
// 外层 order_db，内层 report_db；内层结束后恢复 order_db
List<Order> orders = dsApi.use("order_db", () -> {
    List<Order> list = orderMapper.selectList(null);
    dsApi.use("report_db", () -> reportMapper.stat());
    return list;
});
```

内部主库访问（如按编码查询 `ds_source`）会自动挂起并按原顺序恢复路由栈，嵌套切换不会串库。

## 异步场景

- **@Async / Boot task executor**：任务提交时自动快照、执行前恢复、执行后清理，异步任务内直接执行 Mapper 即路由外层 `use` 的数据源，无需在任务内部重复 `use`
- **自建线程池**：任务用 `ContextSnapshot.wrap(runnable)` 包装后上下文正确传递
- **未开启 `use` 的线程**：快照为空，异步线程恢复后路由主库，不误路由

```java
dsApi.use("order_db", () -> {
    // @Async 方法内部直接执行 Mapper，自动路由 order_db
    exportService.asyncExport(orderMapper.selectList(null));
});
```

## 数据源信息变更后刷新（refresh）

```java
// 数据源信息变更后调用（如自行改表）：标记活跃池失效，引用归零即销毁，下次使用按最新信息重建
dsApi.refresh("order_db");
```

- 经 sh-mdm-ui 管理页维护时无需手动调用，保存 / 删除成功后 client 自动刷新本实例活跃池
- `refresh` 为进程内调用：多实例部署下其他实例依赖空闲回收兜底

## 数据源选项与建池状态（options / pooled）

```java
// 启用中的数据源选项（dsCode/dsName/readonly），按 sort 排序，供业务侧选择数据源
List<DsOptionDto> options = dsApi.options();

// 当前实例是否已建池
boolean pooled = dsApi.pooled("order_db");
```

## REST 接口（维护端）

前缀 `/micro-ds`，控制器 `DsSourceRest`，需鉴权：

| # | 方法 | 路径 | 请求 | 响应 | 说明 |
|---|------|------|------|------|------|
| 1 | GET | `/micro-ds/source/page` | `DsSourcePageReq`（current/size + keyword/status/readonly） | `R<PageData<DsSourcePageResp>>` | keyword 模糊匹配编码/名称，status/readonly 精确；记录附带 jdbcUrl 与 pooled |
| 2 | GET | `/micro-ds/source/info` | `DsSourceInfoReq(id)` | `R<DsSourceResp>` | 详情，含 connectParams / jdbcUrl / hasPassword；不存在抛异常 |
| 3 | GET | `/micro-ds/source/options` | — | `R<List<DsSourceOptionResp>>` | 启用中的数据源选项（dsCode/dsName/readonly），委托 `DsApi.options()` |
| 4 | POST | `/micro-ds/source/create` | `DsSourceCreateReq`（dsCode 可空 / dsName / dbType / host / port / databaseName / username / password / connectParams / readonly / status / sort / remark） | `R<DsSourceCreateResp(id, dsCode)>` | 编码留空自动生成；密码必填、加密落库；不建池、不刷新 |
| 5 | POST | `/micro-ds/source/update` | `DsSourceUpdateReq`（id+version + 同 create 但无 dsCode） | `R<Void>` | 编码不可修改，密码留空保持原值；成功后刷新活跃池 |
| 6 | POST | `/micro-ds/source/remove` | `DsSourceRemoveReq(id/ids)` | `R<Integer>` | 逻辑删除行数；删除后逐个刷新活跃池 |
| 7 | POST | `/micro-ds/source/test` | `DsSourceTestReq`（id 可选 + 表单字段） | `R<DsSourceTestResp(success, message, costMs)>` | 仅传 id 时取已存密码；临时连接测试，不进池注册表 |

> 所有 Resp 均不回传 password；分页 / 详情回填的 `pooled` 来源于本实例池注册表，仅反映当前实例。

## 注意事项

1. **多实例 refresh 为进程内调用**：仅刷新当前实例的活跃池，多实例部署下其他实例依赖空闲回收兜底；变更广播（Redis Pub/Sub）为二期候选
2. **只读拦截异常包装**：经 Mapper 调用时只读异常被 MyBatis 包装为 `MyBatisSystemException → PersistenceException → ValidationException`，sh-web `ErrorHandler` 按原因链还原提示
3. **编码与主库路由 key 相同**（默认 `master`）直接拒绝，避免覆盖主库池
4. **嵌套与异步**：嵌套 `use` 后进先出；action 在调用线程同步执行；自建线程池需用 `ContextSnapshot.wrap` 包装任务；未包裹 `use` 的调用路由主库
5. **建池超时不取消**：`micro-ds.create-wait-timeout` 超时仅当前请求快速失败，建池任务继续执行，最终失败进入冷却、成功则后续访问直接复用
6. **冷却只覆盖建池失败**：`micro-ds.failure-cooldown-seconds` 仅对建池阶段失败生效；编码不存在 / 停用等校验失败不冷却，新建编码可立即使用
7. **pooled 仅反映当前实例**：分页 / 详情回填的 `pooled` 来源于本实例池注册表
8. **密码密文 `ENC(...)` 格式**：AES-GCM 加密，`micro-ds.aes-key` 作口令；未配置密钥时明文原样处理；已配置密钥时历史明文同样原样返回
9. **数据源统一经 `DsApi` 路由**：不直接操作 `DynamicDataSourceContextHolder`，绕过 `DsApi` 直接 `push` 未建池的 key 在 strict 模式下抛异常
