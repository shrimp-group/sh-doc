# 功能使用

micro-msg 提供 manager 管理端（模板维护、通知发布、阅读记录）与 personal 个人端（消息列表、已读、偏好设置）两类 REST 接口，前缀 `/micro-msg`，共 15 个端点。宿主系统编程式发送见[功能集成](./integration)，架构与数据模型见[设计思路](./design)。

## REST 接口清单

### 消息模板管理（ManagerMsgTemplateRest）

| 路径 | 方法 | Req | Resp | 用途 |
|------|------|-----|------|------|
| `/micro-msg/manager/template/page` | GET | MsgTemplatePageReq | PageData\<MsgTemplatePageResp\> | 模板分页查询（编码/名称/标题过滤） |
| `/micro-msg/manager/template/info` | GET | MsgTemplateInfoReq | MsgTemplateResp | 模板详情 |
| `/micro-msg/manager/template/create` | POST | MsgTemplateCreateReq | MsgTemplateResp | 创建模板（编码缺省自动生成） |
| `/micro-msg/manager/template/update` | POST | MsgTemplateUpdateReq | MsgTemplateResp | 修改模板（编码不可修改） |
| `/micro-msg/manager/template/remove` | POST | RemoveReq | Integer | 删除模板（id 或 ids 二选一） |

`MsgTemplatePageReq`：`current` / `size`（分页，继承 PageReq）+ `templateCode`、`templateName`、`title`。
`MsgTemplateCreateReq`：`templateCode`（必填）、`templateName`（必填）、`title`（必填）、`content`、`sort`、`remark`。
`MsgTemplateUpdateReq`：`id` / `version`（继承 UpdateReq，必填）+ `templateName`、`title`、`content`、`sort`、`remark`；`templateCode` 传入会被忽略（编码不可修改）。
`MsgTemplateInfoReq`：`id`（继承 IdReq，必填）。
`MsgTemplateResp`：`templateCode`、`templateName`、`title`、`content` 及通用字段（id/sort/createTime/createBy/updateTime/updateBy/remark/version 等）。

### 消息通知管理（ManagerNotificationRest）

| 路径 | 方法 | Req | Resp | 用途 |
|------|------|-----|------|------|
| `/micro-msg/manager/notification/page` | GET | MsgNotificationPageReq | PageData\<MsgNotificationPageResp\> | 通知分页（联查统计发送/阅读人数） |
| `/micro-msg/manager/notification/sent` | POST | MsgNotificationSentReq | Integer | 发布通知：落库并按目标用户生成未读记录 |
| `/micro-msg/manager/notification/info` | GET | MsgNotificationInfoReq | MsgNotificationResp | 通知详情 |
| `/micro-msg/manager/notification/record/page` | GET | MsgNotificationRecordPageReq | PageData\<MsgNotificationRecordPageResp\> | 按通知查阅读记录分页 |

`MsgNotificationPageReq`：`current` / `size` + `noticeNo`、`userCode`（发送人）、`title`（模糊搜索）。
`MsgNotificationPageResp`：`noticeNo`、`userCode`、`title`、`extUrl`、`recordCount`（发送人数）、`readCount`（阅读人数）。
`MsgNotificationSentReq`：`title`（必填）、`content`（必填）、`extUrl`、`sentToUser`（单个目标用户）与 `sentToUsers`（多个目标用户）至少传其一，否则返回「请指定发送用户，个人或多人」；发送人自动取当前登录用户。
`MsgNotificationInfoReq`：`id`（继承 IdReq，必填）。
`MsgNotificationRecordPageReq`：`noticeNo`（必填）、`userCode`（接收人过滤）。
`MsgNotificationRecordPageResp`：`userCode`、`noticeNo`、`readStatus`、`readTime`、`showTimes`。

### 个人消息记录（PersonalUserRecordRest）

| 路径 | 方法 | Req | Resp | 用途 |
|------|------|-----|------|------|
| `/micro-msg/personal/list` | GET | MsgUserRecordListReq | List\<MsgUserRecordResp\> | 消息列表（默认 size=100，配合前端「99+」展示） |
| `/micro-msg/personal/page` | GET | MsgUserRecordPageReq | PageData\<MsgUserRecordPageResp\> | 个人消息分页 |
| `/micro-msg/personal/info` | GET | MsgUserRecordInfoReq | MsgUserRecordResp | 消息详情（阅读：展示次数 +1、补写阅读时间） |
| `/micro-msg/personal/readed` | POST | MsgUserRecordReadedReq | Integer | 批量标记已读（返回更新条数） |

`MsgUserRecordListReq`：`noticeNo`、`readStatus`、`title`（模糊）、`size`（缺省 100）。
`MsgUserRecordPageReq`：`current` / `size` + `noticeNo`、`readStatus`、`title`（模糊）。
`MsgUserRecordInfoReq`：`id`（继承 IdReq，必填）。
`MsgUserRecordReadedReq`：`id`（单条，继承 UpdateReq）、`ids`（批量主键数组），`id` 与 `ids` 至少传其一，否则返回「请传 id 或者 ids」。
`MsgUserRecordResp`：`userCode`、`noticeNo`、`readStatus`、`readTime`、`sender`（发送人）、`title`、`content`、`extUrl`。
`MsgUserRecordPageResp`：`userCode`、`noticeNo`、`readStatus`、`sender`、`title`（不含正文，正文经详情获取）。

全部个人端接口以 `IdentityContext.getUserCode()` 圈定数据范围，无法查看或操作他人消息。

### 个人消息设置（PersonalUserSettingsRest）

| 路径 | 方法 | Req | Resp | 用途 |
|------|------|-----|------|------|
| `/micro-msg/personal/settings` | GET | 无 | MsgUserSettingsResp | 获取当前用户消息配置（无记录自动初始化） |
| `/micro-msg/personal/settings/save` | POST | MsgUserSettingsSaveReq | Integer | 保存当前用户消息配置 |

`MsgUserSettingsSaveReq` / `MsgUserSettingsResp`：`notifyEvent`（事件消息配置 JSON）、`notifySystem`（系统消息配置 JSON）。

## 管理端使用流程

```text
1. 模板维护（可选，供运营复用参考）
   POST /micro-msg/manager/template/create   → 建模板（编码缺省自动生成）
   GET  /micro-msg/manager/template/page     → 模板检索与复用
2. 通知发布
   POST /micro-msg/manager/notification/sent
   body: { "title": "系统公告", "content": "新版本已上线",
           "extUrl": "/announcement/1", "sentToUsers": ["user001", "user002"] }
   → 生成 msg_ 前缀通知单号落库，目标用户各生成一条未读记录
3. 阅读情况跟踪
   GET  /micro-msg/manager/notification/page → recordCount / readCount 发送与阅读人数
   GET  /micro-msg/manager/notification/record/page?noticeNo=msg_xxx
                                             → 逐用户阅读状态/阅读时间/展示次数
```

发布必须指定目标用户（`sentToUser` 单人或 `sentToUsers` 多人，可混用，自动去重）；模块未提供通知删除/撤回端点，记录为发布时快照式插入。

## 个人端使用流程

```text
1. 消息入口
   GET /micro-msg/personal/list             → 消息列表，默认最多 100 条，前端展示 99+
   GET /micro-msg/personal/page             → 消息分页
   注：记录的 read_status 恒为 0，readStatus 筛选仅传 0 有效（传 1 恒为空）；
   已读状态由 read_deleted 维护（发布默认未读，已读操作置 0），列表/分页不返回该字段
2. 查看详情（触发阅读计数）
   GET /micro-msg/personal/info?id=1
   → 返回标题/正文/跳转链接/发送人，show_times +1，首次阅读写入 read_time
3. 标记已读
   POST /micro-msg/personal/readed
   body: { "ids": [1, 2, 3] }                → 批量已读（单条传 id 亦可）
   注：单条传 id 时须同时传 version（乐观锁必填）
4. 消息偏好
   GET  /micro-msg/personal/settings          → 读取配置（首次自动初始化为 {}）
   POST /micro-msg/personal/settings/save
   body: { "notifyEvent": "{...}", "notifySystem": "{...}" }
```

使用注意：

- `readStatus` 取值 0 未读；阅读行为以详情查询触发计数为准，列表/分页查询不计数
- 批量已读仅对当前用户名下的记录生效，他人消息 id 不会更新
- 消息详情中的 `extUrl` 由前端按需跳转
