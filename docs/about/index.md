# 关于本项目

sh-doc 是 Shrimp Workstudio 的统一文档站点，覆盖"从技术到业务的完整生态"：团队技术规范、后端/前端框架、权限体系、微模块、以及以商城为示例的业务建设文档。

## 项目信息

| 项 | 说明 |
|---|---|
| 定位 | 从技术到业务的完整生态文档 |
| 维护 | Shrimp Workstudio（Copyright © 2016-present） |
| 协议 | MIT License |
| 源码 | https://github.com/shrimp-group/sh-doc （文档内容位于 main 分支 docs/ 目录，页面底部可直达编辑） |

## 技术栈

| 组件 | 说明 |
|---|---|
| VitePress | 静态站点生成框架 |
| vitepress-plugin-mermaid | Mermaid 图表渲染 |
| 本地搜索 | VitePress 内置 local search |
| 百度统计 | 站点访问统计 |

## 站点内容地图

| 版块 | 简介 | 入口 |
|---|---|---|
| 规范 | 团队开发规范全集：前端、后端、数据库、Git、运维、API、安全、文档、架构、日志规范，及 AI 编程范式与实践 | [规范](/standard/) |
| 后端框架 | sh-framework 各模块文档：Parent、BOM、Tool、Core、ORM、DynamicDB、Redis、Web、MQTT、Spring、XXL-Job | [后端框架](/backend-framework/) |
| 前端框架 | ui-core 核心包、示例工程、接入实践、拆解指南 | [前端框架](/frontend-framework/) |
| 权限 | sh-iam 身份与访问管理（4A）：管理后台、门户登录、公共/会话模块等 | [权限](/iam/) |
| 微模块 | 17 个可独立集成的微服务模块：审计、业务编排、字典、文件、表单、函数、K8s、脱敏、消息、智能接口、支付、PDF、报表、关联检查、序列、短网址、微信公众号 | [微模块](/micro/) |
| 商城 | 以商城为业务示例的建设文档：商品、订单、管理端 | [商城](/mall/) |
| 小程序 | 微信小程序模块设计与集成 | [小程序](/miniapp/) |
| 归档 | 已停止迭代模块的文档存档，**不再维护**：代码生成已被 AI 编码替代；规则引擎（LiteFlow）已被业务编排（DAG）替代 | [代码生成](/archive/generator/)、[规则引擎（LiteFlow）](/archive/micro-liteflow) |

## 相关项目

| 项目 | 说明 | 链接 |
|---|---|---|
| sh-doc | 文档（本站） | https://github.com/shrimp-group/sh-doc |
| sh-framework | Java 后端框架 | https://github.com/shrimp-group/sh-framework |
| sh-iam | IAM 身份与访问管理（4A） | https://github.com/shrimp-group/sh-iam |
| sh-microapp | Java 微模块 | https://github.com/shrimp-group/sh-microapp |
| sh-generator | 代码生成器（已归档，不再迭代） | https://github.com/shrimp-group/sh-generator |
| sh-mall | 商城系统 | https://github.com/shrimp-group/sh-mall |
| sh-api | 接口平台 | https://github.com/shrimp-group/sh-api |
| sh-demo | Java 示例 | https://github.com/shrimp-group/sh-demo |
| 个人空间 | 个人站点 | https://doc.wkclz.com |
