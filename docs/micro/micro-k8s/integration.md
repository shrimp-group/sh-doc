# micro-k8s 功能集成文档

## 1. Maven 依赖引入

在主应用的 `pom.xml` 中添加以下依赖：

```xml
<dependency>
    <groupId>com.wkclz.microapp</groupId>
    <artifactId>micro-k8s</artifactId>
</dependency>
```

模块版本由父工程 / BOM 统一管理，无需显式指定。模块引入后，`K8sAutoConfig` 通过 Spring Boot 自动配置机制自动生效，无需手动配置：

- `resources/META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports` 中注册了 `com.wkclz.micro.k8s.K8sAutoConfig`
- `K8sAutoConfig` 通过 `@MapperScan({"com.wkclz.micro.k8s.mapper"})` 自动扫描 Mapper
- 通过 `@ComponentScan(basePackages = {"com.wkclz.micro.k8s"})` 自动扫描组件（Rest/Service/Helper/Impl 等）

**前置条件**：宿主需具备 sh-framework 基础设施（`sh-mybatis`、`sh-web`）与 MySQL 服务；K8s 客户端为 `io.kubernetes:client-java`（版本由 BOM 管理）。集群连接信息完全由数据库驱动，模块无任何 application yml 配置项。

---

## 2. 数据库表结构

### 2.1 k8s_config — K8s 集群配置表

以下 DDL 依据实体字段与 Mapper 推导，请以实际环境为准：

```sql
CREATE TABLE k8s_config (
    id           bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    cluster_name varchar(63)              DEFAULT NULL                                          COMMENT '集群名称(唯一)',
    kube_config  text                     DEFAULT NULL                                          COMMENT 'kubeconfig 全文',
    -- 以上是业务字段

    sort         int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time  datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by    varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time  datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by    varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark       varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version      int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted      bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    KEY idx_cluster_name (cluster_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT = 'K8s 集群配置';
```

**字段说明**：

- `cluster_name` 为集群唯一标识，各接口以 `clusterName` 定位集群，唯一性由 Service 层重复校验保证
- `kube_config` 存储 kubeconfig 文件全文，由 `KubeConfigHelper` 解析生成 ApiClient，支持 Bearer Token / 客户端证书 / CA-only / 关闭 SSL 四档认证
- 其余 `id` / `sort` / `create_time` / `create_by` / `update_time` / `update_by` / `remark` / `version` / `deleted` 为框架公共字段，`deleted = 0` 表示未删除

分页查询 SQL 不查 `kube_config` 大字段，仅返回基础列；`/config/options` 仅返回 `cluster_name` 列。

---

## 3. REST API 接口清单

所有接口前缀：`/micro-k8s`。除 Pod 日志接口直接返回 `SseEmitter` 外，其余接口统一以 `R<T>` 包装返回。

### 3.1 集群配置管理（K8sConfigRest）

| # | 方法 | 路径 | 说明 | 参数 | 返回值 |
|---|------|------|------|------|--------|
| 1 | GET | `/config/page` | 集群配置分页查询（clusterName 模糊） | `K8sConfigPageReq`(clusterName 可选) | `R<PageData<K8sConfigResp>>` |
| 2 | GET | `/config/info` | 集群配置详情 | `K8sConfigInfoReq`(id) | `R<K8sConfigResp>` |
| 3 | POST | `/config/create` | 新增集群配置 | `K8sConfigCreateReq`(clusterName、kubeConfig 必填；sort、remark 可选) | `R<K8sConfigResp>` |
| 4 | POST | `/config/update` | 更新集群配置 | `K8sConfigUpdateReq`(id 必填；clusterName、kubeConfig、sort、remark 可选) | `R<K8sConfigResp>` |
| 5 | POST | `/config/remove` | 删除集群配置（逻辑删除） | `K8sConfigRemoveReq`(id) | `R<Integer>` |
| 6 | GET | `/config/options` | 集群名称下拉选项 | 无 | `R<List<String>>` |

### 3.2 集群级查询（K8sRest）

| # | 方法 | 路径 | 说明 | 参数 | 返回值 |
|---|------|------|------|------|--------|
| 1 | GET | `/cluster/nodes` | 集群 Node 节点列表 | `K8sClusterReq`(clusterName) | `R<V1NodeList>` |
| 2 | GET | `/cluster/namespaces` | 集群 Namespace 列表 | `K8sClusterReq`(clusterName) | `R<V1NamespaceList>` |
| 3 | GET | `/cluster/namespaces/briefly` | Namespace 名称列表 | `K8sClusterReq`(clusterName) | `R<List<String>>` |

### 3.3 Kind 资源操作（K8sKindRest）

| # | 方法 | 路径 | 说明 | 参数 | 返回值 |
|---|------|------|------|------|--------|
| 1 | GET | `/cluster/kind/list` | 按 Kind 查询资源列表 | `K8sKindListReq`(clusterName、kind 必填；namespace、name 可选) | `R<KubernetesListObject>` |
| 2 | GET | `/cluster/kind/yaml` | 按名称查询资源 YAML | `K8sKindYamlReq`(clusterName、kind、name) | `R<String>` |
| 3 | POST | `/cluster/kind/create` | 按 YAML 创建资源 | `K8sKindCreateReq`(clusterName、kind、yaml) | `R<String>` |
| 4 | POST | `/cluster/kind/update` | 按 YAML 更新资源 | `K8sKindUpdateReq`(clusterName、kind、yaml) | `R<String>` |
| 5 | POST | `/cluster/kind/delete` | 按名称删除资源 | `K8sKindDeleteReq`(clusterName、kind、name) | `R<String>` |

### 3.4 Pod 日志（K8sPodRest）

| # | 方法 | 路径 | 说明 | 参数 | 返回值 |
|---|------|------|------|------|--------|
| 1 | GET | `/pod/log` | Pod 滚动日志 SSE 流 | `K8sPodLogReq`(clusterName、namespace、name 必填；containerName、tailLines、timestamps、sinceSeconds 可选) | `SseEmitter`(produces `text/event-stream`) |

---

## 4. 验证集成的方法

### 4.1 检查模块加载

启动应用无异常，Swagger 分组出现 `1.K8s配置`、`2.K8s集群`、`3.K8s Kind资源`、`4.K8s Pod操作` 四个 @Tag 分组，说明自动配置生效。

### 4.2 集群配置分页

```bash
# 分页查询集群配置
curl "http://localhost:8080/micro-k8s/config/page?current=1&size=10"

# 按集群名称模糊查询
curl "http://localhost:8080/micro-k8s/config/page?clusterName=default&current=1&size=10"
```

### 4.3 集群名称选项

```bash
# 查询集群名称下拉选项
curl "http://localhost:8080/micro-k8s/config/options"
```

### 4.4 Kind 资源列表

```bash
# 按 Kind 查询资源列表（集群级 Kind 可省略 namespace）
curl "http://localhost:8080/micro-k8s/cluster/kind/list?clusterName=default&kind=Pod&namespace=default"
```

### 4.5 Pod 日志 SSE 验证

SSE 接口需携带 `Accept: text/event-stream` 请求头；宿主启用 iam 会话时需同时携带 `token` 与 `app-code` 请求头（前端统一按此约定传递）：

```bash
# -N 禁用缓冲，实时接收 SSE 流
curl -N \
  -H "Accept: text/event-stream" \
  -H "token: xxx" \
  -H "app-code: xxx" \
  "http://localhost:8080/micro-k8s/pod/log?clusterName=default&namespace=default&name=xxx"
```

---

## 5. 常见问题排查

1. **接口报"xxx 不存在，请先完成配置"**：`k8s_config` 表未插入该集群记录，或请求的 `clusterName` 与表中配置不一致；先通过 `/config/create` 完成配置
2. **接口报"配置中没有包含授权信息"**：该集群的 `kube_config` 字段为空，需补全 kubeconfig 全文
3. **Kind 操作报"namespace 不能为空"**：非集群级 Kind 必须传 `namespace`；集群级 Kind 仅 `ClusterRoleBinding` / `ClusterRole` / `CustomResourceDefinition` / `Namespace` 四种可省略
4. **报"当前客户端不支持的 kind"**：8 种 Kind 为桩实现、接口不可用——Volume、VolumeSnapshot、StorageClass、ServiceMonitor、PodSecurityPolicy、PriorityClass、PersistentVolume、HorizontalPodAutoscaler
5. **配置更新后连接未生效**：ApiClient 按 clusterName 缓存 10 分钟，属预期行为，缓存过期后自动加载新配置
6. **SSE 无输出**：确认携带 `Accept: text/event-stream` 头，Pod 处于 Running 且容器有 stdout 输出（0 行日志时服务端会下发 `event: info` 提示）；iam 会话场景还需携带 `token` / `app-code` 头
