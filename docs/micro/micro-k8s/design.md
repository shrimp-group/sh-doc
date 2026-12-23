# 设计思路

micro-k8s 是 K8s 运维微服务模块，用于纳管多个 K8s 集群的 **配置管理、集群查询、通用资源（Kind）操作与 Pod 日志跟踪**，基于 io.kubernetes:client-java 封装，并配套 sh-k8s-ui 前端运维控制台。

核心设计理念：**统一 Kind 分发 + 数据库配置驱动**。25 种资源类型收敛为 list / yaml / create / update / delete 五个通用接口，按 `k8s{Kind}Impl` Bean 名约定路由到 K8sApi 实现；集群连接信息不落配置文件，全部存于 k8s_config 表，ApiClient 按 10 分钟 TTL 缓存。

## 设计要点

### 总体架构与分层

调用链分为四层，集群配置链为旁路：

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Rest 层    K8sConfigRest(6) / K8sRest(3)                             │
│            K8sKindRest(5) / K8sPodRest(1)   前缀 /micro-k8s，共 15 接口│
├──────────────────────────────────────────────────────────────────────┤
│ Service 层  K8sConfigService / K8sClusterService                     │
│             K8sKindService  / K8sPodLogService                       │
├──────────────────────────────────────────────────────────────────────┤
│ 分发层     K8sHelper.getImplByKind(kind)  按 k8s{Kind}Impl 路由       │
├──────────────────────────────────────────────────────────────────────┤
│ K8sApi 实现  33 个（25 真实 + 8 桩）                                   │
├──────────────────────────────────────────────────────────────────────┤
│ io.kubernetes:client-java 28.0.0                                     │
└──────────────────────────────────────────────────────────────────────┘
                                │
                                ▼
                          K8s 集群（apiserver）

旁路配置链：
┌───────────────┐   ┌──────────────────────┐   ┌──────────────────┐
│  k8s_config 表 │ → │ KubeConfigHelper      │ → │ ApiClient 缓存    │
│ kubeconfig 全文│   │ 解析 + 认证 + 10min TTL│   │ 按 clusterName   │
└───────────────┘   └──────────────────────┘   └──────────────────┘
```

Service 层统一异常策略：K8sApi 抛出的 ApiException 统一转换为 SystemException（携带 apiserver 响应体）；SSE 日志流已建立，异常以 `event: error` 帧下发而非抛异常。

### Kind 分发机制

统一参数对象 `K8sParam`（clusterName / namespace / kind / name / yaml）贯穿全部 Kind 接口。分发链路与校验如下：

```text
┌──────────────────────────────────────────────────────────────────┐
│ K8sKindRest  /cluster/kind/{list,yaml,create,update,delete}      │
│      │   K8sParam(clusterName / namespace / kind / name / yaml)  │
│      ▼                                                           │
│ K8sKindService                                                   │
│      │   validateNamespace：                                     │
│      │    集群级 Kind 跳过；其余 namespace 为空                   │
│      │    → ValidationException "namespace 不能为空"              │
│      ▼                                                           │
│ K8sHelper.getImplByKind(kind)   校验链（任一失败即抛出）           │
│      │    1. kind 为空        → "kind不能为空"                    │
│      │    2. 非 Kind 枚举     → "不支持的 k8s Kind 类型"          │
│      │    3. Bean 不存在      → "当前客户端不支持的 kind: {kind}" │
│      │    4. 非 K8sApi 实例   → "不是有效的 kind: {kind}"         │
│      ▼                                                           │
│ SpringContextHolder.getBean("k8s" + kind + "Impl")               │
│      ▼                                                           │
│ K8sApi 实现（25 真实 + 8 桩）→ client-java API 分组               │
└──────────────────────────────────────────────────────────────────┘
```

`K8sApi` 接口定义五个方法，全部以 `K8sParam` 为入参：

```java
public interface K8sApi {
    KubernetesListObject list(K8sParam param) throws ApiException;
    String yaml(K8sParam param) throws ApiException;
    String create(K8sParam param) throws ApiException;
    String update(K8sParam param) throws ApiException, IOException;
    String delete(K8sParam param) throws ApiException;
}
```

集群级 Kind 清单（跳过 namespace 校验）：ClusterRoleBinding、ClusterRole、CustomResourceDefinition、Namespace，其余 Kind 的 namespace 均不可为空。

实现与 client-java API 分组对应关系：

| API 分组 | Kind |
|---------|------|
| CoreV1Api | Pod、Service、ConfigMap、Secret、Namespace、ServiceAccount、Endpoints、Event、ResourceQuota、PersistentVolumeClaim |
| AppsV1Api | Deployment、DaemonSet、ReplicaSet、StatefulSet |
| RbacAuthorizationV1Api | Role、RoleBinding、ClusterRole、ClusterRoleBinding |
| BatchV1Api | Job、CronJob |
| NetworkingV1Api | Ingress、NetworkPolicy |
| PolicyV1Api | PodDisruptionBudget |
| DiscoveryV1Api | EndpointSlice |
| ApiextensionsV1Api | CustomResourceDefinition |

8 个桩实现（Volume、VolumeSnapshot、StorageClass、ServiceMonitor、PodSecurityPolicy、PriorityClass、PersistentVolume、HorizontalPodAutoscaler）已在 Kind 枚举登记，五个方法均抛 `kind 处理力暂不支持 {kind}`，前端无对应页面。

YAML 驱动变更：create / update 以 `K8sParam.yaml` 为唯一变更输入，经 YamlUtil（client-java Yaml.load）解析为对应模型对象后提交；yaml / create / update / delete 的返回值均为 Yaml.dump 生成的资源 YAML 字符串。

list 的 namespace 语义：为空查询全部命名空间（如 Pod 走 listPodForAllNamespaces），非空查询指定命名空间。

扩展新 Kind 只需三步：

1. 实现 `K8sApi` 接口，封装对应 API 分组的资源操作；
2. 以 `k8s{Kind}Impl` 命名注册 `@Service` Bean；
3. 在 `Kind` 枚举登记新值。

### 集群连接与缓存

`KubeConfigHelper.getApiClient(clusterName)` 状态如下：

```text
getApiClient(clusterName)
│
├─ 缓存命中（距上次构建 ≤ 10 分钟）──→ 直接返回 ApiClient
│
└─ 缓存失效（static Map + 双检锁，串行构建）
     ├─ 按 clusterName 查 k8s_config 表
     │    └─ 记录不存在 → 抛 "{clusterName} 不存在，请先完成配置"
     ├─ kubeconfig 写临时文件 {user.dir}/tmp/kube/{clusterName}
     ├─ KubeConfig.loadKubeConfig 解析
     ├─ buildApiClient 构建（认证与 SSL 见下节）
     └─ 写入缓存
```

构建失败（解析异常等）抛 ValidationException「创建集群 {clusterName} 的 ApiClient 失败」，不写缓存。

ApiClient 之上提供 9 个分组 API 工厂方法：getCoreV1Api / getAppsV1Api / getPolicyV1Api / getBatchV1Api / getStorageV1Api / getApiextensionsV1Api / getRbacAuthorizationV1Api / getNetworkingV1Api / getDiscoveryV1Api。

### 认证与 SSL 适配

认证按 kubeconfig 内容分三档，优先级从上到下：

| 档位 | 条件 | 行为 |
|------|------|------|
| Bearer Token | credentials 含 token | setApiKey + setApiKeyPrefix("Bearer")，适配 client-java v26+ setAccessToken 废弃 |
| 客户端证书 | client-certificate + client-key | 私钥按 PKCS8-RSA → PKCS8-EC → PKCS1 自动降级解析，PEM/Base64 自适应解码；解析失败降级关闭 SSL 校验 |
| 无凭据 | 均无 | 关闭 SSL 校验 |

CA 证书（certificate-authority-data）存在时构建对应 TrustManager，否则信任所有证书。

### Pod 日志 SSE 流式设计

SSE 生命周期：

```text
┌────────────────────────────────────────────────────────────────┐
│ K8sPodRest  GET /micro-k8s/pod/log（Accept: text/event-stream）│
│      │                                                         │
│      ▼                                                         │
│ K8sPodLogService.stream(req)                                   │
│      ├─ 创建 SseEmitter(0L)（不超时）                           │
│      ├─ 注册 onCompletion / onTimeout / onError → closeStream  │
│      ├─ 提交异步任务（静态缓存线程池）                          │
│      └─ 立即返回 emitter                                       │
│            │ （异步线程）                                       │
│            ▼                                                   │
│ getStreamLogApiClient(clusterName)                             │
│      ├─ 未指定 containerName → 自动取 Pod 第一个容器            │
│      ├─ PodLogs.streamNamespacedPodLog 建立日志流              │
│      │    streamRef.set(inputStream)（AtomicReference          │
│      │    保证流只关闭一次）                                    │
│      └─ 逐行读取 → emitter.send（data: 帧）                    │
│            ├─ 0 行输出            → event: info 提示           │
│            ├─ ApiException / 异常 → event: error 帧            │
│            └─ 发送失败（连接断开）  → 停止读取                  │
│            ▼                                                   │
│ finally：closeStream + emitter.complete                        │
└────────────────────────────────────────────────────────────────┘
```

- 请求参数 K8sPodLogReq：clusterName / namespace / name / containerName / sinceSeconds / tailLines / timestamps。
- 日志流使用专用客户端 getStreamLogApiClient：基于缓存客户端 OkHttp newBuilder 克隆，readTimeout(0) + 强制 HTTP/1.1。设计原因：OkHttp 默认 10s 读超时会中断 follow 日志流的静默期（HTTP/2 StreamTimeout），且 HTTP/2 长连接下 apiserver 的 follow 推送不稳定，HTTP/1.1 chunked 流式最成熟；仅日志滚动等长连接场景使用，不影响缓存客户端默认超时。
- 0 行输出的 `event: info` 提示内容为确认 Pod 处于 Running 且容器有 stdout 输出；ApiException 响应体随 `event: error` 帧下发，不抛出异常（流已返回，无法再经 R 包装）。

### 数据库配置驱动设计

- 模块无任何 application yml 配置项，集群连接信息全部来自 k8s_config 表：cluster_name 唯一，kube_config 全文 text 落库。
- 表列：id、cluster_name、kube_config、sort、create_time、create_by、update_time、update_by、remark、version、deleted。
- 分页查询 SQL 不查 kube_config 大字段，仅取元数据列。
- 逻辑删除（deleted = 0）。
- 新增集群无需重启应用：配置入库即可查询，ApiClient 缓存 TTL 10 分钟后生效。

## 核心组件速查

| 组件 | 说明 |
|------|------|
| K8sConfigRest | 集群配置管理 REST：分页 / 详情 / 新增 / 修改 / 删除 / 集群选项 |
| K8sRest | 集群级查询 REST：节点列表 / 命名空间列表 / 命名空间精简列表 |
| K8sKindRest | Kind 通用资源操作 REST：list / yaml / create / update / delete |
| K8sPodRest | Pod 日志 SSE REST，返回 SseEmitter |
| K8sConfigService | 集群配置管理服务（clusterName 唯一性校验） |
| K8sClusterService | 节点 / 命名空间查询服务 |
| K8sKindService | Kind 操作入口：namespace 校验、分发调用、ApiException 转 SystemException |
| K8sPodLogService | Pod 日志 SSE 流式读取与流清理 |
| K8sHelper | Kind 分发：按 k8s{Kind}Impl Bean 名约定路由，四级校验 |
| KubeConfigHelper | 连接构建与 10 分钟缓存、9 个分组 API 工厂、流式日志专用客户端 |
| K8sApi 与 33 个实现 | 资源操作统一接口（25 真实 + 8 桩） |
| YamlUtil | YAML 解析为 KubernetesObject |
| IntOrString | vendored 补丁类，修复 getStrValue / getIntValue 对 null 的 NPE，升级 client-java 时需重新比对上游 |
| k8s_config 表 | 集群配置存储：cluster_name + kube_config 全文，逻辑删除 |
