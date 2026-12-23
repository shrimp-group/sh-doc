# K8s 服务

Micro-K8s 是 K8s 运维微服务模块，基于 io.kubernetes:client-java 28.0.0 封装，提供多集群配置管理、节点/命名空间查询、通用资源（Kind）操作与 Pod 流式日志能力。集群连接信息完全数据库驱动（k8s_config 表存 kubeconfig 全文），模块无任何 yml 配置项。Maven 坐标为 `com.wkclz.microapp:micro-k8s`，后端微模块配套 sh-k8s-ui（Vue 3）前端运维控制台。

## 功能特性

- **集群配置管理**：kubeconfig 全文落库（k8s_config 表），ApiClient 10 分钟缓存，支持 Bearer Token / 客户端证书 / CA 认证
- **集群查询**：节点（Node）列表与命名空间（Namespace）列表查询
- **Kind 通用资源操作**：list / yaml / create / update / delete 五个通用接口覆盖 25 种资源类型（8 种暂不支持），YAML 驱动变更
- **Pod 流式日志**：SSE（Server-Sent Events）实时滚动输出，支持容器选择、tailLines、时间戳
- **前端运维控制台**：sh-k8s-ui（Vue 3），仪表盘、集群配置、8 个资源运维页、Deployment 详情、Pod 日志终端、YAML 在线编辑

## 适用场景

- 多集群纳管：多个 K8s 集群连接信息集中入库，统一查询与操作
- 资源巡检与变更：按 Kind 查询资源，在线编辑 YAML 完成配置变更
- 问题排查：实时跟踪 Pod 日志，定位容器运行问题
- 自建运维控制台：以微模块形式接入宿主应用，配套前端页面开箱即用

## 技术栈

| 端 | 技术 |
|----|------|
| 后端 | Java、Spring Boot、MyBatis、io.kubernetes:client-java 28.0.0 |
| 前端 | Vue 3、@sh/ui-core、monaco-editor、SSE（fetch + text/event-stream） |

## 快速导航

- [功能集成](./integration) - 了解如何集成到项目中
- [设计思路](./design) - 了解架构设计和核心原理
- [后端使用](./backend-usage) - REST 接口清单与调用示例
- [前端使用](./frontend-usage) - 控制台部署与页面说明
