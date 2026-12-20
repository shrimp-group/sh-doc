# 动态数据源服务

Micro-Ds 是动态数据源微服务模块，底层基于 baomidou dynamic-datasource starter 实现，为业务提供运行时按编码动态路由多数据源的能力。模块**不使用注解路由**（无 `@DS` / `@DSTransactional`），数据源仅通过编程式 `DsApi` 按编码在调用时动态指定；数据源编码为空、不存在、停用或建池失败时一律抛出异常，**绝不路由默认数据源**。内置连接池全生命周期管理（懒建池、引用计数、失败冷却、容量上限 LRU 淘汰、空闲回收）与只读数据源强制。Maven 坐标为 `com.wkclz.microapp:micro-ds`，包含两个二级模块：

- **micro-ds-client**：使用方唯一依赖，提供运行时多数据源能力；对数据库仅具备读取 `ds_source` 的功能
- **micro-ds-manager**：数据源信息维护端，API 前缀 `/micro-ds`，变更后调用 client 刷新本实例活跃池

## 功能特性

- **编程式 DsApi 接入**：提供 `use` / `refresh` / `options` / `pooled` 四个编程式 API，无需任何注解；`use` 为唯一路由入口（编码校验 → 事务检查 → 取池引用 → 压栈执行 → 弹栈释放），action 在调用线程同步执行
- **懒建池与池生命周期管理**：首次访问自动建池（专用线程池异步建池 + 限时等待，同编码并发首访共享同一次建池）；引用计数保护在途操作；数据源信息变更后 `refresh` 标记失效、引用归零即销毁重建；建池失败进入冷却期快速失败；容量达上限按 LRU 淘汰无引用且最久未访问的池；空闲池按周期自动回收
- **strict 强制路由**：路由数据源 `strict=true` 强制开启，key 未命中抛 `CannotFindDataSourceException`，绝不回退主库
- **只读数据源强制**：MyBatis 拦截器拦截 `Executor.update`（写操作 SQL 不下发）+ JDBC 会话级只读（连接建立即 `transaction_read_only=1`），绕过 MyBatis 的写法同样被数据库拒绝
- **跨线程上下文传递**：路由栈以 Micrometer `ThreadLocalAccessor` 注册（key `sh.datasource`），`@Async` / Boot task executor 任务自动快照传递，异步任务内直接执行 Mapper 即路由外层数据源；自建线程池用 `ContextSnapshot.wrap` 包装任务即可
- **数据源信息维护**：REST 接口（前缀 `/micro-ds`）支持分页查询、详情、创建、更新、删除、测试连接；编码支持自动生成，密码以 `ENC(...)` 密文（AES-GCM）落库，所有响应不回传密码

## 适用场景

- 单应用访问多个业务库：订单库、报表库、第三方库等按编码切换访问
- 对接只读数据源：只读副本、报表库、外部只读库，写操作被双重拦截
- 数据源运行时增减：通过维护端录入数据源信息，变更后无需重启即可生效

## 技术栈

- Java 25
- Spring Boot
- MyBatis
- baomidou dynamic-datasource
- Druid
- Micrometer Context Propagation

## 快速导航

- [功能集成](./integration) - 了解如何集成到项目中
- [设计思路](./design) - 了解架构设计和核心原理
- [功能使用](./usage) - 详细的功能使用示例
