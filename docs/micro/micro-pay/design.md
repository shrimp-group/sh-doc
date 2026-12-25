# 设计思路

micro-pay 的核心设计是「支付模块与订单模块经 SPI 解耦、渠道配置落库按租户管理、客户端缓存自动刷新」。支付模块自身只维护支付订单 `PayOrder` 与两张渠道配置表，订单信息通过 `PayOrderSpi` 从订单模块获取、支付结果经同一 SPI 回写；微信/支付宝客户端按租户缓存，配置变更经 Redis 时间戳通知各实例刷新。API 前缀 `/micro-pay`，Maven 坐标 `com.wkclz.microapp:micro-pay`。

## 设计要点

### 整体架构

```
┌────────────────────────────────────────────────────────────────────┐
│                        REST 层（前缀 /micro-pay）                   │
│                                                                    │
│  config/                      custom/             manager/         │
│  WxpayConfigRest              CustomPayOrderRest  PayorderRefundRest│
│  AlipayConfigRest             （mock 支付/发起支付/订单状态查询）（退款申请）│
│                                                                    │
│  notify/                                                           │
│  WxpayNotifyRest（微信支付/退款回调）  AlipayNotifyRest（支付宝回调/验签）│
└──────────┬───────────────────────┬─────────────────────┬────────────┘
           ▼                       ▼                     ▼
┌────────────────────────────────────────────────────────────────────┐
│                        Service 层                                  │
│  ShopOrderService（下单/退款编排：校验→旧单处理→积分消费→调渠道→SPI）  │
│  PayOrderService（pay_order 单表 CRUD/状态查询）                     │
│  PayWxpayConfigService / PayAlipayConfigService（渠道配置 CRUD）     │
└──────────┬───────────────────────┬─────────────────────┬────────────┘
           ▼                       ▼                     ▼
┌────────────────────────────┐  ┌──────────────────────────────────┐
│      Helper 层             │  │        Cache 层                  │
│  WxpayHelper（微信下单/关单 │  │  WxpayClientCache（WxPayService  │
│  /回调/退款）               │  │  按租户缓存）                     │
│  AlipayHelper（支付宝下单/  │  │  AlipayClientCache（AlipayClient │
│  关单/回调/验签）           │  │  按租户缓存）                     │
└──────────┬─────────────────┘  └──────────────────────────────────┘
           ▼
┌────────────────────────────────────────────────────────────────────┐
│              Mapper + SPI + Schedule 层                            │
│  PayOrderMapper / PayWxpayConfigMapper / PayAlipayConfigMapper     │
│  PayOrderSpi（订单模块实现，支付模块可选注入）                        │
│  WxpayOrderSchedule（微信支付状态同步） WxPayTimeoutSchedule（超时取消）│
└────────────────────────────────────────────────────────────────────┘
```

- **REST 层**：`config/` 渠道配置管理（配置变更时清理客户端缓存）；`custom/` C 端支付（mock 支付、发起支付、状态查询）；`manager/` 管理端退款（委托 `ShopOrderService.managerPayRefund`）；`notify/` 渠道异步回调（验签后更新 `PayOrder` 并经 SPI 通知订单模块）。路由常量集中在 `Route`（`@Router(module = "micro-pay", prefix = "/micro-pay")`）
- **Service 层**：`ShopOrderService` 是支付与退款的编排入口（发起支付、模拟支付、`managerPayRefund` 总单/子单退款）；`PayOrderService` 等 extends `BaseService` 完成单表逻辑
- **Helper 层**：封装渠道 SDK 细节——微信下单（JSAPI）、关单、V3 回调解析、退款与退款回调；支付宝下单（返回表单 HTML）、关单、回调处理（`TRADE_FINISHED`→FINISHED、`TRADE_SUCCESS`→PAID）、RSA 验签
- **Cache 层**：渠道客户端按租户懒加载缓存，详见「客户端缓存与配置变更联动」
- **Schedule 层**：两个定时任务均为 `fixedDelay = 300_000`（5 分钟），分别受 `pay.wxpay.pay-status-sync.enable` 与 `pay.pay-timeout-cancel.enable` 开关控制

### 数据模型

模块共三张表，列名与实体字段（含基类 `DbColumnEntity` 通用列与框架逻辑删除列 `deleted`）逐一对应。模块内无现成 SQL，以下 DDL 由实体字段与注释、Mapper XML 实际列名反推生成，**以源码为准**。

#### pay_order（支付-订单，实体 PayOrder）

```sql
CREATE TABLE IF NOT EXISTS pay_order (
    id                   bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    tenant_code          varchar(32)              DEFAULT NULL                                          COMMENT '租户编码',
    user_code            varchar(32)              DEFAULT NULL                                          COMMENT '用户编码',
    out_trade_no         varchar(64)              DEFAULT NULL                                          COMMENT '支付订单号（orderNo 加重试序号）',
    order_no             varchar(64)              DEFAULT NULL                                          COMMENT '订单号',
    total_amount         decimal(12,2)            DEFAULT NULL                                          COMMENT '【平台】总金额',
    discount_amount      decimal(12,2)            DEFAULT NULL                                          COMMENT '【平台】优惠金额',
    payment_amount       decimal(12,2)            DEFAULT NULL                                          COMMENT '【平台】支付金额',
    pay_status           varchar(32)              DEFAULT NULL                                          COMMENT '支付状态：NEW/PAYING/PAYERROR/ORDERNOTEXIST/CLOSED/CANCEL/PAID/REFUNDING/REFUNDED/FINISHED',
    pay_method           varchar(16)              DEFAULT NULL                                          COMMENT '支付方式：ALI_PAY/WX_PAY/UNION_PAY/MOCK_PAY',
    pay_flow_no          varchar(64)              DEFAULT NULL                                          COMMENT '支付流水号（第三方交易号）',
    pay_time             datetime                 DEFAULT NULL                                          COMMENT '支付时间',
    invoice_status       tinyint                  DEFAULT NULL                                          COMMENT '开发票状态(-1不可开发票,0未开发票,1已开发票,2已过期)',
    body                 varchar(128)             DEFAULT NULL                                          COMMENT '商品描述',
    detail               varchar(512)             DEFAULT NULL                                          COMMENT '商品详情',
    terminal_type        varchar(16)              DEFAULT NULL                                          COMMENT '终端类型：PC/H5/APP/WX/MINIAPP',
    appid                varchar(64)              DEFAULT NULL                                          COMMENT '公众号/小程序ID',
    mch_id               varchar(32)              DEFAULT NULL                                          COMMENT '商户号',
    device_info          varchar(64)              DEFAULT NULL                                          COMMENT '设备号',
    nonce_str            varchar(64)              DEFAULT NULL                                          COMMENT '随机字符串',
    sign                 varchar(128)             DEFAULT NULL                                          COMMENT '签名',
    sign_type            varchar(32)              DEFAULT NULL                                          COMMENT '签名类型',
    open_id              varchar(64)              DEFAULT NULL                                          COMMENT '微信openId',
    trade_type           varchar(16)              DEFAULT NULL                                          COMMENT '交易类型:JSAPI,NATIVE,APP',
    bank_type            varchar(16)              DEFAULT NULL                                          COMMENT '付款银行',
    total_fee            decimal(12,2)            DEFAULT NULL                                          COMMENT '订单金额',
    settlement_total_fee decimal(12,2)            DEFAULT NULL                                          COMMENT '应结订单金额',
    fee_type             varchar(8)               DEFAULT NULL                                          COMMENT '货币种类',
    cash_fee             decimal(12,2)            DEFAULT NULL                                          COMMENT '现金支付金额',
    cash_fee_type        varchar(8)               DEFAULT NULL                                          COMMENT '现金支付货币类型',
    coupon_fee           decimal(12,2)            DEFAULT NULL                                          COMMENT '总代金券金额',
    coupon_count         int                      DEFAULT NULL                                          COMMENT '代金券使用数量',
    coupon               text                                                                           COMMENT '代金券JSON',
    is_subscribe         tinyint                  DEFAULT NULL                                          COMMENT '是否关注公众账号',
    points               decimal(12,2)            DEFAULT 0                                             COMMENT '本次支付使用的积分数量（支持两位小数）',
    refunded_amount      decimal(12,2)            DEFAULT 0                                             COMMENT '已退款现金金额累计',
    -- 以上是业务字段

    sort                 int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time          datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by            varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time          datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by            varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark               varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version              int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted              bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    KEY idx_order_no (order_no),
    KEY idx_out_trade_no (out_trade_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT = '支付-订单';
```

`out_trade_no` 无唯一约束：同一 `order_no` 允许多条历史支付单，唯一性由 `ShopOrderService` 的生成逻辑（`orderNo-重试序号`）保证。

#### pay_wxpay_config（支付-微信支付配置，实体 PayWxpayConfig）

```sql
CREATE TABLE IF NOT EXISTS pay_wxpay_config (
    id                 bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    tenant_code        varchar(32)              DEFAULT NULL                                          COMMENT '租户编码',
    app_id             varchar(64)              DEFAULT NULL                                          COMMENT 'AppId',
    mch_id             varchar(32)              DEFAULT NULL                                          COMMENT '支付商户号',
    mch_v3_key         varchar(128)             DEFAULT NULL                                          COMMENT '支付商户密钥V3',
    apiclient_key      text                                                                           COMMENT '商户API证书Key（pem 内容）',
    apiclient_cert     text                                                                           COMMENT '商户API证书Cert（pem 内容）',
    mch_cert_serial_no varchar(64)              DEFAULT NULL                                          COMMENT '商户API证书序列号',
    notify_url         varchar(255)             DEFAULT NULL                                          COMMENT '服务器异步通知路径',
    return_url         varchar(255)             DEFAULT NULL                                          COMMENT '页面跳转同步通知页面路径',
    refund_notify_url  varchar(255)             DEFAULT NULL                                          COMMENT '退款回调地址',
    verify_sign        varchar(64)              DEFAULT NULL                                          COMMENT '微信域名验证签名',
    -- 以上是业务字段

    sort               int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time        datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by          varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time        datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by          varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark             varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version            int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted            bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    KEY idx_tenant_code (tenant_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT = '支付-微信支付配置';
```

#### pay_alipay_config（支付-支付宝配置，实体 PayAlipayConfig）

```sql
CREATE TABLE IF NOT EXISTS pay_alipay_config (
    id                   bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    tenant_code          varchar(32)              DEFAULT NULL                                          COMMENT '租户编码',
    app_id               varchar(64)              DEFAULT NULL                                          COMMENT '应用ID',
    merchant_private_key text                                                                           COMMENT '商户私钥',
    alipay_public_key    text                                                                           COMMENT '支付宝公钥',
    app_public_key       text                                                                           COMMENT '应用公钥',
    notify_url           varchar(255)             DEFAULT NULL                                          COMMENT '服务器异步通知路径',
    return_url           varchar(255)             DEFAULT NULL                                          COMMENT '页面跳转同步通知页面路径',
    sign_type            varchar(16)              DEFAULT NULL                                          COMMENT '签名方式，默认 RSA2',
    charset              varchar(16)              DEFAULT NULL                                          COMMENT '字符编码格式，默认 UTF-8',
    is_prod              tinyint                  DEFAULT NULL                                          COMMENT '是否为生产环境：1 正式网关，0 沙箱网关',
    -- 以上是业务字段

    sort                 int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time          datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by            varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time          datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by            varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark               varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version              int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted              bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id),
    KEY idx_tenant_code (tenant_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT = '支付-支付宝配置';
```

### 核心流程

#### 下单支付

```
C 端 POST /micro-pay/common/payorder/pay
    │
    ▼
ShopOrderService.payWithOrderInfo
    ├─ SPI getOrderInfoForPay(orderNo) 获取订单信息（未实现 SPI 直接抛异常）
    ├─ 校验：订单状态 NEW/PAYING/PAYERROR、优惠≤总额、实付≥0、
    │        下单人=付款人、payMethod/terminalType 合法（PROD 禁 MOCK_PAY）
    ▼
createPayOrder
    ├─ 查同 orderNo 历史支付单：更换支付方式 → 渠道关单 + 旧单置 CANCEL；
    │  未更换 → 沿用旧单；outTradeNo 按重试序号递增（orderNo-1、orderNo-2…）
    ├─ 状态置 PAYING 落库
    ├─ points > 0 时积分消费 consume（orderNo = outTradeNo，幂等键 CONSUME:outTradeNo）
    ├─ 调渠道 Helper：ALI_PAY → aliPayBody；WX_PAY → prepayId/jsapiResult；
    │  MOCK_PAY → 直接返回；UNION_PAY 暂未实现
    │  （Helper 异常时 releaseConsume 补偿积分，补偿异常不吞原异常）
    ▼
SPI updateOrderToPaying(orderNo)，返回 PayOrderPayResp
```

#### 支付回调

微信（`POST /micro-pay/public/wxpay/notify/{tenantCode}/{appid}`）：解析签名头 → `parseOrderNotifyV3Result` 平台证书验签解密 → 校验 `tradeState=SUCCESS` 与 `outTradeNo` → 查本地订单 → `WxpayHelper.payNotify`（金额元转分校验、PAID/FINISHED 防重）→ 更新 `PayOrder` 为 PAID → SPI `updateOrderToPaid(OrderPayResult)` → 原生 `success` 应答。

支付宝（`POST /micro-pay/public/alipay/notify/{tenantCode}/{appid}`）：收集表单参数 → RSA 验签（失败直接返回）→ 解析 `AlipayNotify` → 查本地订单 → `AlipayHelper.payNotify`（`TRADE_FINISHED`→FINISHED、`TRADE_SUCCESS`→PAID）→ 更新 `PayOrder` → SPI `updateOrderToPaid` → 输出 `success`。

#### 退款

管理端 `POST /micro-pay/payorder/refund/apply` 委托 `ShopOrderService.managerPayRefund`，仅允许 PAID/FINISHED 状态退款，渠道当前支持 WX_PAY 与 MOCK_PAY（其余渠道提示「暂未支持的退款方式」）：

- **总单退款**（`subOrderNo` 为空）：`pay.points` > 0 且开关 `pay.points-refund-on-refund.enable=1` 时调 `releaseConsume`（FROZEN 释放冻结 + DEDUCTED 退回，幂等键 `CANCEL:outTradeNo`，不重复调 `pointsRefundService.refund`）；渠道退款全额发起（WX_PAY 走 `wxTradeRefund` 全单），`refundedAmount` 置为 `paymentAmount`
- **子单退款**（`subOrderNo` 非空）：经 SPI 获取子单积分（积分比例计算由订单模块拆单完成，支付模块只按 `points` 退还），`refundNo` 为空自动生成 `outTradeNo-R+时间戳`（幂等键 `REFUND:refundNo`）；校验 `refundedAmount + refundAmount ≤ paymentAmount` 后调 `pointsRefundService.refund` 与渠道部分退款，`refundedAmount` 累加

微信退款为异步处理：退款结果经 `POST /micro-pay/public/wxpay/refund/notify/{tenantCode}/{appid}` 回调，验签后更新为 REFUNDED 并经 SPI `updateOrderToRefunded` 通知订单模块。

#### 超时取消与状态同步

| 定时任务 | 周期 | 逻辑 |
|---------|------|------|
| `WxPayTimeoutSchedule` | 5 分钟 | 查询创建时间超过阈值（`pay.pay-timeout-cancel.minute`，运行时收敛到 10~1440，默认 1440）且无支付流水号的 NEW/PAYING 订单 → 置 `TIMEOUT_CANCEL` → SPI `updateOrderToTimeout` 通知订单模块取消 |
| `WxpayOrderSchedule` | 5 分钟 | 查询 24 小时内 PAYING 且支付流水号为空的微信订单 → 主动 `queryOrderV3` 查询 → 金额校验（元转分比较，不一致抛异常）→ 更新为 PAID → SPI `updateOrderToPaid`，兜底回调丢失 |

### PayOrderSpi 解耦机制

`PayOrderSpi` 由订单模块实现、支付模块可选注入（`@Autowired(required = false)`），支付模块不依赖订单模块具体实现：

| 方法 | 调用时机 |
|------|---------|
| `getOrderInfoForPay(orderNo)` | 发起支付/模拟支付/子单退款前获取订单支付信息（`OrderInfoForPay`，含金额、points、订单状态）；总单号查不到时按子单号查询（子单退款取子单 points） |
| `updateOrderToPaying(orderNo)` | 支付订单创建后，通知订单模块进入支付中 |
| `updateOrderToPaid(OrderPayResult)` | 支付回调成功 / 状态同步确认支付后，回写支付方式、支付流水号与支付时间 |
| `updateOrderToRefunded(orderNo)` | 微信退款回调成功后，通知订单模块退款完成 |
| `updateOrderToTimeout(orderNo)` | 超时取消后，通知订单模块取消订单 |

未实现 SPI 时：发起支付、模拟支付抛「订单信息查询服务未配置」，子单退款与定时任务抛「订单交互服务未配置」。实现示例见[功能集成](./integration)。

### 客户端缓存与配置变更联动

`WxpayClientCache` / `AlipayClientCache` 按租户编码懒加载并缓存渠道客户端（`WxPayService` / `AlipayClient`）与配置：

- 首次访问某租户时从配置表加载并校验必填项（缺失抛异常），构建客户端放入本地 Map；支付宝按 `isProd` 选择网关（1 → 正式网关 `openapi.alipay.com`，0 → 沙箱 `openapi-sandbox.dl.alipaydev.com`）
- 配置 REST 创建/更新/删除成功后调用 `clearCache()`：置空本实例缓存，并向 Redis 时间戳 key（1 分钟过期）写入变更时间
- 各实例以 12 秒轮询读取该时间戳，发现更新且本地缓存较旧（1 分钟内）时置空本地缓存，下次访问按最新配置重建——实现跨实例的配置变更联动

## 核心组件速查

| 组件 | 层 | 说明 |
|------|-----|------|
| Route | REST | 路由常量（`@Router(module="micro-pay", prefix="/micro-pay")`） |
| CustomPayOrderRest | REST | C 端支付：mock 支付、发起支付、支付状态查询 |
| PayorderRefundRest | REST | 管理端退款申请（总单/子单） |
| WxpayConfigRest / AlipayConfigRest | REST | 渠道配置 CRUD + 微信域名验证，变更后清客户端缓存 |
| WxpayNotifyRest / AlipayNotifyRest | REST | 渠道异步回调：验签、更新 PayOrder、SPI 通知 |
| ShopOrderService | Service | 下单/退款编排（含积分消费、失败补偿、开关控制） |
| PayOrderService | Service | pay_order 单表 CRUD、状态查询 |
| WxpayHelper / AlipayHelper | Helper | 渠道 SDK 封装：下单、关单、回调、退款、验签 |
| WxpayClientCache / AlipayClientCache | Cache | 渠道客户端按租户缓存 + Redis 跨实例刷新 |
| WxPayTimeoutSchedule / WxpayOrderSchedule | Schedule | 超时取消（5min）、微信支付状态同步（5min） |
| PayOrderSpi | SPI | 订单模块实现的支付-订单交互接口（可选注入） |
| PayConfig | Config | 定时任务开关、超时阈值、退款积分退还开关 |
