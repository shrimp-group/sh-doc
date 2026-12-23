# K8s 前端使用指南

`sh-k8s-ui` 是 K8s 运维管理子系统（工程 description），为 micro-k8s 后端提供运维控制台：集群连接配置、节点查看、8 类资源运维、Pod 流式日志与 YAML 应用。前端与后端通过 REST 交互（API 前缀 `/micro-k8s`）。

## 工程概况

| 项 | 值 | 说明 |
|------|------|------|
| 技术框架 | Vue `^3.5.16` + Vue Router `4.5.1` | hash 路由，构建产物相对化（`base: './'`），可部署任意子目录 |
| 共享内核 | `@sh/ui-core` `^0.0.30` | 请求封装、Layout、菜单装配、MonacoEditor、登录态管理均由共享内核承担 |
| YAML 编辑器 | `monaco-editor` `^0.55.1` | 资源 YAML 查看/编辑 |
| 图标 | `@element-plus/icons-vue` `2.3.1` | UI 图标 |
| 构建工具 | Vite `6.3.5` + `@vitejs/plugin-vue` `5.2.4` | 插件装配由 `@sh/ui-core/vite` preset 提供 |

工程入口与目录概览：

```text
sh-k8s-ui/
├── env.js              # appCode、环境推导、地址推导（runtimeEnv 聚合导出）
├── vite.config.js      # vite 配置：ui-core preset、代理、构建产物布局
└── src/
    ├── main.js         # createAdminApp 装配（env/routes/views/whiteList/menuSource）
    ├── router/index.js # 静态路由为空；views 为 import.meta.glob 组件池
    ├── api/            # cluster.js / kind.js / namespace.js / pod.js
    └── views/
        ├── dashboard/              # 仪表盘（含 3 个卡片子组件）
        ├── config/cluster/         # 集群配置（edit / nodes 弹窗）
        ├── ops/                    # 8 个资源运维页 + yamlEdit + deployment 详情子页
        └── components/             # ClusterSelect / NamespaceSelect / PodLogDialog 公共组件
```

## 部署与运行

### 启动与构建

| 命令 | 说明 |
|------|------|
| `npm run dev` | 本地开发，dev server 端口 80，`/api` 与 `/portal` 走代理 |
| `npm run build` | 生产构建，产物输出 `dist/`，路径相对化 |
| `npm run preview` | 本地预览构建产物 |

构建产物按类型分目录（`static/js`、`static/css` 等，文件名带 hash）；monaco-editor 强制预构建（`optimizeDeps.include`）。

### 应用标识与环境

应用标识 `appCode = 'k8s'`（`env.js`），与服务端应用注册一致；域名访问时请求头 `app-code` 取域名首段，localhost 回退该值。

环境按 host 推导：含 `localhost`/`127.0.0.1` 为 local，`.dev.`/`.sit.`/`.uat.` 对应同名环境，其余为 prod。API 与门户地址按优先级解析：

1. localStorage mock（`mock-api` / `mock-portal`）
2. 显式配置（`env.js` 的 `configs`）
3. 域名首段推导：`api.xxx` → API 地址、`portal.xxx` → 门户地址（IP 或无点号域名不推导）

local 环境 `baseApi = /api`、`portal = /portal`（走 vite 代理）。

### vite 代理

| 代理 | 目标 | 说明 |
|------|------|------|
| `/api` | API 网关 | rewrite 去掉 `/api` 前缀后转发，零 CORS |
| `/portal` | 统一门户整站 | 登录页在本站 origin 运行，token Cookie 同源 |

### 菜单与路由

采用**服务端远程菜单**（`menuSource: 'remote'`）：静态路由为空，页面组件经 `import.meta.glob('../views/**/*.vue')` 注册为组件池；iam-portal 按 `appCode` 下发菜单树，菜单 `component` 字符串匹配组件池（可省略 `/index` 后缀，如 `ops/endpointslice/index` 命中 `ops/endpointslice.vue`）。页面标题与层级由菜单配置决定。

`/redirect`、404、`/401` 等公共路由由 `@sh/ui-core` 内置。

### 登录与请求约定

- 登录白名单为空，登录委托统一门户（iam-portal）；401 清 Cookie 跳转门户
- axios 封装来自 `@sh/ui-core`，请求头携带 `token` 与 `app-code`；1 秒内同 url 同摘要的重复请求被拒绝（防重复提交）
- Pod 日志 SSE 不走 axios，直接 `fetch`（见 [Pod 日志弹窗](#pod-日志弹窗podlogdialog)）

## 页面说明

### 仪表盘（dashboard）

问候语（按时段）+ 用户昵称 + 环境标签（prod 为红色，其余为橙色）。三栏卡片：

| 卡片 | 内容 |
|------|------|
| 快速操作 | 集群配置、资源运维、日志查看、YAML 应用四个功能域入口 |
| 最近活动 | 操作记录列表（用户、动作、目标、状态） |
| 系统状态 | CPU/内存等指标进度条与系统告警，支持实时/今日/本周/本月时间范围 |

外加"运行环境"卡片：应用标识（appCode）、环境、接口基址（baseApi）。

### 集群配置（config/cluster）

集群名称模糊搜索 + 分页表格，列支持显隐配置（`table-setting`）：集群名称、备注、排序常显；ID、创建人/创建时间、修改人/修改时间默认隐藏。

| 操作 | 说明 |
|------|------|
| 新增 / 编辑 | 弹窗表单：集群名称（必填）、备注、排序（必填）、kubeConfig 大文本框（24 行，粘贴 kubeconfig 原文） |
| 节点 | 弹窗展示集群 Node 列表：名称、IP（各地址类型）、CIDR、CPU / 内存 / Pods 容量（allocatable/capacity）；行展开显示 OS、kubelet 版本、osImage、内核版本、架构等 nodeInfo 详情 |
| 删除 | 确认后逻辑删除集群配置 |

### 资源运维（8 页）

Pod / Deployment / Service / ConfigMap / Secret / Ingress / Endpoints / EndpointSlice 八个页面高度同构，统一交互模式：

- 顶部为集群下拉 + 命名空间下拉（联动集群）+ 搜索/重置；选中值持久化 localStorage（`current-cluster` / `current-namespace`），集群与命名空间均未选择时"新增"按钮禁用
- 列表统一走通用 Kind 接口（`kind` 参数区分资源类型），渲染 K8s 原生对象的 JSON 字段
- 新增与 YAML 编辑走 MonacoEditor 弹窗，删除需二次确认
- 所有资源变更均通过 YAML 编辑间接完成，无独立重启/伸缩操作

各页差异：

| 页面 | 列表特征 | 专属操作 |
|------|----------|----------|
| Pod | 镜像、Labels、PodIP、NodeName、CreateTime/StartTime | 日志（弹窗） |
| Deployment | State 标签（按 replicas 与 readyReplicas 推断 Active/Updating/InActive/Unknown）+ Ready/UpToDate/Available | 详情（弹窗） |
| Service | 类型（Type）、ClusterIP、端口映射（port/protocol → targetPort）、Selector | — |
| ConfigMap | 数据项数量（Size） | — |
| Secret | 描述（取自 cattle description annotation） | — |
| Ingress | 转发规则（Rules）、TLS | — |
| Endpoints | 描述、Subsets | — |
| EndpointSlice | 地址类型（AddressType）、Endpoints、Ports | — |

### 集群与命名空间选择组件

`views/components` 提供 3 个公共组件（ClusterSelect、NamespaceSelect、PodLogDialog），其中两个下拉组件行为一致：

| 组件 | 选项来源 | 行为 |
|------|----------|------|
| ClusterSelect | `/micro-k8s/config/options` | 选中值持久化 `current-cluster`；进入页面恢复上次选择，选择不在列表时回退第一项；无可选集群时清空 |
| NamespaceSelect | `/micro-k8s/cluster/namespaces/briefly` | 按当前集群加载；选中值持久化 `current-namespace`；集群变化时重新加载并回退/默认第一项 |

### Deployment 详情

80% 宽弹窗，4 个 Tab：

| Tab | 内容 |
|------|------|
| Pods | 按应用名过滤的 Pod 列表（State/Name/Image/IP/Restarts/Node），Restarts 含重启次数与本次启动时间；行操作：日志、YAML、删除 |
| Env | 首容器环境变量只读列表（name/value） |
| Health Check | Readiness / Liveness Probe 表单（scheme/path/port、间隔/延迟/超时/阈值），仅展示与编辑 |
| Conditions | 状态条件逆序只读（Condition/Status/Time/Message） |

Pods Tab 以 Deployment 名称作为 `name` 参数查询 Pod，与后端 Pod list 的 `metadata.labels["app"]` 过滤语义对应。

### Pod 日志弹窗（PodLogDialog）

SSE 流式日志（fetch + `text/event-stream`），终端风格深色界面，日志按内容关键词分级着色（error/exception/fatal 红、warn 橙、debug/trace 灰、info 蓝）；最多保留 5000 行，超出丢弃最旧行；打开即自动开始流式输出。

SSE 帧约定：正常日志以 `data:` 帧逐行下发，错误以 `event: error` 帧下发。

```text
data: 2026-01-01 12:00:00 INFO  service started

event: error
data: cluster connect refused
```

| 工具栏项 | 说明 |
|------|------|
| 容器选择 | 多容器 Pod 切换，切换即以新容器重启日志流 |
| 行数（tailLines） | 50 / 100 / 200 / 500 / 1000 / 2000 六档，默认 100 |
| 时间戳 | 是否携带时间戳前缀 |
| 开始 / 停止 | 手动控制流式输出 |
| 清空 | 清空已渲染日志 |
| 自动换行 | 关闭时横向滚动 |
| 自动滚动 | 追加日志时滚动到底部 |
| 全屏 | 弹窗全屏切换 |

### YAML 编辑弹窗（yamlEdit）

集群 + 命名空间（编辑态锁定）+ MonacoEditor（language yaml）。编辑态回填现有资源 YAML；提交时按表单有无 `name` 分派创建/更新接口，请求体由 clusterName、namespace、kind、name（编辑态）与 yaml 组成。

## 前后端接口对应关系

| api 文件 | 函数 | 方法 | URL | 消费页面 |
|------|------|------|------|------|
| api/cluster.js | configPage | GET | /micro-k8s/config/page | 集群配置 |
| api/cluster.js | configInfo | GET | /micro-k8s/config/info | 集群编辑弹窗 |
| api/cluster.js | configCreate | POST | /micro-k8s/config/create | 集群编辑弹窗 |
| api/cluster.js | configUpdate | POST | /micro-k8s/config/update | 集群编辑弹窗 |
| api/cluster.js | configRemove | POST | /micro-k8s/config/remove | 集群配置 |
| api/cluster.js | configOptions | GET | /micro-k8s/config/options | ClusterSelect 组件 |
| api/cluster.js | clusterNodes | GET | /micro-k8s/cluster/nodes | 节点弹窗 |
| api/kind.js | clusterKindList | GET | /micro-k8s/cluster/kind/list | 8 个运维页（kind 参数区分） |
| api/kind.js | clusterKindYaml | GET | /micro-k8s/cluster/kind/yaml | YAML 编辑弹窗 |
| api/kind.js | clusterKindCreate | POST | /micro-k8s/cluster/kind/create | YAML 编辑弹窗 |
| api/kind.js | clusterKindUpdate | POST | /micro-k8s/cluster/kind/update | YAML 编辑弹窗 |
| api/kind.js | clusterKindDelete | POST | /micro-k8s/cluster/kind/delete | 8 个运维页 |
| api/namespace.js | clusterNamespacesBriefly | GET | /micro-k8s/cluster/namespaces/briefly | NamespaceSelect 组件 |
| api/namespace.js | clusterNamespaces | GET | /micro-k8s/cluster/namespaces | 预留，当前无页面消费 |
| api/pod.js | streamPodLog | GET (SSE) | /micro-k8s/pod/log | Pod 日志弹窗（fetch 直连，携带 `token` / `app-code` 头，支持取消） |

## 事实性限制

以下为当前状态说明：

1. 仪表盘"最近活动"与"系统状态"卡片为静态展示数据，未接真实接口
2. 仪表盘快捷入口卡片的路由待菜单下发后回填，当前为展示入口（点击不跳转）
3. Deployment 详情 Health Check Tab 仅展示与编辑，无保存提交
4. 后端 8 种 Kind（Volume、VolumeSnapshot、StorageClass、ServiceMonitor、PodSecurityPolicy、PriorityClass、PersistentVolume、HorizontalPodAutoscaler）暂不支持，前端亦未提供对应页面
5. 资源运维变更依赖 YAML 编辑，未提供表单化的重启/伸缩快捷操作
