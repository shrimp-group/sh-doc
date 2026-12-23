# 功能集成

micro-pay 以 Spring Boot 自动装配方式接入：引入 `com.wkclz.microapp:micro-pay` 依赖、建三张支付表、实现 `PayOrderSpi` 即可获得完整支付能力。渠道配置不在 yaml 中维护，而是通过 REST 接口写入数据库表。

## 1. Maven 依赖引入

在主应用的 `pom.xml` 中添加以下依赖：

```xml
<dependency>
    <groupId>com.wkclz.microapp</groupId>
    <artifactId>micro-pay</artifactId>
</dependency>
```

版本由父工程 `com.wkclz.microapp:sh-microapp` 统一管理（`${revision}`），引入时无需（也不应）显式声明 `<version>`。模块传递引入以下依赖，无需单独添加：

| 依赖 | 用途 |
|------|------|
| `sh-redis` | RedisHelper、RedisIdGenerator（支付流水号生成）、Redis Pub/Sub 时间戳（客户端缓存刷新） |
| `micro-points` | 积分消费与退款（`PointsConsumeService.consume` / `releaseConsume`、`PointsRefundService.refund`） |
| `alipay-sdk-java` | 支付宝 SDK（AlipayClient、AlipaySignature 验签） |
| `weixin-java-pay` | 微信支付 SDK（WxPayService、V3 接口） |

## 2. 建表与自动装配

在业务库建三张表（DDL 见[设计思路](./design#数据模型)）：`pay_order`、`pay_wxpay_config`、`pay_alipay_config`。

模块经 Spring Boot 自动配置机制生效（`META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports`），无需手动配置：

```java
@Configuration
@MapperScan({"com.wkclz.micro.pay.mapper"})
@ComponentScan(basePackages = {"com.wkclz.micro.pay"})
public class PayAutoConfig {
}
```

自动扫描 `com.wkclz.micro.pay` 包下的 REST / Service / Helper / Cache / Schedule 组件与 Mapper，引入依赖即可使用。

## 3. 实现 PayOrderSpi

`PayOrderSpi` 是支付模块与订单模块的唯一交互契约，由订单模块实现并注册为 Spring Bean（支付模块可选注入，未实现时发起支付/退款/定时任务抛异常）。接口定义五个方法：

| 方法 | 语义 |
|------|------|
| `getOrderInfoForPay(orderNo)` | 查询订单支付信息，返回 `OrderInfoForPay`（订单号、用户/租户编码、总金额/优惠金额/支付金额、points、订单描述、订单状态）；订单不存在返回 null |
| `updateOrderToPaying(orderNo)` | 更新订单状态为支付中 |
| `updateOrderToPaid(OrderPayResult)` | 更新订单支付成功（回写支付方式、支付流水号 `payFlowNo`、支付时间） |
| `updateOrderToRefunded(orderNo)` | 更新订单退款成功 |
| `updateOrderToTimeout(orderNo)` | 更新订单支付超时（取消订单） |

对接示例（骨架，完整实现可参考 sh-oms 的 `com.wkclz.oms.spi.PayOrderFacade`）：

```java
@Slf4j
@Component
public class ShopPayOrderSpi implements PayOrderSpi {

    @Autowired
    private ShopOrderService shopOrderService;   // 订单模块自身的订单服务

    @Override
    public OrderInfoForPay getOrderInfoForPay(String orderNo) {
        log.info("获取订单支付信息, orderNo={}", orderNo);
        // 先按总单号查询；查不到再按子单号查询（子单退款场景取子单 points）
        ShopOrder order = shopOrderService.getByOrderNo(orderNo);
        if (order == null) {
            throw ValidationException.of("订单不存在!");
        }
        OrderInfoForPay info = new OrderInfoForPay();
        info.setOrderNo(order.getOrderNo());
        info.setUserCode(order.getUserCode());
        info.setTenantCode(order.getTenantCode());
        info.setTotalAmount(order.getTotalAmount());
        info.setDiscountAmount(order.getDiscountAmount());
        info.setPaymentAmount(order.getPaymentAmount());
        info.setPoints(order.getPoints() == null ? BigDecimal.ZERO : order.getPoints());
        info.setOrderDesc(order.getOrderDesc());
        info.setOrderStatus(order.getOrderStatus());
        return info;
    }

    @Override
    public void updateOrderToPaying(String orderNo) {
        // 校验订单状态后置为 PAYING
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void updateOrderToPaid(OrderPayResult payResult) {
        log.info("更新订单为已支付, payResult={}", payResult);
        ShopOrder order = shopOrderService.getByOrderNo(payResult.getOrderNo());
        order.setOrderStatus("PAID");
        order.setPayMethod(payResult.getPayMethod());
        order.setPayFlowNo(payResult.getPayFlowNo());
        order.setPayTime(payResult.getPayTime());
        shopOrderService.updateByIdSelective(order);
    }

    @Override
    public void updateOrderToRefunded(String orderNo) {
        // 订单状态置为 REFUNDED
    }

    @Override
    public void updateOrderToTimeout(String orderNo) {
        // 订单支付超时，取消订单
    }
}
```

实现要点：

- `getOrderInfoForPay` 需兼容总单号与子单号两种入参（子单退款时支付模块以子单号调用，取子单 `points`）
- `updateOrderToPaid` 等写操作建议加事务与幂等/状态校验（如订单已非 PAYING/PAYERROR 时跳过），回调可能重复到达
- 支付成功后订单模块可继续后续履约流程（发货、积分入账等），支付模块不感知

## 4. 支付渠道配置管理

微信/支付宝渠道配置**持久化于数据库表**（`pay_wxpay_config` / `pay_alipay_config`），不通过 yaml 配置：

- 配置按租户隔离（`tenant_code`），每租户一条；客户端（`WxPayService` / `AlipayClient`）按租户自动构建并缓存
- 经管理端 REST 接口维护：分页查询、详情、创建、更新、删除（端点见[使用指南](./usage)）；创建/更新/删除成功后自动清理客户端缓存，并经 Redis 时间戳通知其他实例 12 秒内刷新
- 微信配置必填：`appId`、`mchId`、`mchV3Key`、`notifyUrl`、`returnUrl`；API 证书以 pem 文本内容存于 `apiclientKey` / `apiclientCert`（配套 `mchCertSerialNo`）
- 支付宝配置：`appId`、`merchantPrivateKey`、`alipayPublicKey`、`appPublicKey`、`notifyUrl`、`returnUrl`、`signType`（默认 RSA2）、`charset`（默认 UTF-8）；`isProd=0` 使用沙箱网关，默认 1 正式网关
- 回调地址需包含租户与应用占位路径：`…/micro-pay/public/wxpay/notify/{tenantCode}/{appid}`、`…/micro-pay/public/alipay/notify/{tenantCode}/{appid}`、微信退款 `…/micro-pay/public/wxpay/refund/notify/{tenantCode}/{appid}`

## 5. 配置项

模块自身仅暴露以下 yaml 配置项（均有默认值，可不配置）：

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `pay.wxpay.pay-status-sync.enable` | `1` | 微信支付状态同步定时任务开关（1=启用） |
| `pay.pay-timeout-cancel.enable` | `1` | 超时未支付订单自动取消定时任务开关（1=启用） |
| `pay.pay-timeout-cancel.minute` | `1440` | 超时取消阈值（分钟），运行时收敛到 10~1440 |
| `pay.points-refund-on-refund.enable` | `1` | 退款时是否退还积分（1=启用）；仅控制退款环节，支付失败补偿不受此开关控制 |

定时任务依赖宿主的 `@EnableScheduling`，调度线程池按框架既有约定配置。
