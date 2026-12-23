# 功能使用

Micro-K8s 是 K8s 运维微服务模块，集群 kubeconfig 配置入库管理，基于 `io.kubernetes:client-java` 对外提供集群查询与资源运维能力，接口返回 K8s 原生对象。

- 集群配置管理：集群 kubeconfig 配置的增删改查与下拉选项
- 集群级查询：查询集群 Node 节点列表与 Namespace 列表
- Kind 通用资源操作：以 `clusterName + namespace + kind` 统一模型对 25 种 K8s 资源执行列表 / YAML / 创建 / 更新 / 删除
- Pod 日志流：以 SSE（`text/event-stream`）流式滚动推送 Pod 日志

> 前置条件：已按功能集成页完成依赖引入与 `k8s_config` 建表；至少已通过「集群配置管理」录入一个集群的 kubeconfig，否则除配置管理外的接口均无法调用。

## 集群配置管理

集群配置完全由数据库驱动（`k8s_config` 表存 kubeconfig 全文），模块无任何 application yml 配置项。所有接口前缀为 `/micro-k8s/config`。

### 配置-分页查询

```http
GET /micro-k8s/config/page?current=1&size=10&clusterName=prod
```

**响应示例**（`data.records` 为 `K8sConfigResp` 数组）：

```json
{
    "code": 1,
    "data": {
        "records": [{ "id": 1, "clusterName": "prod-cluster", "kubeConfig": null, "sort": 1, "version": 0 }],
        "total": 1, "current": 1, "size": 10
    }
}
```

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| current | Long | 当前页码，从 1 开始，默认 1 |
| size | Long | 每页条数，默认值见框架 `Pageable` 定义 |
| clusterName | String | 集群名称，模糊匹配（LIKE），可选 |

**注意**：分页列表不返回 `kubeConfig` 全文（分页 SQL 未查询该列，`kubeConfig` 为 null），kubeconfig 内容请通过详情接口获取。

### 配置-详情

```http
GET /micro-k8s/config/info?id=1
```

返回 `K8sConfigResp`，含 `clusterName` 与 `kubeConfig` 全文。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| id | Long | 配置主键，必填 |

### 配置-创建

```http
POST /micro-k8s/config/create
```

**请求示例**（`kubeConfig` 为 kubeconfig 文件全文，换行以 `\n` 转义传入）：

```bash
curl -X POST "http://localhost:8080/micro-k8s/config/create" \
  -H "Content-Type: application/json" \
  -d '{ "clusterName": "prod-cluster", "sort": 1, "remark": "生产集群", "kubeConfig": "apiVersion: v1\nkind: Config\nclusters:\n- name: prod-cluster\n    server: https://192.168.1.100:6443\nusers:\n- name: admin\n    token: xxx\ncurrent-context: prod-cluster" }'
```

返回 `K8sConfigResp`（含生成的 `id`）。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| clusterName | String | 集群名称，必填 |
| kubeConfig | String | kubeconfig 配置全文，必填 |
| sort | Integer | 排序，可选 |
| remark | String | 备注，可选 |

**注意**：`clusterName` 全局唯一，重复创建返回 `RECORD_DUPLICATE` 错误码。

### 配置-更新

```http
POST /micro-k8s/config/update
```

```bash
curl -X POST "http://localhost:8080/micro-k8s/config/update" -H "Content-Type: application/json" -d '{ "id": 1, "version": 0, "remark": "生产集群（华东）" }'
```

返回 `K8sConfigResp`（更新后的完整数据）。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| id / version | Long / Integer | 主键 / 数据版本（乐观锁），均为必填 |
| clusterName / kubeConfig / sort / remark | String / String / Integer / String | 选填，`copyIfNotNull` 增量更新（值为 null 不修改） |

**注意**：`clusterName` 唯一性校验同创建，重复返回 `RECORD_DUPLICATE`。

### 配置-删除

```http
POST /micro-k8s/config/remove
```

逻辑删除，成功时 `data` 为 `1`（请求体 `{ "id": 1 }`）。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| id | Long | 配置主键，必填 |

### 配置-选项列表

```http
GET /micro-k8s/config/options
```

无请求参数。返回集群名称列表（`List<String>`），按 `sort`、`id` 升序排序，供集群下拉选择，`data` 形如 `["prod-cluster", "test-cluster"]`。

### K8sConfigResp 字段说明

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| clusterName | String | 集群名称 |
| kubeConfig | String | kubeconfig 配置全文（分页查询不返回） |
| id / sort / remark / version / createTime / createBy / updateTime / updateBy | — | 公共字段，见「参数说明-公共返回字段」 |

## 集群级查询

按集群名称查询 K8s 集群级资源，三个接口共用请求参数 `K8sClusterReq`：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| clusterName | String | 集群名称（集群配置中的 clusterName），必填 |

### 集群-获取节点

```http
GET /micro-k8s/cluster/nodes?clusterName=xxx
```

返回 `V1NodeList`（K8s 原生 Node 列表对象）。

### 集群-获取命名空间

```http
GET /micro-k8s/cluster/namespaces?clusterName=xxx
```

返回 `V1NamespaceList`（K8s 原生 Namespace 列表对象）。

### 集群-获取命名空间（简要）

```http
GET /micro-k8s/cluster/namespaces/briefly?clusterName=xxx
```

返回命名空间名称列表 `List<String>`，仅含 `metadata.name`。

```bash
curl "http://localhost:8080/micro-k8s/cluster/namespaces?clusterName=prod-cluster"
```

```json
{
    "code": 1,
    "data": { "items": [
        { "metadata": { "name": "default", "uid": "8c9f4a1e-xxxx", "creationTimestamp": "2025-01-01T00:00:00Z" },
          "status": { "phase": "Active" } }
    ] }
}
```

## Kind 通用资源操作

以统一调用模型操作 K8s 资源：`clusterName`（目标集群）+ `namespace`（命名空间）+ `kind`（K8s 资源类型名，如 `Pod`、`Deployment`），创建 / 更新另需 `yaml`，查询 / 删除另需 `name`。`kind` 必须为下方「支持的 Kind 清单」中的资源类型名，接口内部按 Kind 分发到对应 API 实现。

### Kind资源-列表查询

```http
GET /micro-k8s/cluster/kind/list?clusterName=xxx&kind=Pod&namespace=default&name=my-app
```

返回 `KubernetesListObject`，`items` 为 K8s 原生对象数组。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| clusterName | String | 集群名称，必填 |
| kind | String | 资源类型（Kind），必填 |
| namespace | String | 命名空间，可选；为空时查询集群全部命名空间 |
| name | String | 名称过滤，可选 |

**注意**：`kind` 为 `Pod` 时 `name` 的过滤语义特殊——按 `metadata.labels["app"] == name` 过滤（按应用名查 Pod），并非资源名精确匹配；其余 Kind 均为名称精确过滤。

### Kind资源-YAML查询

```http
GET /micro-k8s/cluster/kind/yaml?clusterName=xxx&kind=Deployment&namespace=default&name=nginx-deployment
```

返回资源 YAML 文本（`String`）。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| clusterName | String | 集群名称，必填 |
| kind | String | 资源类型（Kind），必填 |
| namespace | String | 命名空间（集群级 Kind 可空，见校验规则） |
| name | String | 资源名称，必填 |

### Kind资源-创建

```http
POST /micro-k8s/cluster/kind/create
```

**请求示例**（`yaml` 为资源定义全文，换行以 `\n` 转义传入）：

```bash
curl -X POST "http://localhost:8080/micro-k8s/cluster/kind/create" -H "Content-Type: application/json" -d '{
    "clusterName": "prod-cluster", "namespace": "default", "kind": "Deployment",
    "yaml": "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: nginx-deployment\n  namespace: default\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: nginx\n  template:\n    metadata:\n      labels:\n        app: nginx\n    spec:\n      containers:\n      - name: nginx\n        image: nginx:1.25"
}'
```

返回创建后的资源 YAML 文本（`String`）。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| clusterName | String | 集群名称，必填 |
| kind | String | 资源类型（Kind），必填 |
| yaml | String | 资源 YAML 定义，必填 |
| namespace | String | 命名空间；集群级 Kind 可空，其余必填 |

### Kind资源-更新

```http
POST /micro-k8s/cluster/kind/update
```

请求参数与创建一致（`clusterName`、`kind`、`yaml` 必填，`namespace` 集群级 Kind 可空），返回 replace 更新后的资源 YAML 文本（`String`）。

**注意**：目标资源以 YAML 中 `metadata.name` / `metadata.namespace` 定位，请求中的 `namespace` 参数不影响 replace 目标；更新前资源必须已存在。

### Kind资源-删除

```http
POST /micro-k8s/cluster/kind/delete
```

```bash
curl -X POST "http://localhost:8080/micro-k8s/cluster/kind/delete" -H "Content-Type: application/json" -d '{ "clusterName": "prod-cluster", "namespace": "default", "kind": "Deployment", "name": "nginx-deployment" }'
```

返回删除结果 YAML 文本（`String`）。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| clusterName | String | 集群名称，必填 |
| kind | String | 资源类型（Kind），必填 |
| namespace | String | 命名空间；集群级 Kind 可空，其余必填 |
| name | String | 资源名称，必填 |

**注意**：多数 Kind 返回 `V1Status`（删除状态）的 YAML；`Pod` 返回被删除 Pod 对象的 YAML。

### namespace 校验规则

| Kind | namespace |
| --- | --- |
| ClusterRoleBinding、ClusterRole、CustomResourceDefinition、Namespace | 集群级资源，可不传 |
| 其余 Kind | 必传，为空报「namespace 不能为空」 |

### 支持的 Kind 清单

| API 分组 | 支持的 Kind |
| --- | --- |
| CoreV1Api | Pod、Service、ConfigMap、Secret、Namespace、ServiceAccount、Endpoints、Event、ResourceQuota、PersistentVolumeClaim |
| AppsV1Api | Deployment、DaemonSet、ReplicaSet、StatefulSet |
| RbacAuthorizationV1Api | Role、RoleBinding、ClusterRole、ClusterRoleBinding |
| BatchV1Api | Job、CronJob |
| NetworkingV1Api | Ingress、NetworkPolicy |
| PolicyV1Api | PodDisruptionBudget |
| DiscoveryV1Api | EndpointSlice |
| ApiextensionsV1Api | CustomResourceDefinition |

**注意**：`Volume`、`VolumeSnapshot`、`StorageClass`、`ServiceMonitor`、`PodSecurityPolicy`、`PriorityClass`、`PersistentVolume`、`HorizontalPodAutoscaler` 8 种 Kind 暂不支持，调用返回「kind 处理力暂不支持」；不在清单内的 Kind 名返回「不支持的 k8s Kind 类型」。

## Pod 日志 SSE 消费

```http
GET /micro-k8s/pod/log
```

以 SSE（`text/event-stream`）流式滚动推送 Pod 日志，返回 `SseEmitter`，响应不经 `R<T>` 包装。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| clusterName / namespace / name | String | 集群名称 / 命名空间 / Pod 名称，均为必填 |
| containerName | String | 容器名称，可选；为空时自动取第一个容器 |
| tailLines | Integer | 起始行数（最近 N 行），可选 |
| timestamps | Boolean | 是否显示时间戳，可选 |
| sinceSeconds | Integer | 仅显示最近多少秒内的日志，可选 |

**请求头要求**：`Accept: text/event-stream`；宿主启用 iam 会话时携带 `token` 与 `app-code` 头（前端统一约定）。

**SSE 帧格式**：

```text
data: <日志行>            ← 正常日志，每行一条 data 帧
event: info               ← 无输出提示
data: 未获取到任何日志，请确认 Pod 处于 Running 状态且容器有 stdout 日志输出
event: error              ← 查询异常
data: Pod日志查询失败: <错误内容>
```

**行为说明**：连接不设服务端超时，follow 模式持续推送，直到日志流结束或客户端断开；客户端断开后自动关闭日志流并清理资源。

```bash
curl -N -H "Accept: text/event-stream" "http://localhost:8080/micro-k8s/pod/log?clusterName=prod-cluster&namespace=default&name=nginx-deployment-7d9f-abcde&tailLines=100"
```

## 参数说明

### 分页参数（PageReq）

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| current | Long | 当前页码，从 1 开始，默认 1 |
| size | Long | 每页条数，默认值见框架 `Pageable` 定义 |
| offset | Long | 偏移量，由框架按 `(current - 1) * size` 自动计算，无需传入 |

**注意**：分页参数是 `current` / `size`（不是 `pageNum` / `pageSize`）。

### 更新请求公共字段（UpdateReq）

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| id / version | Long / Integer | 主键 / 数据版本（乐观锁），均为必填 |

### 公共返回字段（EntityResp）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id / sort / remark / version | Long / Integer / String / Integer | 主键 / 排序 / 备注 / 数据版本（乐观锁） |
| createTime / createBy / updateTime / updateBy | LocalDateTime / String | 创建与更新时间 / 人 |
| createByName / updateByName | String | 创建人 / 更新人名称 |

## 完整使用场景

以下示例演示「录入集群 → 查询命名空间 → 创建 Deployment → 查询资源与 YAML → 查看 Pod 日志」的完整运维流程，长请求体完整示例见对应接口小节。

### 1. 录入集群配置

```bash
curl -X POST "http://localhost:8080/micro-k8s/config/create" -H "Content-Type: application/json" \
  -d '{ "clusterName": "prod-cluster", "sort": 1, "kubeConfig": "<kubeconfig 文件全文，换行以 \\n 转义>" }'
```

### 2. 查询集群命名空间

```bash
curl "http://localhost:8080/micro-k8s/cluster/namespaces/briefly?clusterName=prod-cluster"
```

返回 `["default", "kube-system", ...]`，从中确定目标命名空间。

### 3. 创建 Deployment

```bash
curl -X POST "http://localhost:8080/micro-k8s/cluster/kind/create" -H "Content-Type: application/json" \
  -d '{ "clusterName": "prod-cluster", "namespace": "default", "kind": "Deployment", "yaml": "<资源定义全文，换行以 \\n 转义>" }'
```

### 4. 查询资源列表与 YAML

```bash
# 查询 default 命名空间下的 Deployment（按应用名过滤 Pod 时：kind=Pod&name=nginx）
curl "http://localhost:8080/micro-k8s/cluster/kind/list?clusterName=prod-cluster&kind=Deployment&namespace=default"

# 查询 Deployment 的 YAML 定义
curl "http://localhost:8080/micro-k8s/cluster/kind/yaml?clusterName=prod-cluster&kind=Deployment&namespace=default&name=nginx-deployment"
```

### 5. 查看 Pod 日志

先按应用名查出 Pod 名称（`kind=Pod&name=nginx`），再以 SSE 消费日志：

```bash
curl -N -H "Accept: text/event-stream" "http://localhost:8080/micro-k8s/pod/log?clusterName=prod-cluster&namespace=default&name=nginx-deployment-7d9f-abcde&tailLines=100"
```

> Pod 日志为 SSE 流式响应，前端需以 `fetch` + `ReadableStream`（或 EventSource）消费；宿主启用 iam 会话时同步携带 `token` / `app-code` 头。
