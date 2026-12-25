# 关联检查

Micro-RmCheck 是数据关联检查微服务模块，提供数据删除前的关联检查功能。

## 功能特性

- 关联检查：检查数据是否被引用
- 规则配置：灵活的配置规则
- 批量检查：支持批量检查
- 异常提示：友好的错误提示

## 快速开始

### 添加依赖

```xml
<dependency>
    <groupId>com.wkclz.micro</groupId>
    <artifactId>micro-rmcheck</artifactId>
</dependency>
```

## 数据表

包含 `rm_check_rule`（删除检查规则）、`rm_check_rule_item`（删除检查规则-检查项）两张表。

```sql
CREATE TABLE rm_check_rule (
    id          bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    enable_flag int             NOT NULL DEFAULT '1'                                           COMMENT '状态',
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
    KEY idx_table_name (table_name) USING BTREE,
    KEY idx_rule_code (rule_code),
    KEY idx_column_name (column_name)
) ENGINE=InnoDB COMMENT = '删除检查规则';

CREATE TABLE rm_check_rule_item (
    id             bigint unsigned NOT NULL AUTO_INCREMENT                                        COMMENT 'ID',

    -- 以下是业务字段
    rule_code      varchar(31)     NOT NULL DEFAULT ''                                            COMMENT '规则编码',
    notice_message varchar(255)             DEFAULT NULL                                          COMMENT '提示信息',
    enable_flag    int             NOT NULL DEFAULT '1'                                           COMMENT '状态',
    -- 以上是业务字段

    sort           int             NOT NULL DEFAULT '0'                                           COMMENT '排序',
    create_time    datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP                             COMMENT '创建时间',
    create_by      varchar(31)              DEFAULT 'nobody'                                      COMMENT '创建人',
    update_time    datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
    update_by      varchar(31)              DEFAULT 'nobody'                                      COMMENT '更新人',
    remark         varchar(255)             DEFAULT NULL                                          COMMENT '备注',
    version        int             NOT NULL DEFAULT '0'                                           COMMENT '版本号',
    deleted        bigint unsigned NOT NULL DEFAULT '0'                                           COMMENT '软删除标记',

    PRIMARY KEY (id) USING BTREE,
    KEY idx_rule_code (rule_code) USING BTREE,
    KEY idx_check_table_name (check_table_name),
    KEY idx_check_column_name (check_column_name)
) ENGINE=InnoDB COMMENT = '删除检查规则-检查项';
```

> 注：原 SQL 用 `status`（默认 1，删除时填充时间戳）承担软删标记，现已规范为 `deleted`；原 SQL 中 `rule_code`、`table_name`、`column_name`、`check_table_name`、`check_column_name` 缺少类型定义，均按原文保留。

## 使用

```java
public class SeqDemo {

  @Autowired
  private RmCheckApi rmCheckApi;

  public void test() {
    // 前置检查逻辑
    rmCheckApi.check(RmCheckRule.class, rule);
    // 后置删除逻辑
  }

}
```

## 工作原理

1. 从类中获取到表名（必需使用标准命名）
2. 获取当前表的所有检查规则
3. 通过检查规则内的字段配置，反射获取需要检查的 value
4. 从检查项中，获得其他表和字段信息
5. 从其他表和字段中，深度获取此 value 值
6. 若成功获取，则拦截删除，提示用户先进行关联数据处理

## 界面入口

- [sh-demo-ui](https://github.com/shrimp-group/sh-demo-ui) 项目中的【配置管理 / 删除检查项】
