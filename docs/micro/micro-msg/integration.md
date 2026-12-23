# 功能集成

micro-msg 以 Spring Boot 自动装配方式接入：引入 `com.wkclz.microapp:micro-msg` 依赖、建四张消息表即可获得完整能力；宿主业务系统经 `MsgApi` 编程式发送站内消息，消息偏好由个人端 REST 维护，模块自身无 yaml 配置项。

## 1. Maven 依赖引入

在主应用的 `pom.xml` 中添加以下依赖：

```xml
<dependency>
    <groupId>com.wkclz.microapp</groupId>
    <artifactId>micro-msg</artifactId>
</dependency>
```

版本由父工程 `com.wkclz.microapp:sh-microapp` 统一管理（`${revision}`），引入时无需（也不应）显式声明 `<version>`。模块传递引入以下依赖，无需单独添加：

| 依赖 | 用途 |
|------|------|
| `sh-redis` | `RedisIdGenerator`（通知单号/模板编码生成，`msg_` 前缀） |
| `spring-boot-starter-validation` | REST 参数校验（`@Valid` / `@NotBlank` 等） |

## 2. 建表与自动装配

在业务库建四张表（DDL 见[设计思路](./design#数据模型)）：`msg_template`、`msg_notification`、`msg_user_record`、`msg_user_settings`。

模块经 Spring Boot 自动配置机制生效（`META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports`），无需手动配置：

```java
@Configuration
@MapperScan({"com.wkclz.micro.msg.mapper"})
@ComponentScan(basePackages = {"com.wkclz.micro.msg"})
public class MsgAutoConfig {
}
```

自动扫描 `com.wkclz.micro.msg` 包下的 REST / Service / api 组件与 Mapper，引入依赖即可使用。

## 3. MsgApi 编程式发送

宿主业务系统注入 `MsgApi`，提供 4 个 `sentMsg` 重载：

| 方法 | 场景 |
|------|------|
| `sentMsg(title, content, toUserCode)` | 单用户，无跳转链接 |
| `sentMsg(title, content, toUserCodes)` | 多用户，无跳转链接 |
| `sentMsg(title, content, extUrl, toUserCode)` | 单用户，带跳转链接 |
| `sentMsg(title, content, extUrl, toUserCodes)` | 多用户，带跳转链接 |

```java
@Service
public class OrderMsgDemo {

    @Autowired
    private MsgApi msgApi;

    /** 单用户发送（无跳转链接） */
    public Integer noticeUser() {
        return msgApi.sentMsg("订单已发货", "您的订单已由顺丰揽收", "user001");
    }

    /** 多用户发送（无跳转链接） */
    public Integer noticeUsers() {
        return msgApi.sentMsg("系统维护通知", "今晚 22:00 系统升级，请提前保存数据",
            List.of("user001", "user002"));
    }

    /** 单用户发送（带跳转链接） */
    public Integer noticeWithUrl() {
        return msgApi.sentMsg("审批待办", "您有一笔报销单待审批",
            "/workflow/approval?id=1001", "user001");
    }

    /** 多用户发送（带跳转链接） */
    public Integer noticeUsersWithUrl() {
        return msgApi.sentMsg("版本公告", "新版本已上线",
            "/announcement/1", List.of("user001", "user002"));
    }
}
```

说明：

- 发送人自动取 `IdentityContext.getUserCode()` 当前登录用户，无需传入
- 内部经 `createNotification` 生成 `msg_` 前缀通知单号落库，并为目标用户批量生成未读记录（发布机制见[设计思路](./design#发布机制)），返回 `1` 表示发布成功
- 目标用户重复传入会被自动去重

## 4. 消息偏好设置

- 偏好配置按用户存储于 `msg_user_settings`：`notifyEvent`（事件消息配置）、`notifySystem`（系统消息配置），均为 JSON 字符串，结构由前端与业务自行约定，模块不解析内容
- 个人端经 `GET /micro-msg/personal/settings` 读取、`POST /micro-msg/personal/settings/save` 保存当前用户配置（端点详情见[使用指南](./usage)）；首次读取自动初始化空配置（`{}`）
- 宿主系统如需查询指定用户的偏好，可直接注入 `MsgUserSettingsService.getUserSettings(userCode)`

## 5. 配置项

模块自身无 yaml 配置项，自动装配即可使用；单号生成依赖 Redis，连接信息由宿主应用统一提供。
