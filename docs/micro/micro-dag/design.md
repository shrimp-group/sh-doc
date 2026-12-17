# 设计思路

micro-dag 是嵌入式轻量分布式 DAG 编排引擎，核心设计理念：**定义静态化、调度对等化、状态推进幂等化**。流程版本（节点 + 边 + 参数）静态存储并版本化发布，实例发起时快照为节点实例集合；调度不依赖中心节点，多宿主实例对等竞争领取任务；全部状态迁移汇合于数据库 CAS 更新，天然幂等，事件与轮询只是两种"触发时机"，不是两套状态逻辑。

## 整体架构

引擎随宿主应用启动（`DagAutoConfig` 自动装配，无独立 server），由流程与版本服务、调度、执行、推进引擎、人工干预五个运行组件与两个调度旁路（时间驱动触发器、过程日志 flusher）构成。MySQL 是唯一事实源，Redis Pub/Sub 仅作加速通道（唤醒、中断与触发器刷新广播）。

```mermaid
flowchart TB
    subgraph HOST["宿主应用（嵌入式）"]
        DEF["DagProcessService / DagProcessVersionService<br/>流程新建/分页聚合 · 版本 createDraft/updateDraft/publish"]
        VAL["DagValidator + DagReadyCalculator<br/>结构校验 / 就绪与级联跳过计算（纯函数）"]
        SCH["DagScheduler<br/>scan：就绪判定 + casClaim 唯一领取入口"]
        WRK["DagWorkerExecutor<br/>双线程池执行 handler<br/>租约续期 / 超时 / 过程日志 flusher"]
        ENG["DagEngineService<br/>onSuccess/onFailure/onInterrupted → advance"]
        INT["DagInterventionService<br/>中断/改参/跳过/重置/重跑/终止"]
        TRG["DagTriggerScheduler<br/>START 节点 cron 时间驱动"]
    end
    DB[("MySQL<br/>dag_process / dag_process_version / dag_node / dag_edge<br/>dag_instance / dag_node_instance / dag_execution_log")]
    RD[("Redis Pub/Sub<br/>sh:micro:dag:wakeup / sh:micro:dag:interrupt<br/>sh:micro:dag:trigger-refresh")]
    DEF --> DB
    SCH --> DB
    WRK --> DB
    ENG --> DB
    INT --> DB
    ENG -->|"完成事件唤醒"| RD
    RD -->|"唤醒 scan"| SCH
    INT -->|"中断广播"| RD
    DEF -->|"发布广播刷新"| RD
    RD -->|"重建触发状态"| TRG
    TRG -->|"到点 launch"| ENG
```

各组件职责：

| 组件 | 职责 |
|------|------|
| DagProcessService | 流程域：新建流程（主表插行 + 创建首发草稿 v1）、流程分页（按 dagCode 聚合版本状态 EDITING/PUBLISHED 与 draftId/latestVersion/latestPublishedId） |
| DagProcessVersionService | 版本域：load（运行时装配共用入口）、createDraft/updateDraft/publish/detail/versionList |
| DagScheduler | 调度循环（`@Scheduled` 轮询兜底 + `wakeUp()` 事件唤醒），单轮执行 promoteRetrying → 租约回收 → 逐 RUNNING 实例就绪计算 → batchSize 限流 CAS 领取 → 提交 worker。`scan()` 方法 `synchronized` 串行，CAS 领取是任务执行的唯一入口，防重复执行 |
| DagWorkerExecutor | 节点执行器，双线程池设计：`dag-worker` 池跑 handler，`dag-supervisor` 监督线程只做等待与结果派发（租约续期在独立的单线程 `dag-lease` 池），避免"等待者占满工作线程"饿死。负责租约续期、超时控制、中断协作、traceCode 回填、结果六路派发（成功/显式失败/未就绪/超时/中断/异常失败） |
| DagEngineService | 推进引擎，节点成功/失败/中断回调落库（`mustRunning` 防重投递）→ 级联跳过 → 实例终态判定 → Redis 唤醒调度 |
| DagReadyCalculator | 就绪计算、级联跳过计算、实例终态计算的纯函数集合，无状态，调度与推进两侧共用同一套判定逻辑 |
| DagExpressionEvaluator | 自研分支表达式引擎，递归下降文法，无第三方依赖 |
| DagRetryCalculator | 重试间隔计算：FIXED 固定，EXPONENTIAL 第 n 次 = intervalSec × 2^(n-1)（封顶 2^20 防溢出） |
| DagValidator | 定义校验器，返回问题清单（面向设计器展示）不抛异常；发布时由版本服务转为校验失败 |
| DagInterventionService | 人工干预治理：interrupt / params / skip / reset / rerun / rerun-from / terminate |
| DagTriggerScheduler | START 节点时间驱动触发器，事件驱动精确调度：启动全量加载 PUBLISHED 定义，单线程 executor 按槽位 nextFire 注册 one-shot 任务到点 launch；发布广播 TRIGGER_REFRESH 即时重建触发状态，fallback 低频校对兜底事件丢失 |
| DagRedisPublisher / DagWakeupListener / DagInterruptListener | Redis 广播收发：完成事件唤醒调度、跨机中断请求（payload = `instanceCode:nodeCode`） |

## 数据模型

七张 `dag_` 前缀表，均继承 BaseEntity（`version` 乐观锁、`deleted` 逻辑删除、`create_by`/`update_by` 自动填充）：

| 实体 | 表名 | 关键字段 |
|------|------|----------|
| DagProcess | dag_process | dagCode（唯一）、dagName（名称唯一持有于主表，历史版本显示当前名称） |
| DagProcessVersion | dag_process_version | dagCode + dagVersion（首发草稿即 v1，后续草稿 = 最后已发布版本 + 1，发布仅翻转状态并重挂节点/边）、status（DRAFT/PUBLISHED） |
| DagNode | dag_node | dagCode + dagVersion、nodeCode、nodeType（NORMAL/START/END/BRANCH）、handler、timeoutMs、maxRetry、intervalSec、backoff、paramsJson、posX/posY（画布坐标） |
| DagEdge | dag_edge | dagCode + dagVersion、edgeCode、fromCode → toCode、type（NORMAL/CONDITION）、whenExpr（条件表达式） |
| DagInstance | dag_instance | instanceCode（模块内生成）、traceCode（唯一跟踪编码，可运行期回填）、dagCode + dagVersion（发起时锁定版本）、status（RUNNING/SUCCESS/FAILED/STOPPED/TERMINATED）、contextJson（流程上下文）、bizParamsJson（发起参数） |
| DagNodeInstance | dag_node_instance | instanceCode + nodeCode、status（七态）、attempt、handler / maxRetry / intervalSec / backoff / timeoutMs（定义快照，可改参覆盖）、inputParamsJson（人工改参写入处）、outputJson、leaseOwner、leaseExpireTime（故障转移依据）、interruptFlag、cleanupFlag、errorMsg、nextRetryTime、skipReason、stopReason |
| DagExecutionLog | dag_execution_log | instanceCode + nodeCode + attempt、event（执行事件枚举）、detailJson（异常栈摘要/参数快照）、logText（NODE_LOG 过程日志专用字段）、worker（执行机器标识） |

要点：

- **流程与版本两级**：同一 dagCode 的名称唯一持有于 dag_process 主表；dag_process_version 按版本组织节点与边，唯一索引 uk_code_version 保证同一流程至多一个编辑中草稿（并发创建由 DuplicateKeyException 拦截）；实例发起时锁定 PUBLISHED 最大版本，运行期不受后续发布影响。
- **节点实例是定义快照**：重试策略、超时等执行属性发起时从定义拷入节点实例，人工改参（`/node/params`）直接修改节点实例的 inputParamsJson，重跑时生效。
- **traceCode 唯一**：launch 时应用层查重校验（重复即拒绝），保证定时触发等场景以 traceCode 为幂等键；节点执行结果也可携带 traceCode 回填实例（仅当实例 traceCode 为空时生效）。
- **执行记录是节点审计流**：每次状态迁移、干预操作、过程日志均写一条执行记录（attempt 维度），实例详情时间线由此渲染。

## 节点状态机

节点实例七态（`NodeStatus`），终态四态：SUCCESS / FAILED / SKIPPED / MANUAL_STOPPED；SKIPPED 与 SUCCESS 同视为"满足下游依赖"（`satisfiesDownstream()`）。

```mermaid
stateDiagram-v2
    [*] --> PENDING: launch 创建节点实例
    PENDING --> RUNNING: casClaim 领取(version 乐观锁)
    PENDING --> SKIPPED: 级联跳过 / 人工跳过
    RUNNING --> SUCCESS: onSuccess
    RUNNING --> FAILED: onFailure(attempt > maxRetry)
    RUNNING --> RETRYING: onFailure(attempt <= maxRetry)
    RUNNING --> MANUAL_STOPPED: 协作式中断
    RUNNING --> PENDING: 租约过期回收(attempt <= maxRetry)
    RETRYING --> PENDING: next_retry_time 到期提升
    FAILED --> PENDING: 人工重置 / 重跑
    SKIPPED --> PENDING: 人工重置 / 重跑
    MANUAL_STOPPED --> PENDING: 人工重置 / 重跑
    SUCCESS --> PENDING: 人工重置 / 重跑
```

关键迁移与触发事件：

| 迁移 | 触发方 | 执行记录事件 |
|------|--------|--------------|
| PENDING → RUNNING | DagScheduler.casClaim（version 乐观锁 + status 前置校验双保险，attempt+1） | CLAIM |
| RUNNING → SUCCESS | DagEngineService.onSuccess | SUCCESS |
| RUNNING → RETRYING | onFailure 且 attempt ≤ maxRetry，写 nextRetryTime | RETRY_SCHEDULED |
| RUNNING → FAILED | onFailure 且 attempt 耗尽；或租约回收时 attempt 耗尽（errorMsg=租约过期回收，重试次数已耗尽） | FAIL / TIMEOUT / LEASE_RECLAIM |
| RUNNING → MANUAL_STOPPED | 协作式中断命中（中断标记 + cancel） | INTERRUPT |
| RUNNING → PENDING | 租约过期回收（lease_expire_time < now）且 attempt ≤ maxRetry，重派 | LEASE_RECLAIM |
| RETRYING → PENDING | 调度提升（next_retry_time ≤ now） | — |
| PENDING → SKIPPED | 级联跳过（skipReason=上游分支条件不满足）或人工跳过 | SKIP |

实例状态（`InstanceStatus` 五态）由全部节点状态推导：存在 FAILED / MANUAL_STOPPED 且无在途节点（RUNNING/RETRYING）时实例 FAILED（下游 PENDING 节点保持等待，可重跑恢复）；无失败且全部节点终态时 SUCCESS；TERMINATED 由人工终止接口设置。

## 调度时序

一次完整的"发起 → 执行 → 推进下游"过程如下（轮询兜底通道与事件唤醒通道最终汇入同一个 `scan()`）：

```mermaid
sequenceDiagram
    participant C as 调用方 / 触发器
    participant ENG as DagEngineService
    participant DB as MySQL(事实源)
    participant R as Redis Pub/Sub
    participant S as DagScheduler
    participant W as DagWorkerExecutor

    C->>ENG: launch(dagCode + 参数 + traceCode)
    ENG->>DB: 写实例 + 全部 PENDING 节点实例
    ENG->>R: wakeUp 广播
    R->>S: 事件唤醒（轮询兜底亦可触发）

    loop 每轮 scan(synchronized 串行)
        S->>DB: promoteRetrying(到期 RETRYING 提升 PENDING)
        S->>DB: reclaimExpiredLease(租约过期回收)
        S->>S: 逐 RUNNING 实例 readyNodes 就绪判定
        S->>DB: casClaim(version 乐观锁, attempt+1, 写租约)
        S->>W: submit(节点实例 + 实例)
    end

    W->>W: cleanup 钩子(如置位) → handler.execute(ctx)
    W->>DB: renewLease 周期续期(leaseMs/3)
    W->>ENG: onSuccess / onFailure / onInterrupted
    ENG->>DB: 节点终态落库(mustRunning 防重投递)
    ENG->>ENG: advance: cascadeSkips → 实例终态判定
    ENG->>R: wakeUp → 下游节点进入下一轮 scan
```

## 核心机制详解

### 双通道状态推进

状态推进有两条触发通道，但只有一套落库逻辑：

- **事件通道**：节点完成回调（onSuccess/onFailure/onInterrupted）在事务内落库后，直接执行 `advance()` 计算级联跳过与实例终态，再经 Redis 广播唤醒调度器领取下游——跨实例场景下由持锁实例各自响应。
- **轮询通道**：`DagScheduler.tick()` 按 `dag.scheduler.interval-ms`（默认 5000ms）兜底扫描，覆盖事件丢失、进程重启等场景。

两通道汇合于数据库 CAS：`casClaim` 要求 `status='PENDING' AND version=#{version}` 双保险，回调落库要求 `mustRunning`（非 RUNNING 的重复回调直接忽略）。事件重复投递、双通道并发扫描都不会产生重复执行或状态错乱，天然幂等。`dag.channel` 可降级：`db`=仅轮询（不注册 Redis 监听），`pubsub`=仅事件（不推荐，无兜底），`auto`=双通道（默认）。

实例发起同样复用事件通道：launch 事务提交后经 `afterCommit` 回调广播 wakeUp，首节点秒级领取，不必等下一个轮询周期（发布失败仅告警，由轮询兜底）。

### 租约与故障转移

每个 RUNNING 节点实例持有租约（leaseOwner + leaseExpireTime）：

- **租约时长**：无超时节点用 `dag.lease.fixed-ms`（默认 120s）；有超时节点取 `max(fixedMs, timeoutMs + 30s)`，保证租约恒覆盖超时窗口——超时由 worker 侧 `Future.get` 强制，避免超时瞬间与故障转移重派撞车。
- **续期**：监督线程按 `leaseMs / 3` 周期调用 `renewLease`（带 leaseOwner 条件更新），长任务持续保活。
- **故障转移**：持有节点执行的实例宕机后租约到期，调度扫描发现 `RUNNING AND lease_expire_time < now` 即回收并记 LEASE_RECLAIM 事件：attempt ≤ maxRetry 时重置 PENDING 重派（消耗重试次数），attempt 耗尽则置 FAILED（errorMsg=租约过期回收，重试次数已耗尽），等待人工干预。工作线程无法被强杀，宕机实例重启后由租约自然对齐，无孤儿任务。

### 失败重试

失败回调（FAIL/TIMEOUT/异常）统一进入 `onFailure`：attempt ≤ maxRetry 时置 RETRYING 并计算 nextRetryTime（FIXED 固定间隔；EXPONENTIAL 按 `intervalSec × 2^(attempt-1)` 指数退避，封顶 2^20），到期由 `promoteRetrying` 批量提升回 PENDING 重新走领取流程；attempt 耗尽则置 FAILED。重试语义对超时、异常、显式失败一视同仁，失败消息与输出（如有）随事件落执行记录。

### 分支与级联跳过

- **就绪判定**：节点 PENDING 且全部入边的上游满足下游依赖（SUCCESS 或 SKIPPED），且来自 SUCCESS 上游的 CONDITION 边求值为 true（SKIPPED 上游的条件边视为不满足）。
- **表达式引擎**：语法为 `${ctx.key}` / `${out.<nodeCode>.key}` 占位符 + `== != > >= < <=` + `and or` + 括号 + 字符串/数字/true/false/null 字面量。数值优先比较（两边均可转数字按数值，否则按字典序），单值表达式按真值求值。设计器提供 `/expression/preview` 预览接口。
- **级联跳过**：节点全部入边均"确定性不满足"时置 SKIPPED 并向下游传播。确定性不满足仅两类：SUCCESS 上游的条件边求值 false、上游链式 SKIPPED。上游 FAILED / MANUAL_STOPPED 与 PENDING / RUNNING / RETRYING 同属**未定状态**，不参与跳过判定——下游保持 PENDING 等待人工恢复（重跑/重置后继续推进），避免把"还没执行"或"执行失败"误判为"不会执行"。起始节点永不跳过。
- **失败等待与跳过补救**：节点 FAILED / MANUAL_STOPPED 后下游保持 PENDING 等待，实例在无在途节点（RUNNING/RETRYING）时置 FAILED；人工 rerun / rerun-from 恢复后下游继续推进。人工 skip 非运行态节点时，下游闭包内凭级联原因（上游分支条件不满足）识别被连锁 SKIPPED 的节点重置 PENDING 重新调度（跳过视为上游满足，下游继续执行），FAILED 实例回 RUNNING；人工跳过的下游节点不受影响。
- **分支明细**：BRANCH 节点经 system-branch 执行时对全部出边求值并输出 `{branches: {toCode: bool}, selected: [...]}` 明细；launch 时出边条件已快照进节点入参（branches 最后合并，实例参数不可覆盖分支系统键），实例详情可直接展示。

### 节点分类与系统 handler

`NodeCategory` 决定 handler 生效方式，保留值仅 SYSTEM / DEMO：

| 分类 | 生效方式 |
|------|----------|
| SYSTEM | `handler/system` 包内置 4 个系统 handler（system-start / system-end / system-branch / system-timer），无条件注册，永久生效 |
| DEMO | `handler/demo` 包内置 6 个演示 handler，`dag.demo-enabled=true` 时才注册（默认关闭）；GraalJS 为 optional 依赖，classpath 缺失时 demo-script-exec 自动跳过注册 |

业务方实现的 handler 返回自定义分类名（支持中文，空串归【默认分类】），分类仅用于设计器展示与筛选，不参与运行逻辑。

设计约束：`NodeHandlerRegistry` 收集容器内全部 handler 并按 nodeCode 索引，重复编码启动即失败；`SystemHandler` 枚举限定系统 handler 与 nodeType 的搭配（system-timer 仅限 NORMAL 节点），由 DagValidator 校验。START/END/BRANCH 统一走 worker 执行链路；**存量兼容**：特殊节点且 handler 为空时（历史版本），调度器领取后直达成功（passthrough），由引擎级联推进下游。

### 重跑清理钩子

重跑（rerun / rerun-from / reset 后再执行）意味着同一 traceCode 下节点将被二次执行，可能产生重复副作用。机制：人工重跑目标节点 attempt > 0 时置 `cleanup_flag=1`，执行器在调用 `handler.execute` 之前先调用 `NodeHandler.cleanup(ctx)` 清理历史数据，并记 CLEANUP 事件、复位标记。handler 按需实现（默认空实现），长任务应在 execute 内周期调用 `ctx.checkInterrupted()` 支持协作式中断。

### 显式失败与未就绪语义

handler 通过返回值显式区分成功、失败与未就绪，而非依赖异常：

```java
return NodeResult.ok(Map.of("rows", 100)).withTraceCode("TRC-xxx"); // 成功，output 写 output_json
return NodeResult.fail(Map.of("msg", "上游数据为空"));               // 显式失败，派发 FAIL 事件
return NodeResult.notReady(Map.of("msg", "上游数据未落库"));         // 前置未满足，派发 NOT_READY 事件
```

- `fail(output)` 的 output 仍写入 output_json（RETRYING / FAILED 状态均保留），便于失败排查；
- output 含 String 类型的 `msg` 键时作为失败消息展示，否则使用缺省文案；
- `notReady(output)` 表示"节点已执行但前置条件未满足"：派发 NOT_READY 事件并复用失败重试链路（RETRYING + FIXED/EXPONENTIAL 退避），attempt 耗尽转 FAILED；output 含 String 类型的 `msg` 键时作为未就绪原因写入 error_msg，output 仍写入 output_json；
- 未捕获异常由监督线程捕获，取栈摘要（1000 字符）派发 FAIL；超时派发 TIMEOUT；中断标记命中派发 INTERRUPT。

### 过程日志上报

handler 内调用 `ctx.log(message)` 上报过程日志，采用"内存缓冲 + 异步落库"设计，避免日志写库拖慢执行线程：

- **缓冲**：NodeContext 内线程安全 StringBuilder 缓冲，累计字符超 `dag.log.max-chars`（默认 8000）后丢弃后续内容并置 truncated 标志；
- **落库**：DagWorkerExecutor 内置单线程 flusher（`dag-log-flusher`，与租约续期线程池隔离，DB 慢不拖累续期）按 `dag.log.flush-interval-ms`（默认 3000ms）扫描本机运行中任务的缓冲，`drainLog()` 原子取走后写 NODE_LOG 事件记录（内容存 logText 独立字段）；落库异常在 flush 内部消化（log.error 显形），防止 scheduleAtFixedRate 任务被异常永久取消导致 flusher 静默停摆；
- **兜底**：节点到达终态的 finally 块兜底 drain 一次，曾截断时补 `...[truncated]` 标记，保证截断可感知；周期与兜底并发 drain 不重不漏。

### 执行耗时统计

实例详情按节点计算最后一次执行耗时（lastCostMs）：以该节点最后一次 CLAIM 起算，至该次 attempt 的终态事件（SUCCESS / FAIL / NOT_READY / TIMEOUT / INTERRUPT / LEASE_RECLAIM）的时间差；RUNNING 未结的领取按当前时刻持续计算（随轮询刷新增长），从未领取的节点不计耗时。数值随节点实例下发，画布节点与详情气泡展示用。

### 时间驱动触发

START 节点 params 配置 `triggerType=TIMER` + `cron`（Spring 6 CronExpression 域）后，`DagTriggerScheduler` 采用**事件驱动精确调度**：启动时全量加载 PUBLISHED 定义构建内存触发状态（dagCode → 版本 + cron + nextFire + triggerParams），单线程 executor（daemon）按槽位 nextFire 注册 one-shot 调度任务，到点自动 launch 实例（毫秒级误差）；触发后以原槽位时间推进下一槽位（launch 成功/幂等跳过/锁竞争跳过/失败均推进）。

- **发布即刷新**：publish 成功广播 TRIGGER_REFRESH（DagRedisPublisher → DagTriggerRefreshListener），refresh(dagCode) 取消旧调度并重建该流程触发状态（空 dagCode 全量重建）；广播失败仅告警不回滚发布，由兜底校对补齐；
- **兜底校对**：`dag.trigger.fallback-interval-ms`（默认 300000，<=0 禁用即纯事件驱动）低频对账——PUBLISHED 版本差异（变化/新增/消失）逐个重建触发状态，调度任务缺失或已结束且 nextFire 已到时按到期槽位重排；
- **幂等**：traceCode = `TIMER-{dagCode}-v{version}-{槽位时间 yyyyMMddHHmmss}`，同一触发点仅发起一个实例（launch 的 traceCode 唯一校验天然拦截重复）；
- **防竞争**：Redis 锁 `dag:trigger:lock:{dagCode}:{fireTime}`（tryLock 15s）防集群多实例同时触发；RedisLock 缺失时本轮跳过不崩；
- **触发状态内存态**：实例重启自动重建，无持久化恢复；停机期间错过的历史槽位不补触发，从当前时间重新起算；
- **开关**：`dag.enabled=false` 或 `dag.trigger.enabled=false` 时触发器不运行（不注册调度，刷新与兜底均跳过），手动 launch 不受影响；triggerType=TIMER 时 cron 必填且可解析（DagValidator 校验）。

### 定时器节点触发语义

system-timer（流程中间等待节点）等待到点后成功（分片 sleep + 协作式中断，等待时长以单调时钟计量不受系统时钟抖动影响），执行入口先做上游完成校验，防止"等错了还继续等"：

- **上游校验**：launch 时定时器的直接上游编码（入边 fromCode 去重，NORMAL+CONDITION 边）快照进 inputParams 的 `upstreams` 键（最后合并，实例参数不可覆盖）。执行入口校验全部直接上游为 SUCCESS / SKIPPED（手动跳过视为完成），存在未完成上游直接显式失败（msg=上游节点未完成），不进入等待，由人工干预恢复——避免上游尚未完成时定时器先行放行。
- **等待目标**：延时为 时/分/秒 三参数相加（delayHours 0~24 / delayMinutes 0~59 / delaySeconds 0~59，总延时上限 24h 封顶）+ 可选 cron（Spring 6 域，等待到下一个触发点），target 取延时与 cron 两者较晚者。

### 参数 schema 与定义校验

节点参数采用"handler 声明、设计器渲染、后端校验"的 schema 驱动模式：

- **声明**：`NodeHandler.paramSchema()` 返回 `NodeParamDef` 列表（key/label/type/required/requiredWhen/范围/默认值/SELECT 选项/placeholder/help），控件类型覆盖 TEXT/NUMBER/BOOLEAN/SELECT/DATETIME/CRON/KEY_VALUE/JSON；随 `/handler/list` 下发给设计器，按定义渲染参数表单（表单/JSON 双模式）。
- **校验**：DagValidator 在保存与发布时按 schema 校验 params——必填、条件必填（requiredWhen）、NUMBER 范围、CRON 可解析、DATETIME 格式、SELECT 枚举、KEY_VALUE 结构；schema 未声明的自由键不拦截。免 handler 的存量 START 节点按 nodeType 兜底校验 cron。
- **结构校验**：节点编码唯一与格式、handler 注册、边端点存在、条件边 whenExpr 非空、Kahn 拓扑排序环检测、特殊节点拓扑约束（START 无入边、END 无出边、BRANCH 出边全为条件边）、nodeType 与 handler 匹配；入口/汇点约束（恰 1 个 START 与 1 个 END，START 为唯一入口、END 为唯一汇点）由保存与发布共用校验。校验结果为问题清单供设计器展示，发布时存在任一问题即失败。

**发布语义**：仅 DRAFT 版本可发布；保存（updateDraft）与发布均先走乐观锁占位更新（BaseMapper updateById 自动 version+1），影响 0 行时显式拒绝（"草稿/版本正在被其他操作处理"），防止并发保存/发布的双事务"先删后插"重建节点/边行撞 dag_node/dag_edge 唯一键（uk_def_node，createDraft 并发另由 uk_code_version 唯一索引兜底）；发布将版本行升为最后已发布版本 + 1 并翻转状态 PUBLISHED，节点/边行按新版本重挂（兼容存量 v0 草稿发布时自动升为正确版本号），成功后广播 TRIGGER_REFRESH 刷新时间驱动触发器；全量校验失败则发布中断不落任何变更。实例始终以"发起时锁定的版本"运行，编辑历史版本不影响存量实例；已发布版本不可编辑，变更通过"以最新已发布版本为底稿创建新草稿"演进。
