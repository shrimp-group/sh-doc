# 功能集成

Micro-Dag 是嵌入式轻量分布式业务编排引擎（DAG），提供流程与版本管理、实例发起、分布式对等调度（CAS 领取 + 租约故障转移）、失败自动重试（FIXED/EXPONENTIAL 退避）、人工干预治理（中断/改参/跳过/重置/重跑/从节点重跑/终止）、自研分支表达式引擎、节点分类（保留值 SYSTEM/DEMO，业务自定义分类名）与开始节点时间驱动（cron 定时自动发起实例）等能力。

## 添加依赖

在项目的 `pom.xml` 中添加依赖：

```xml
<dependency>
    <groupId>com.wkclz.microapp</groupId>
    <artifactId>micro-dag</artifactId>
</dependency>
```

模块通过 Spring Boot 自动配置（`DagAutoConfig`）装配，引入依赖后自动完成 Mapper 与组件扫描，无需额外配置类。依赖 Redis（唤醒广播、中断广播、触发器集群锁与编码生成），集成方需保证 Redis 可用。

## 数据库初始化

模块不自动建表，需在 MySQL 8 目标库执行建表 DDL，共 7 张表（utf8mb4）。建表脚本与存量库迁移 DDL 如下。

| 表名 | 用途 |
|------|------|
| dag_process | 流程主表（dagCode 唯一、dagName 唯一持有，历史版本显示当前名称） |
| dag_process_version | 流程版本（dagVersion：首发草稿即 v1，后续草稿 = 最后已发布版本 + 1，发布仅翻转状态；状态 DRAFT/PUBLISHED） |
| dag_node | 版本节点（一行一节点，含 handler、重试/超时配置、params_json、画布坐标 pos_x/pos_y） |
| dag_edge | 版本边（一行一边，含类型 NORMAL/CONDITION 与条件表达式 when_expr） |
| dag_instance | 流程实例（instance_code、trace_code、锁定流程版本、上下文与发起参数） |
| dag_node_instance | 节点实例（核心表：七态状态、attempt、租约、中断/清理标记、输入输出） |
| dag_execution_log | 执行记录（事件明细 detail_json、过程日志 log_text、执行机器 worker） |

**建表 DDL**（新建库直接逐字执行）：

```sql
CREATE TABLE dag_edge (
    id          bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    dag_code    varchar(63)     NOT NULL                                                       COMMENT '流程编码',
    dag_version int             NOT NULL                                                       COMMENT '版本号',
    edge_code   varchar(63)     NOT NULL                                                       COMMENT '边编码',
    from_code   varchar(63)     NOT NULL                                                       COMMENT '起始节点编码',
    to_code     varchar(63)     NOT NULL                                                       COMMENT '目标节点编码',
    type        varchar(15)     NOT NULL DEFAULT 'NORMAL'                                      COMMENT 'NORMAL/CONDITION',
    when_expr   varchar(511)             DEFAULT NULL                                          COMMENT '条件表达式(type=CONDITION 时非空)',
    -- 以上是业务字段

    sort        int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark      varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version     int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted     bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    UNIQUE KEY uq_dag_code_dag_version_edge_code_deleted (dag_code, dag_version, edge_code, deleted),
    KEY idx_dag_code_dag_version_deleted (dag_code, dag_version, deleted)
) ENGINE=InnoDB COMMENT = 'DAG 版本边';

DROP TABLE IF EXISTS dag_execution_log;
CREATE TABLE dag_execution_log (
    id            bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    instance_code varchar(63)     NOT NULL                                                       COMMENT '实例流水号',
    node_code     varchar(63)     NOT NULL                                                       COMMENT '节点编码',
    attempt       int             NOT NULL DEFAULT '0'                                           COMMENT '第几次执行',
    event         varchar(20)     NOT NULL                                                       COMMENT 'CLAIM/SUCCESS/FAIL/NOT_READY/TIMEOUT/INTERRUPT/RETRY_SCHEDULED/LEASE_RECLAIM/SKIP/RESET/CLEANUP/NODE_LOG',
    detail_json   json                     DEFAULT NULL                                          COMMENT '详情(异常栈摘要/参数快照)',
    log_text      text                                                                           COMMENT '过程日志内容(NODE_LOG 专用)',
    worker        varchar(63)              DEFAULT NULL                                          COMMENT '执行机器标识',
    -- 以上是业务字段

    sort          int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time   datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by     varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time   datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by     varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark        varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version       int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted       bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    KEY idx_instance_code_node_code_deleted (instance_code, node_code, deleted),
    KEY idx_instance_code_deleted (instance_code, deleted)
) ENGINE=InnoDB COMMENT = 'DAG 执行记录';

DROP TABLE IF EXISTS dag_instance;
CREATE TABLE dag_instance (
    id              bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    instance_code   varchar(63)     NOT NULL                                                       COMMENT '实例流水号(模块内生成)',
    trace_code      varchar(127)    NOT NULL DEFAULT ''                                            COMMENT '唯一跟踪编码(可运行期回填)',
    dag_code        varchar(63)     NOT NULL                                                       COMMENT '流程编码',
    dag_version     int             NOT NULL                                                       COMMENT '发起时锁定的版本',
    status          varchar(15)     NOT NULL DEFAULT 'RUNNING'                                     COMMENT 'RUNNING/SUCCESS/FAILED/STOPPED/TERMINATED',
    context_json    text                                                                           COMMENT '流程上下文(节点间传递的小 JSON)',
    biz_params_json text                                                                           COMMENT '发起参数',
    -- 以上是业务字段

    sort            int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time     datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by       varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time     datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by       varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark          varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version         int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted         bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    UNIQUE KEY uq_instance_code_deleted (instance_code, deleted),
    KEY idx_trace_code_deleted (trace_code, deleted),
    KEY idx_status_deleted (status, deleted)
) ENGINE=InnoDB COMMENT = 'DAG 流程实例';

DROP TABLE IF EXISTS dag_node;
CREATE TABLE dag_node (
    id           bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    dag_code     varchar(63)     NOT NULL                                                       COMMENT '流程编码',
    dag_version  int             NOT NULL                                                       COMMENT '版本号',
    node_code    varchar(63)     NOT NULL                                                       COMMENT '节点编码',
    node_name    varchar(127)    NOT NULL DEFAULT ''                                            COMMENT '节点名称',
    node_type    varchar(16)     NOT NULL DEFAULT 'NORMAL'                                      COMMENT '节点类型 NORMAL/START/END/BRANCH',
    handler      varchar(63)     NOT NULL DEFAULT ''                                            COMMENT 'NodeHandler 编码',
    timeout_ms   bigint          NOT NULL DEFAULT '0'                                           COMMENT '节点超时 ms，0=不限',
    max_retry    int             NOT NULL DEFAULT '0'                                           COMMENT '最大重试次数',
    interval_sec int             NOT NULL DEFAULT '30'                                          COMMENT '重试间隔秒',
    backoff      varchar(15)     NOT NULL DEFAULT 'FIXED'                                       COMMENT '退避策略 FIXED/EXPONENTIAL',
    params_json  text                                                                           COMMENT '节点参数 JSON',
    pos_x        int             NOT NULL DEFAULT '0'                                           COMMENT '画布坐标 X',
    pos_y        int             NOT NULL DEFAULT '0'                                           COMMENT '画布坐标 Y',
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
    UNIQUE KEY uq_dag_code_dag_version_node_code_deleted (dag_code, dag_version, node_code, deleted),
    KEY idx_dag_code_dag_version_deleted (dag_code, dag_version, deleted)
) ENGINE=InnoDB COMMENT = 'DAG 版本节点';

DROP TABLE IF EXISTS dag_node_instance;
CREATE TABLE dag_node_instance (
    id                bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    instance_code     varchar(63)     NOT NULL                                                       COMMENT '所属实例流水号',
    node_code         varchar(63)     NOT NULL                                                       COMMENT '节点编码',
    node_name         varchar(127)    NOT NULL DEFAULT ''                                            COMMENT '节点名称(版本快照)',
    status            varchar(15)     NOT NULL DEFAULT 'PENDING'                                     COMMENT 'PENDING/RUNNING/SUCCESS/FAILED/RETRYING/SKIPPED/MANUAL_STOPPED',
    attempt           int             NOT NULL DEFAULT '0'                                           COMMENT '已执行次数',
    handler           varchar(63)     NOT NULL DEFAULT ''                                            COMMENT 'NodeHandler 编码(版本快照)',
    max_retry         int             NOT NULL DEFAULT '0'                                           COMMENT '最大重试次数(版本快照,可改参覆盖)',
    interval_sec      int             NOT NULL DEFAULT '30'                                          COMMENT '重试间隔秒(版本快照)',
    backoff           varchar(15)     NOT NULL DEFAULT 'FIXED'                                       COMMENT '退避策略 FIXED/EXPONENTIAL',
    timeout_ms        bigint          NOT NULL DEFAULT '0'                                           COMMENT '节点超时 ms，0=不限(版本快照)',
    input_params_json text                                                                           COMMENT '节点输入参数(人工改参写入处)',
    output_json       text                                                                           COMMENT '节点输出',
    lease_owner       varchar(63)              DEFAULT NULL                                          COMMENT '领取者 instance标识:ip:port',
    lease_expire_time datetime                 DEFAULT NULL                                          COMMENT '租约到期时间(故障转移依据)',
    interrupt_flag    tinyint         NOT NULL DEFAULT '0'                                           COMMENT '中断标记(人工停止请求)',
    cleanup_flag      tinyint         NOT NULL DEFAULT '0'                                           COMMENT '重跑前需执行清理钩子',
    error_msg         varchar(1023)            DEFAULT NULL                                          COMMENT '异常摘要',
    next_retry_time   datetime                 DEFAULT NULL                                          COMMENT 'RETRYING 状态的提升时间',
    skip_reason       varchar(255)             DEFAULT NULL                                          COMMENT '跳过原因',
    stop_reason       varchar(255)             DEFAULT NULL                                          COMMENT '人工停止原因',
    -- 以上是业务字段

    sort              int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time       datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by         varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time       datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by         varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark            varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version           int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted           bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    UNIQUE KEY uq_instance_code_node_code_deleted (instance_code, node_code, deleted),
    KEY idx_status_deleted (status, deleted),
    KEY idx_status_next_retry_time (status, next_retry_time)
) ENGINE=InnoDB COMMENT = 'DAG 节点实例';

DROP TABLE IF EXISTS dag_process;
CREATE TABLE dag_process (
    id          bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    dag_code    varchar(63)     NOT NULL                                                       COMMENT '流程编码',
    dag_name    varchar(127)    NOT NULL DEFAULT ''                                            COMMENT '流程名称',
    -- 以上是业务字段

    sort        int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark      varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version     int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted     bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    UNIQUE KEY uq_dag_code_deleted (dag_code, deleted)
) ENGINE=InnoDB COMMENT = 'DAG 流程主表';

DROP TABLE IF EXISTS dag_process_version;
CREATE TABLE dag_process_version (
    id          bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    dag_code    varchar(63)     NOT NULL                                                       COMMENT '流程编码',
    dag_version int             NOT NULL DEFAULT '0'                                           COMMENT '版本号，首发草稿即 v1，发布仅翻转状态',
    status      varchar(15)     NOT NULL DEFAULT 'DRAFT'                                       COMMENT 'DRAFT/PUBLISHED',
    -- 以上是业务字段

    sort        int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark      varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version     int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted     bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    UNIQUE KEY uq_dag_code_dag_version_deleted (dag_code, dag_version, deleted),
    KEY idx_status_deleted (status, deleted)
) ENGINE=InnoDB COMMENT = 'DAG 流程版本表';
```

**存量库升级 DDL 迁移**（新建库直接用最新表定义，无需执行）：

```sql
ALTER TABLE dag_execution_log MODIFY detail_json JSON;
ALTER TABLE dag_execution_log ADD COLUMN log_text TEXT COMMENT '过程日志内容(NODE_LOG 专用)';
```

迁移前需校验存量 `detail_json` 均为合法 JSON（现存写入方均为 toJson 产出或 null）；另执行 `ALTER TABLE dag_node ADD COLUMN node_type varchar(16) NOT NULL DEFAULT 'NORMAL' COMMENT '节点类型 NORMAL/START/END/BRANCH';` 补齐节点类型列。旧 dag_definition 表已废弃，由 dag_process/dag_process_version 替代（存量数据需按流程/版本拆分迁移）。

**演示数据**：演示流程 SQL 未随工程提供（历史 dag_demo.sql 已不在 micro-dag 仓库），如需演示场景可开启 `dag.demo-enabled=true` 使用 6 个演示 handler 自行编排（最小链路、条件边、分支、并行汇聚、失败重试、定时器等待、人工干预改参重跑等场景均可覆盖）。

## 实现 NodeHandler

业务节点通过实现 `com.wkclz.micro.dag.api.NodeHandler` SPI 并注册为 Spring Bean 接入编排。节点分类保留值仅 SYSTEM/DEMO：业务节点返回自定义分类名（支持中文），返回空串归【默认分类】，仅用于设计器展示与筛选，不参与运行逻辑。

完整可复制示例：

```java
@Component
public class DataFetchHandler implements NodeHandler {

    @Override
    public String nodeCode() {
        return "fetch";
    }

    @Override
    public String nodeName() {
        return "数据拉取";
    }

    @Override
    public NodeResult execute(NodeContext ctx) throws Exception {
        Map<String, Object> params = ctx.inputParams();
        // 长任务应周期性检查协作式中断，命中后引擎将节点置为 MANUAL_STOPPED
        ctx.checkInterrupted();
        ctx.log("开始拉取数据, batch=" + params.get("batch"));
        // 前置未满足：return NodeResult.notReady(Map.of("msg", "上游数据未落库"));
        // ... 业务执行 ...
        // traceCode 非空时回填 dag_instance.trace_code（仅当实例跟踪编码为空时写入）
        return NodeResult.ok(Map.of("rows", 100)).withTraceCode("TRC-20261120-0001");
    }

    @Override
    public void cleanup(NodeContext ctx) {
        // 重跑前清理钩子：清除该节点历史写入的数据，避免重跑产生重复副作用
    }
}
```

### 方法契约

| 方法 | 说明 |
|------|------|
| nodeCode() | 节点编码，全局唯一，与定义中节点的 handler 字段对应 |
| nodeName() | 节点名称（设计器展示用），缺省取 nodeCode |
| category() | 节点分类：保留值仅 SYSTEM（永久生效）/ DEMO（受 `dag.demo-enabled` 限制）；业务节点返回自定义分类名（支持中文），空串归【默认分类】，仅用于设计器展示与筛选，不参与运行逻辑 |
| execute(ctx) | 执行节点业务；返回 `NodeResult` 显式区分成功与失败 |
| cleanup(ctx) | 重跑前清理钩子 |
| paramSchema() | 节点参数定义，缺省无参数（见下节） |

### 显式失败与未就绪语义（NodeResult）

- `NodeResult.ok()` / `NodeResult.ok(output)`：成功，output 写入节点实例的 output_json，供下游 `${out.<nodeCode>.*}` 引用
- `NodeResult.fail()` / `NodeResult.fail(output)`：显式失败，派发 FAIL 事件；output 仍写入 output_json（RETRYING/FAILED 状态均写），当 output 中含 String 类型的 `msg` 键时，该值作为失败消息展示
- `NodeResult.notReady()` / `NodeResult.notReady(output)`：未就绪（节点已执行但前置条件未满足），派发 NOT_READY 事件并复用失败重试链路（RETRYING + FIXED/EXPONENTIAL 退避，attempt 耗尽转 FAILED）；output 含 String 类型的 `msg` 键时作为未就绪原因写入 error_msg
- `withTraceCode(traceCode)`：回填实例唯一跟踪编码（幂等，仅当实例 trace_code 为空时写入）
- handler 抛出异常与返回 fail 等价：进入重试/失败判定，异常摘要写入 error_msg

### 清理钩子（cleanup）触发条件

仅当重跑目标节点发生过执行（attempt > 0）时，引擎置 cleanup_flag=1，并在重新执行前先调用 `handler.cleanup(ctx)`；首次执行（attempt = 0）不触发。适用于幂等清理历史写入的数据（如删除上次生成的文件、回滚已提交的外部单据）。

### 协作式中断（checkInterrupted）

人工中断（interrupt/terminate）只置 interrupt_flag 标记并经 Redis 广播，不会强杀线程；handler 在长任务循环中周期性调用 `ctx.checkInterrupted()`，命中后抛出 InterruptedException，由引擎转为 MANUAL_STOPPED。未设置检查点的短任务在执行完当前次后自然停止。

### 过程日志（ctx.log）

`ctx.log(message)` 将过程日志写入线程安全的内存缓冲，由 worker 按 `dag.log.flush-interval-ms` 定时落库为 NODE_LOG 事件（独立字段 log_text）；节点到达终态时 finally 兜底 flush 一次。缓冲上限 `dag.log.max-chars`（默认 8000 字符），超出后丢弃后续内容并补 `...[truncated]` 截断标记。

## paramSchema 参数定义

`NodeHandler.paramSchema()` 声明节点参数定义（`NodeParamDef`），随 `/handler/list` 下发给设计器渲染参数表单（表单/JSON 双模式），并在保存与发布时参与校验：

```java
@Override
public List<NodeParamDef> paramSchema() {
    return List.of(
        NodeParamDef.of("batch", "批次号", NodeParamType.TEXT).required().placeholder("如 20261120"),
        NodeParamDef.of("rows", "拉取行数", NodeParamType.NUMBER).range(1L, 10000L).defaultValue("100"),
        NodeParamDef.of("mode", "拉取模式", NodeParamType.SELECT)
            .options(new NodeParamDef.Option("FULL", "全量"), new NodeParamDef.Option("INCR", "增量")),
        NodeParamDef.of("cron", "定时表达式", NodeParamType.CRON).requiredWhen("mode", "FULL")
    );
}
```

**NodeParamDef 字段与链式 API**：

| 字段 | 链式方法 | 说明 |
|------|---------|------|
| key / label / type | of(key, label, type) | 参数键（params 中的 key）、表单中文名、控件类型 |
| required | required() | 必填 |
| requiredWhenKey / requiredWhenValue | requiredWhen(key, value) | 条件必填：params[key] == value 时必填 |
| defaultValue | defaultValue(v) | 默认值（前端表单空值时填充展示，落库为该值） |
| min / max | range(min, max) | NUMBER 范围 |
| options | options(Option...) | SELECT 选项（value 落库，label 展示） |
| placeholder / help | placeholder(v) / help(v) | 输入提示与说明 |

**控件类型（NodeParamType）**：`TEXT` / `NUMBER` / `BOOLEAN` / `SELECT` / `DATETIME` / `CRON` / `KEY_VALUE` / `JSON`。

**校验行为**：DagValidator 在保存与发布时按定义校验（必填/条件必填/NUMBER 范围/CRON 可解析/DATETIME/SELECT 选项/KEY_VALUE 结构）；params 中 schema 未声明的自由键不拦截，可自由扩展。

## 配置项（dag.*）

| 配置 | 默认值 | 说明 |
|---|---|---|
| dag.enabled | true | 引擎开关（调度器/Worker/监听器），false 时仅 REST 可用 |
| dag.scheduler.interval-ms | 5000 | 轮询兜底间隔 |
| dag.scheduler.batch-size | 20 | 单轮单实例最多领取任务数 |
| dag.worker.threads | CPU*2 | 执行线程池大小 |
| dag.lease.fixed-ms | 120000 | 租约兜底时长 |
| dag.channel | auto | auto=事件唤醒+轮询兜底 / db=仅轮询 / pubsub=仅事件 |
| dag.demo-enabled | false | demo handler 注册开关（见下） |
| dag.trigger.enabled | true | START 节点时间驱动触发器开关 |
| dag.trigger.fallback-interval-ms | 300000 | 事件丢失时的低频兜底校对间隔，<=0 禁用（纯事件驱动） |
| dag.log.max-chars | 8000 | 单节点过程日志缓冲上限（字符数），超出丢弃并标记截断 |
| dag.log.flush-interval-ms | 3000 | 过程日志定时落库间隔 |

## 内置 Handler

### 系统 Handler（SYSTEM，永久生效）

`handler/system` 包内置 4 个系统 handler，无条件注册（不受 `dag.demo-enabled` 影响），category=SYSTEM。START/END/BRANCH 节点统一走 worker 执行链路；存量流程版本（特殊节点无 handler）由调度器领取后直达成功兼容。

| nodeCode | 名称 | 说明 | 入参 | 输出 |
|---|---|---|---|---|
| system-start | 系统-开始节点 | 透传入参供下游 `${out.<node>.*}` 引用；支持时间驱动；参数定义 triggerType/cron/triggerParams | 节点 params | 入参透传 |
| system-end | 系统-结束节点 | 直接成功 | 任意 | `{}` |
| system-branch | 系统-分支节点 | 出边条件求值明细（launch 时 branches 快照进 inputParams；下游就绪判断逻辑不变） | branches（toCode→whenExpr，launch 自动写入） | `{branches: {toCode: bool}, selected: [toCode]}` |
| system-timer | 系统-定时器 | 等待到点后成功（分片 sleep + 协作式中断），全局定时器节点无需业务实现；触发前校验直接上游完成状态（SUCCESS/SKIPPED 视为完成，存在未完成置失败等人工干预，launch 时 upstreams 快照进 inputParams）；参数定义 时/分/秒延时与 cron，总延时上限 24h，target 取两者较晚者 | delayHours（0~24）/ delayMinutes（0~59）/ delaySeconds（0~59）/ cron（Spring 6 域，等待到下一个触发点）/ upstreams（launch 自动写入，实例参数不可覆盖） | `{waitedMs, targetTime}` |

#### 开始节点时间驱动

START 节点 params 配置触发方式（缺省 MANUAL 手动发起）：

```json
{"triggerType": "TIMER", "cron": "0 0 2 * * *", "triggerParams": {"bizKey": "value"}}
```

- `DagTriggerScheduler` 事件驱动精确调度：启动全量加载 PUBLISHED 定义（内存触发状态 dagCode → cron/nextFire/triggerParams），单线程 executor（daemon）按槽位 nextFire 调度 one-shot 任务到点自动发起实例（毫秒级误差）
- 发布刷新：publish 成功广播 TRIGGER_REFRESH（DagRedisPublisher → DagTriggerRefreshListener），refresh(dagCode) 取消旧调度并重建该流程触发状态（空 dagCode 全量重建）；`dag.trigger.fallback-interval-ms` 低频校对兜底事件丢失（版本差异逐个 refresh + 调度任务缺失/已结束且 nextFire 已到时重排）
- 幂等：traceCode = `TIMER-{dagCode}-v{version}-{槽位时间}`，同一触发点仅发起一个实例；Redis 锁防集群竞争
- 语义：触发后以原槽位时间推进 nextFire=cron.next(槽位时间)（launch 成功/幂等跳过/锁竞争跳过/失败均推进）；停机期间错过的历史槽位不补触发，从当前时间重新起算；触发状态内存态，重启自动重建
- `dag.enabled=false` 或 `dag.trigger.enabled=false` 时触发器不运行（init 不注册调度，refresh 与兜底均跳过），手动发起不受影响
- 校验：triggerType=TIMER 时 cron 必填且可解析（DagValidator）

### Demo Handler（DEMO，可选）

`handler/demo` 包内置 6 个演示 handler（category=DEMO），`dag.demo-enabled=true` 时注册到设计器 handler 列表，默认关闭不注册（业务接入时不注册 demo 节点）。

| nodeCode | 名称 | 入参 | 输出 |
|---|---|---|---|
| demo-log-print | 演示-日志打印 | 任意 | `{echo: 入参}` |
| demo-delay | 演示-延时 | ms（默认 1000，上限 300000） | `{sleptMs}`；演示协作式中断 |
| demo-transform | 演示-数据转换 | 任意 | 入参合并 + `processedAt` |
| demo-http-call | 演示-HTTP调用 | url（必填）、method、headers、body | `{status, body}`（body 截断 2000 字符） |
| demo-script-exec | 演示-JS脚本 | script（定义 `handle(input)`）、input（缺省为全部入参） | handle 返回对象原样输出，标量包装为 `{result}` |
| demo-fail | 演示-可控失败 | failTimes（前 N 次失败，缺省 0）、msg（缺省 simulated failure） | 前 N 次 `{attempt, msg}` 失败进入 RETRYING，之后 `{attempt, msg: success}` 成功并回填 trace_code；演示显式失败、过程日志与 trace 回填 |

全部 demo handler 均上报过程日志（ctx.log → NODE_LOG），实例监控执行记录时间线可查看正常执行的过程日志。

GraalJS 依赖为 optional，classpath 缺失时 `demo-script-exec` 自动跳过注册；GraalJS 版本须与运行 JDK 匹配（23.x 不兼容 JDK 25）。

## API 一览（前缀 /micro-dag，详见 rest/Route.java）

流程 page/create · 版本 create/update/publish/detail/list · handler/list · expression/preview ·
实例 launch/page/detail/terminate/rerun-from（body 可选 instanceParamsJson，非空时同步 bizParamsJson 与 contextJson） ·
节点 detail/interrupt/params/skip/reset/rerun（body 可选 inputParamsJson，非空时重设节点参数）

## 前端接入

前端为独立工程 `sh-dag-ui`（Vue 3 + Vite + Element Plus + AntV X6 + Monaco Editor，appCode=dag），通过 `/handler/list`、流程/版本与实例 REST 接口与后端交互，可独立部署或并入管理端。

| 页面/组件 | 说明 |
|------|------|
| DagProcessList | 流程分页列表（一条流程一条记录：聚合状态 编辑中/已发布、最新版本列；查询/新建/设计/历史版本；无草稿时以最新已发布版本为底稿打开设计器，保存/发布/关闭按钮位于设计器弹窗 footer，带 loading 与互斥禁用防双击——保存/发布进行中关闭按钮禁用，后端另有乐观锁兜底） |
| DagDesigner | 纯设计器（左信息栏[编码/必填名称] / 左 handler 面板 / 中画布[左右/上下布局悬浮按钮] / 右属性面板），保存/发布/关闭按钮位于设计器弹窗底部 |
| VersionHistoryDialog | 版本历史弹窗：流程全部版本列表（草稿显示「草稿」、发布版本显示 vN），「查看」打开全屏只读画布回看历史版本 |
| DagGraph | X6 画布封装：节点左右端口磁吸连线（仅 out→in）、拖动坐标实时回写、拖入与连线均为增量操作；readonly 模式节点保持类型配色，执行状态经右上角标圆点 + 第二行中文状态文字呈现，监控态独立第三行展示最后一次执行耗时（XhXmXsXms 格式） |
| NodeParamsEditor / ParamsKeyValue / ExpressionEditor | 按 paramSchema 渲染参数表单（表单/JSON 双模式）、KEY_VALUE 编辑器、分支表达式编辑器 |
| DagInstanceList | 实例分页列表（查询/发起/详情/终止），状态中文展示，不做定时刷新（关闭详情弹窗后刷新） |
| DagInstanceDetail | 实例详情（全屏 dialog 内嵌组件，支持 instanceCode prop + route query 兜底）：自动刷新间隔可选 5/10/30/60s（默认 5s，实例到终态自动停止轮询），节点七态色板着色 + 画布状态图例，点击节点经气泡展示概要（含耗时行）与干预操作（中断/跳过/重置/重跑），执行记录时间线由气泡入口打开 NodeDetailDrawer 查看 |
| NodeDetailDrawer | 执行记录时间线弹窗（事件枚举中文展示） |

接入方式：将 sh-dag-ui 构建产物按独立应用部署，或复制 `src/views/dag` 与 `src/api` 目录下的组件/接口封装到现有管理端工程，菜单指向流程列表与实例列表页面即可。组件按目录组织：designer/（设计器与属性面板）、monitor/（实例列表/详情/执行记录）、history/（版本历史）。
