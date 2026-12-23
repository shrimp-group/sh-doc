# 功能使用

micro-pay 提供 C 端支付、管理端退款、渠道配置管理与渠道回调三类 REST 接口，前缀 `/micro-pay`。发起支付时订单信息经 `PayOrderSpi` 从订单模块获取，支付结果经回调验签后回写；集成方式见[功能集成](./integration)。

## REST 接口清单

### C 端支付（CustomPayOrderRest）

| 路径 | 方法 | Req | Resp | 用途 |
|------|------|-----|------|------|
| `/micro-pay/common/payorder/pay` | POST | PayOrderReq | PayOrderPayResp | 发起支付：按订单号创建支付订单并调渠道下单 |
| `/micro-pay/common/payorder/pay/mock` | POST | PayOrderMockPayReq | PayOrderMockPayResp | 模拟支付：不调渠道，下单即模拟回调成功（仅非生产环境） |
| `/micro-pay/common/payorder/status` | GET | PayOrderStatusReq | PayOrderStatusResp | 支付订单状态查询（校验当前用户归属） |

`PayOrderReq`：`orderNo`（必填）、`payMethod`（必填，ALI_PAY/WX_PAY/UNION_PAY/MOCK_PAY）、`terminalType`（必填校验，PC/H5/APP/WX/MINIAPP）。
`PayOrderPayResp`：`orderNo`、`outTradeNo`、`payStatus`、`payMethod`、`aliPayBody`（支付宝时返回，支付表单 HTML）、`prepayId` / `jsapiResult`（微信时返回，JSAPI 调起参数）。
`PayOrderStatusResp`：`orderNo`、`outTradeNo`、`payStatus`、`payMethod`、`payFlowNo`、`payTime`、`totalAmount`、`paymentAmount`。

### 管理端退款（PayorderRefundRest）

| 路径 | 方法 | Req | Resp | 用途 |
|------|------|-----|------|------|
| `/micro-pay/payorder/refund/apply` | POST | PayOrderRefundReq | String（退款结果说明） | 申请退款：`subOrderNo` 为空表示总单退款，非空表示子单退款 |

`PayOrderRefundReq`：`orderNo`（必填）、`reason`（退款原因，缺省「商家退款」）、`refundAmount`（本次退款金额，null 表示全单退款）、`refundNo`（本次退款单号，部分退款时为空则自动生成 `outTradeNo-R+时间戳`）、`subOrderNo`（子单号）。

仅 PAID/FINISHED 状态可退；渠道当前支持 WX_PAY 与 MOCK_PAY（其余渠道返回「暂未支持的退款方式，请联系商家」）。子单退款校验累计退款金额不超额（`refundedAmount + refundAmount ≤ paymentAmount`）。

### 渠道配置管理（WxpayConfigRest / AlipayConfigRest）

| 路径 | 方法 | Req | Resp | 用途 |
|------|------|-----|------|------|
| `/micro-pay/wxpay/config/page` | GET | WxpayConfigPageReq | PageData\<WxpayConfigPageResp\> | 微信支付配置分页查询 |
| `/micro-pay/wxpay/config/info` | GET | WxpayConfigInfoReq | WxpayConfigInfoResp | 微信支付配置详情 |
| `/micro-pay/wxpay/config/create` | POST | WxpayConfigCreateReq | WxpayConfigCreateResp | 创建微信支付配置 |
| `/micro-pay/wxpay/config/update` | POST | WxpayConfigUpdateReq | WxpayConfigUpdateResp | 更新微信支付配置（清客户端缓存） |
| `/micro-pay/wxpay/config/remove` | POST | WxpayConfigRemoveReq | Integer | 删除微信支付配置（清客户端缓存） |
| `/micro-pay/wxpay/config/verify/MP_verify_{verifySign}.txt` | GET | 路径参数 verifySign | 文本（豁免 Resp 封装） | 微信支付服务器域名验证 |
| `/micro-pay/alipay/config/page` | GET | AlipayConfigPageReq | PageData\<AlipayConfigPageResp\> | 支付宝配置分页查询 |
| `/micro-pay/alipay/config/info` | GET | AlipayConfigInfoReq | AlipayConfigInfoResp | 支付宝配置详情 |
| `/micro-pay/alipay/config/create` | POST | AlipayConfigCreateReq | AlipayConfigCreateResp | 创建支付宝配置（`isProd` 缺省置 1） |
| `/micro-pay/alipay/config/update` | POST | AlipayConfigUpdateReq | AlipayConfigUpdateResp | 更新支付宝配置（清客户端缓存） |
| `/micro-pay/alipay/config/remove` | POST | AlipayConfigRemoveReq | Integer | 删除支付宝配置（清客户端缓存） |

### 渠道异步回调（WxpayNotifyRest / AlipayNotifyRest）

由微信/支付宝服务器调用，按渠道协议返回原生响应，豁免 Req/Resp 封装：

| 路径 | 方法 | 用途 |
|------|------|------|
| `/micro-pay/public/wxpay/notify/{tenantCode}/{appid}` | POST | 微信支付回调：验签解密 → 更新 PAID → SPI 通知 |
| `/micro-pay/public/wxpay/refund/notify/{tenantCode}/{appid}` | POST | 微信退款回调：验签 → 更新 REFUNDED → SPI 通知 |
| `/micro-pay/public/alipay/notify/{tenantCode}/{appid}` | POST | 支付宝回调：RSA 验签 → 更新 PAID/FINISHED → SPI 通知 |

回调地址写入渠道配置的 `notifyUrl` / `refundNotifyUrl`，`{tenantCode}` / `{appid}` 按实际租户与应用替换。

## 支付使用流程

```text
1. 订单模块创建订单（状态 NEW），前端拿到 orderNo
2. 前端调 POST /micro-pay/common/payorder/pay
   body: { "orderNo": "订单号", "payMethod": "WX_PAY", "terminalType": "MINIAPP" }
3. 后端经 SPI 获取订单信息、创建支付订单（PAYING）、消费积分、调渠道下单
4. 前端按 payMethod 处理响应：
   - WX_PAY：取 jsapiResult（含 prepayId），在公众号/小程序内调起支付
   - ALI_PAY：页面输出 aliPayBody 表单，提交后跳转支付宝收银台
5. 支付结果由渠道异步回调更新（PAYING → PAID），并经 SPI 通知订单模块
6. 前端轮询 GET /micro-pay/common/payorder/status?orderNo=xxx 兜底确认
```

同一订单重复发起支付：未更换支付方式时沿用原单、`outTradeNo` 序号递增；更换支付方式时旧单关单取消（置 CANCEL）后重建。订单状态非 NEW/PAYING/PAYERROR 时拒绝发起支付。

## 支付状态查询

```text
GET /micro-pay/common/payorder/status?orderNo=xxx
```

返回当前用户的支付订单状态（非本人订单报「您无权查看此订单信息」）。`payStatus` 取值见 `PayStatus` 枚举：NEW / PAYING / PAYERROR / ORDERNOTEXIST / CLOSED / CANCEL / PAID / REFUNDING / REFUNDED / FINISHED；微信回调丢失时由定时任务每 5 分钟主动同步，PAID 状态最迟 5 分钟内可见。

## mock 支付

```text
POST /micro-pay/common/payorder/pay/mock
body: { "orderNo": "订单号", "payMethod": "MOCK_PAY" }
```

- 不调用支付平台，创建支付订单后同步模拟回调：生成支付流水号（前缀 `pay_flow_`）、置 PAID 并经 SPI 通知订单模块，一步到位
- 仅限非生产环境：PROD 环境接口直接拒绝，`payMethod` 必须为 `MOCK_PAY`
- 用于联调测试与无商户账号环境走通「下单 → 支付 → 订单状态流转」全链路；退款流程同样支持 MOCK_PAY（直接置 REFUNDED 并累计已退金额）

## 退款使用流程

```text
总单退款（全额）：POST /micro-pay/payorder/refund/apply
body: { "orderNo": "订单号", "reason": "用户申请退款" }
  → subOrderNo 为空：退还全部积分（开关控制）+ 渠道全单退款，refundedAmount 置为实付金额

子单退款（部分）：POST /micro-pay/payorder/refund/apply
body: { "orderNo": "订单号", "subOrderNo": "子单号", "refundAmount": 10.00, "refundNo": "退款单号" }
  → 按子单 points 退还积分（开关控制）+ 渠道部分退款，refundedAmount 累加
```

- 微信退款为异步处理：申请成功后状态先保持 PAID，微信退款回调到达后置 REFUNDED 并经 SPI 通知订单模块
- 积分退还开关 `pay.points-refund-on-refund.enable=0` 时跳过积分退还、仅退现金；支付失败补偿不受此开关控制

## 超时自动取消

定时任务 `WxPayTimeoutSchedule` 每 5 分钟执行：创建时间超过阈值（`pay.pay-timeout-cancel.minute`，默认 1440 分钟，收敛到 10~1440）且无支付流水号的 NEW/PAYING 订单，置为 `TIMEOUT_CANCEL` 并经 SPI `updateOrderToTimeout` 通知订单模块取消。任务开关 `pay.pay-timeout-cancel.enable`，默认启用，无需人工触发。

## 渠道开通指引

### 支付宝渠道

- 用途：支持用户使用支付宝进行支付
- 对接方：支付宝开放平台（蚂蚁金服）
- 申请地址：<https://open.alipay.com/platform/home.htm>

申请通过后，获取以下配置项，经 `POST /micro-pay/alipay/config/create` 写入 `pay_alipay_config` 表：

| 配置项 | 说明 |
|---|---|
| appId | 应用 ID |
| merchantPrivateKey | 商户私钥 |
| alipayPublicKey | 支付宝公钥 |
| appPublicKey | 应用公钥 |
| notifyUrl / returnUrl | 异步通知路径 / 同步跳转路径（需含 `{tenantCode}/{appid}` 路径） |
| isProd | 1 使用正式网关，0 使用沙箱网关 |

### 微信支付渠道

需准备微信支付商户号及 V3 接入材料：

- `mchId`：微信支付商户号
- 商户密钥：V3 的 APIv3 密钥（`mchV3Key`）
- 商户 API 证书：`apiclient_key.pem`（写入 `apiclientKey`）、`apiclient_cert.pem`（写入 `apiclientCert`）、证书序列号（`mchCertSerialNo`）

开通步骤：

1. 关联运营主体：关联公众号或小程序
2. 开通 JSAPI 支付
3. 配置支付授权目录，如 `https://h5.example.com/pay/`

完成后经 `POST /micro-pay/wxpay/config/create` 写入 `pay_wxpay_config` 表（`appId`、`mchId`、`mchV3Key`、`apiclientKey`、`apiclientCert`、`mchCertSerialNo`、`notifyUrl`、`returnUrl`、`refundNotifyUrl`）。若微信要求域名验证，将验证文件对应的 `verifySign` 一并写入配置，微信平台即可通过 `GET /micro-pay/wxpay/config/verify/MP_verify_{verifySign}.txt` 完成验证。
