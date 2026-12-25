# 设计思路

micro-msg 的核心设计是「发布即展开：一条通知按目标用户批量生成未读记录，通知与记录分离」。`msg_notification` 存通知本体（一通知一条），`msg_user_record` 存用户维度的阅读状态（一用户一通知一条），个人端查询经联查组装标题/正文；`MsgApi` 将宿主系统的编程式发送与 REST 管理端发布收敛到同一入口。API 前缀 `/micro-msg`，Maven 坐标 `com.wkclz.microapp:micro-msg`。

## 设计要点

### 整体架构

```
┌────────────────────────────────────────────────────────────────────┐
│                入口层：REST（前缀 /micro-msg）+ MsgApi               │
│                                                                    │
│  ManagerMsgTemplateRest   模板分页/详情/创建/更新/删除               │
│  ManagerNotificationRest  通知分页/发布/详情/阅读记录分页            │
│  PersonalUserRecordRest   个人消息列表/分页/详情/批量已读            │
│  PersonalUserSettingsRest 偏好设置读取/保存                         │
│  MsgApi（宿主编程式入口）  sentMsg × 4 重载                         │
└──────────┬─────────────────────────────────────────────────────────┘
           ▼
┌────────────────────────────────────────────────────────────────────┐
│                      Service 层（extends BaseService）              │
│  MsgNotificationService（createNotification 发布编排/管理端分页）    │
│  MsgTemplateService（模板 CRUD，编码缺省生成）                       │
│  MsgUserRecordService（个人消息联查/详情计数/批量已读）              │
│  MsgUserSettingsService（偏好读写，首次自动初始化）                  │
└──────────┬─────────────────────────────────────────────────────────┘
           ▼
┌────────────────────────────────────────────────────────────────────┐
│                     Mapper + XML 层（4 张表）                       │
│  MsgTemplateMapper / MsgNotificationMapper /                       │
│  MsgUserRecordMapper / MsgUserSettingsMapper                       │
│  通知-记录联查（个人消息/阅读统计）  阅读计数与批量已读 UPDATE       │
└──────────┬─────────────────────────────────────────────────────────┘
           ▼
  RedisIdGenerator（noticeNo / templateCode，msg_ 前缀）
  IdentityContext（发送人来源、个人端用户隔离）
```

- **REST 层**：路由常量集中在 `Route`（`@Router(module = "micro-msg", prefix = "/micro-msg")`），manager 管理端 9 个端点 + personal 个人端 6 个端点；管理端负责模板与通知维护，个人端全部以 `IdentityContext.getUserCode()` 圈定数据边界
- **Service 层**：4 个 Service extends `BaseService`；`MsgNotificationService.createNotification` 是发布唯一入口，REST 发布与 `MsgApi` 均收敛于此
- **api 层**：`MsgApi` 面向宿主系统，仅 4 个 `sentMsg` 重载，构造 `MsgNotificationDto`（发送人取当前用户）后委托 `createNotification`，业务代码无需感知通知/记录两张表的落库细节
- **Mapper 层**：`MsgUserRecordMapper` XML 提供通知-记录联查（个人消息列表/分页/详情）与阅读计数、批量已读 UPDATE；`MsgNotificationMapper` XML 提供管理端通知分页的联查统计；模板与设置表无自定义 SQL，走框架通用 Mapper
- **基础支撑**：`RedisIdGenerator` 生成通知单号与模板编码（`msg_` 前缀）；`MsgAutoConfig` 自动装配（@ComponentScan + @MapperScan）

### 数据模型

模块共四张表，列名与实体字段、Mapper XML 实际列名逐一对应，均含基类通用列（`id` / `sort` / `create_time` / `create_by` / `update_time` / `update_by` / `remark` / `version`）与框架逻辑删除列 `deleted`（sh-mybatis 统一在查询条件中追加 `deleted = 0`）。模块内无现成 SQL，以下 DDL 由实体字段与 Mapper XML 实际列名反推生成（长度/默认值以实际库为准），**以源码为准**。

#### msg_template（消息模板，实体 MsgTemplate）

```sql
CREATE TABLE msg_template (
    id            bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    template_code varchar(31)              DEFAULT NULL                                          COMMENT '模板编码',
    template_name varchar(255)             DEFAULT NULL                                          COMMENT '模板名称',
    title         varchar(255)             DEFAULT NULL                                          COMMENT '消息标题',
    content       varchar(255)             DEFAULT NULL                                          COMMENT '消息内容',
    -- 以上是业务字段

    sort          int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time   datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by     varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time   datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by     varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark        varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version       int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted       bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id) USING BTREE,
    KEY idx_template_code (template_code) USING BTREE
) ENGINE=InnoDB COMMENT = '消息模板';
```

#### msg_notification（消息通知，实体 MsgNotification）

```sql
CREATE TABLE msg_notification (
    id          bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    notice_no   varchar(31)              DEFAULT NULL                                          COMMENT '消息编码（msg_ 前缀，RedisIdGenerator 生成）',
    user_code   varchar(31)              DEFAULT NULL                                          COMMENT '通知发送人',
    title       varchar(255)             DEFAULT NULL                                          COMMENT '通知标题',
    content     varchar(255)             DEFAULT NULL                                          COMMENT '通知正文',
    ext_url     varchar(255)             DEFAULT NULL                                          COMMENT '扩展URL',
    -- 以上是业务字段

    sort        int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by   varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark      varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version     int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted     bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id) USING BTREE,
    KEY idx_user_code (user_code) USING BTREE,
    KEY idx_notice_no (notice_no) USING BTREE
) ENGINE=InnoDB COMMENT = '消息通知';
```

#### msg_user_record（用户消息记录，实体 MsgUserRecord）

```sql
CREATE TABLE msg_user_record (
    id           bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    user_code    varchar(31)              DEFAULT NULL                                          COMMENT '用户名',
    notice_no    varchar(31)              DEFAULT NULL                                          COMMENT '消息编码',
    read_status  int             NOT NULL DEFAULT '0'                                           COMMENT '阅读状态：0未读',
    read_time    datetime                 DEFAULT NULL                                          COMMENT '阅读时间（首次阅读写入）',
    show_times   int             NOT NULL DEFAULT '0'                                           COMMENT '消息展示次数（详情阅读 +1）',
    read_deleted tinyint         NOT NULL DEFAULT '1'                                           COMMENT '已读清理标记：阅读/批量已读置 0，管理端按 0 统计已读人数',
    -- 以上是业务字段

    sort         int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time  datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by    varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time  datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by    varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark       varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version      int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted      bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id) USING BTREE,
    KEY idx_user_code (user_code) USING BTREE,
    KEY idx_notice_no (notice_no) USING BTREE
) ENGINE=InnoDB COMMENT = '用户消息记录';
```

> `read_deleted` 不在实体中映射，仅由 Mapper XML 直接维护：`updateShowTimes`（详情阅读）与 `markRecodeAsReaded`（批量已读）将其置 0，管理端 `readCount` 按 `read_deleted = 0` 统计；其默认值按未读语义反推，以实际库为准。

#### msg_user_settings（用户消息设置，实体 MsgUserSettings）

```sql
CREATE TABLE msg_user_settings (
    id            bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    user_code     varchar(31)              DEFAULT NULL                                          COMMENT '用户名',
    notify_event  varchar(4095)            DEFAULT NULL                                          COMMENT '事件消息配置(JSON)',
    notify_system varchar(4095)            DEFAULT NULL                                          COMMENT '系统消息配置(JSON)',
    -- 以上是业务字段

    sort          int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time   datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by     varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time   datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by     varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark        varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version       int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted       bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id) USING BTREE,
    KEY idx_user_code (user_code) USING BTREE
) ENGINE=InnoDB COMMENT = '用户消息设置';
```

### 发布机制

```
REST POST /micro-msg/manager/notification/sent  或  MsgApi.sentMsg(...)
    │
    ▼
MsgNotificationService.createNotification(dto)
    ├─ 收集目标用户：sentToUser + sentToUsers 合并后 distinct 去重
    │  （REST 侧两者皆为空时直接返回「请指定发送用户，个人或多人」）
    ├─ RedisIdGenerator.generateIdWithPrefix("msg_") 生成通知单号 noticeNo
    ├─ 通知本体落库 msg_notification（发送人 = IdentityContext 当前用户）
    ▼
按目标用户批量构造 msg_user_record（readStatus=0、showTimes=0）
    └─ insertBatch 一次性写入，一用户一通知一条记录
```

- **通知与记录分离**：`msg_notification` 一条通知一条记录，`msg_user_record` 按用户展开，个人消息查询走联查取标题/正文
- **记录为发布时快照式批量插入**：通知删除不会级联删除用户记录
- **发布不做模板渲染**：title/content 由调用方传入，模板仅作数据维护与人工参考

### 已读与计数机制

- **详情阅读计数**：`GET /personal/info` 查询详情后执行 `updateShowTimes`：`show_times + 1`、`read_deleted = 0`、`read_time = IFNULL(read_time, NOW())`（首次阅读写入阅读时间，重复阅读保留首次值）；列表/分页查询不触发计数
- **批量已读**：`POST /personal/readed` 传 `id` 或 `ids`，`markRecodeAsReaded` 按「当前用户 + 主键集合」批量置 `read_deleted = 0`，仅可操作本人消息
- **阅读统计**：管理端通知分页 LEFT JOIN 用户记录，`recordCount` 统计发送人数（记录总数）、`readCount` 统计阅读人数（`read_deleted = 0` 的记录数）

### 模板管理

- **创建**：模板编码缺省时经 `RedisIdGenerator` 生成（`msg_` 前缀），否则使用传入编码
- **更新**：编码不允许修改（更新时强制置空编码，非空合并其余字段），记录不存在时返回 `Record Not Found`
- **删除**：逻辑删除，`deleted` 由框架统一写入 17 位删除时间标记（非置 1）
- **定位**：模板当前仅做数据维护，`createNotification` 不消费模板渲染消息

### 用户消息偏好

- **读取**：`getUserSettings` 按当前用户查询，无记录时自动初始化（`notifyEvent` / `notifySystem` 默认 `{}`）并落库返回，事务包裹
- **保存**：`setUserSettings` 读出当前配置后覆盖 `notifyEvent` / `notifySystem` 更新，事务包裹
- **结构**：配置为 JSON 字符串，由前端与业务自行约定结构，模块不解析内容

## 核心组件速查

| 组件 | 层 | 说明 |
|------|-----|------|
| Route | REST | 路由常量（`@Router(module="micro-msg", prefix="/micro-msg")`） |
| ManagerMsgTemplateRest | REST | 模板分页/详情/创建/更新/删除（5 端点） |
| ManagerNotificationRest | REST | 通知分页/发布/详情/阅读记录分页（4 端点） |
| PersonalUserRecordRest | REST | 个人消息列表/分页/详情/批量已读（4 端点） |
| PersonalUserSettingsRest | REST | 偏好设置读取/保存（2 端点） |
| MsgApi | api | 宿主编程式发送入口（4 个 sentMsg 重载） |
| MsgNotificationService | Service | 发布编排（单号生成/用户去重/记录批量写入）、管理端分页 |
| MsgTemplateService | Service | 模板 CRUD（编码缺省生成、更新禁改编码） |
| MsgUserRecordService | Service | 个人消息联查、详情计数、批量已读 |
| MsgUserSettingsService | Service | 偏好读写（首次自动初始化） |
| MsgAutoConfig | Config | 自动装配（@ComponentScan + @MapperScan） |
