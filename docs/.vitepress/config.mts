import { withMermaid } from 'vitepress-plugin-mermaid';

// https://vitepress.dev/reference/site-config
export default withMermaid({
  title: "sh-doc",
  description: "Document",
  ignoreDeadLinks: 'localhostLinks',
  head: [
    ['link', {rel: 'icon', href: '/favicon.svg'}],
    ['script', {}, `
          window._hmt = window._hmt || [];
          (function() {
            var hm = document.createElement("script");
            hm.src = "https://hm.baidu.com/hm.js?a8aaa98052162ba50aab9c3ac7807e50";
            var s = document.getElementsByTagName("script")[0];
            s.parentNode.insertBefore(hm, s);
          })();
      `,],
  ],
  themeConfig: {
    logo: '/favicon.svg',
    search: {
      provider: 'local'
    },
    lastUpdated: {
      text: '最近更新',
    },
    docFooter: {
      prev: '前一篇',
      next: '后一篇'
    },
    nav: [
      {text: 'Home', link: '/'},
      {text: '规范', link: '/standard/'},
      {text: '后端框架', link: '/backend-framework/'},
      {text: '前端框架', link: '/frontend-framework/'},
      {text: '权限', link: '/iam/'},
      {
        text: '微模块',
        items: [
          {text: '概述', link: '/micro/'},
          {text: '审计服务', link: '/micro/micro-audit/'},
          {text: '业务编排', link: '/micro/micro-dag/'},
          {text: '字典服务', link: '/micro/micro-dict/'},
          {text: '文件服务', link: '/micro/micro-fileos/'},
          {text: '表单服务', link: '/micro/micro-form'},
          {text: '函数服务', link: '/micro/micro-fun'},
          {text: 'K8s服务', link: '/micro/micro-k8s/'},
          {text: '脱敏服务', link: '/micro/micro-mask/'},
          {text: '消息服务', link: '/micro/micro-msg/'},
          {text: '支付服务', link: '/micro/micro-pay/'},
          {text: 'PDF服务', link: '/micro/micro-pdf/'},
          {text: '报表服务', link: '/micro/micro-report/'},
          {text: '关联检查', link: '/micro/micro-rmcheck'},
          {text: '序列服务', link: '/micro/micro-seq/'},
          {text: '动态数据源', link: '/micro/micro-ds/'},
          {text: '短网址', link: '/micro/micro-shorturl/'},
          {text: '微信公众号', link: '/micro/micro-wxmp'},
        ]
      },
      {text: '商城', link: '/mall/'},
      {text: '小程序', link: '/miniapp/'},
      {
        text: '归档',
        items: [
          {text: '代码生成', link: '/archive/generator/'},
          {text: '规则引擎（LiteFlow）', link: '/archive/micro-liteflow'},
        ]
      },
      {
        text: '关于',
        items: [
          { text: '关于本项目', link: '/about/' },
          { text: '个人空间', link: 'https://doc.wkclz.com' },
        ]
      },

    ],
    sidebar: {
      // 规范 - 每个页面独立 sidebar
      '/standard/': [
        {
          text: '规范',
          items: [
            {text: '概述', link: '/standard/'},
            {text: '前端规范', link: '/standard/frontend'},
            {text: '后端规范', link: '/standard/backend'},
            {text: '数据库规范', link: '/standard/database'},
            {text: 'Git 规范', link: '/standard/git'},
            {text: '运维规范', link: '/standard/ops'},
            {text: 'API 规范', link: '/standard/api'},
            {text: '安全规范', link: '/standard/security'},
            {text: '文档规范', link: '/standard/document'},
            {text: '架构规范', link: '/standard/architecture'},
            {text: '日志规范', link: '/standard/logging'},
            {text: 'AI编程范式', link: '/standard/ai-paradigm'},
            {text: 'AI编程实践', link: '/standard/ai-practice'},
            {text: 'Harness 工程', link: '/standard/harness'},
          ]
        },
      ],
      // 框架 - 每个页面独立 sidebar
      '/backend-framework/': [
        {
          text: '后端框架',
          items: [
            {text: '概述', link: '/backend-framework/'},
            {text: 'Parent 父工程', link: '/backend-framework/parent'},
            {text: 'BOM 物料清单', link: '/backend-framework/bom'},
            {text: 'Tool 工具模块', link: '/backend-framework/tool'},
            {text: 'Core 核心模块', link: '/backend-framework/core'},
            {text: 'ORM 持久框架', link: '/backend-framework/orm'},
            {text: 'Redis 缓存', link: '/backend-framework/redis'},
            {text: 'Web 增强模块', link: '/backend-framework/web'},
            {text: 'MQTT 消息队列', link: '/backend-framework/mqtt'},
            {text: 'Spring 扩展模块', link: '/backend-framework/spring'},
            {text: 'XXL-Job 定时任务', link: '/backend-framework/xxljob'},
          ]
        },
      ],
      // 前端框架 - 每个页面独立 sidebar
      '/frontend-framework/': [
        {
          text: '前端框架',
          items: [
            {text: '概述', link: '/frontend-framework/'},
            {text: 'ui-core 核心包', link: '/frontend-framework/ui-core'},
            {text: '示例工程', link: '/frontend-framework/demos'},
            {text: '接入实践', link: '/frontend-framework/practice'},
            {text: '拆解指南', link: '/frontend-framework/split-guide'},
          ]
        },
      ],
      // 权限 - 每个页面独立 sidebar
      '/iam/': [
        {
          text: '权限',
          items: [
            {text: '概述', link: '/iam/'},
            {text: '快速开始', link: '/iam/quick-start'},
            {text: '部署指南', link: '/iam/deployment'},
            {text: '管理后台', link: '/iam/iam-admin'},
            {text: '后台启动器', link: '/iam/iam-admin-starter'},
            {text: '后台界面', link: '/iam/iam-admin-ui'},
            {text: '公共模块', link: '/iam/iam-common'},
            {text: '会话模块', link: '/iam/iam-session'},
            {text: '门户登录', link: '/iam/iam-portal'},
            {text: '登录启动器', link: '/iam/iam-portal-starter'},
            {text: '登录界面', link: '/iam/iam-portal-ui'}
          ]
        }
      ],

      // 微模块 - 每个页面独立 sidebar
      '/micro/': [
        {
          text: '微模块',
          items: [{text: '概述', link: '/micro/'}]
        },
      ],
      '/micro/micro-audit/': [
        {
          text: '审计服务',
          items: [
            {text: '概述', link: '/micro/micro-audit/'},
            {text: '设计思路', link: '/micro/micro-audit/design'},
            {text: '功能集成', link: '/micro/micro-audit/integration'},
            {text: '使用指南', link: '/micro/micro-audit/usage'},
          ]
        },
      ],
      '/micro/micro-dag/': [
        {
          text: '业务编排',
          items: [
            {text: '概述', link: '/micro/micro-dag/'},
            {text: '设计思路', link: '/micro/micro-dag/design'},
            {text: '功能集成', link: '/micro/micro-dag/integration'},
            {text: '后端使用', link: '/micro/micro-dag/usage'},
            {text: '编排运营指南', link: '/micro/micro-dag/operations'},
          ]
        },
      ],
      '/micro/micro-dict/': [
        {
          text: '字典服务',
          items: [
            {text: '概述', link: '/micro/micro-dict/'},
            {text: '设计思路', link: '/micro/micro-dict/design'},
            {text: '功能集成', link: '/micro/micro-dict/integration'},
            {text: '后端使用', link: '/micro/micro-dict/backend-usage'},
            {text: '前端使用', link: '/micro/micro-dict/frontend-usage'},
            {text: '高级配置', link: '/micro/micro-dict/advanced'},
          ]
        },
      ],
      '/micro/micro-fileos/': [
        {
          text: '文件服务',
          items: [
            {text: '概述', link: '/micro/micro-fileos/'},
            {text: '设计思路', link: '/micro/micro-fileos/design'},
            {text: '功能集成', link: '/micro/micro-fileos/integration'},
            {text: '服务商', link: '/micro/micro-fileos/storage-providers'},
            {text: '后端使用', link: '/micro/micro-fileos/backend-usage'},
            {text: '前端使用', link: '/micro/micro-fileos/frontend-usage'},
            {text: '配置指南', link: '/micro/micro-fileos/configuration'},
          ]
        },
      ],
      '/micro/micro-form': [
        {
          text: '微模块',
          items: [{text: '表单服务', link: '/micro/micro-form'}]
        },
      ],
      '/micro/micro-fun': [
        {
          text: '微模块',
          items: [{text: '函数服务', link: '/micro/micro-fun'}]
        },
      ],
      '/micro/micro-k8s/': [
        {
          text: 'K8s 服务',
          items: [
            {text: '概述', link: '/micro/micro-k8s/'},
            {text: '设计思路', link: '/micro/micro-k8s/design'},
            {text: '功能集成', link: '/micro/micro-k8s/integration'},
            {text: '后端使用', link: '/micro/micro-k8s/backend-usage'},
            {text: '前端使用', link: '/micro/micro-k8s/frontend-usage'},
          ]
        },
      ],
      '/micro/micro-mask/': [
        {
          text: '脱敏服务',
          items: [
            {text: '概述', link: '/micro/micro-mask/'},
            {text: '设计思路', link: '/micro/micro-mask/design'},
            {text: '功能集成', link: '/micro/micro-mask/integration'},
            {text: '使用指南', link: '/micro/micro-mask/usage'},
          ]
        },
      ],
      '/micro/micro-msg/': [
        {
          text: '消息服务',
          items: [
            {text: '概述', link: '/micro/micro-msg/'},
            {text: '设计思路', link: '/micro/micro-msg/design'},
            {text: '功能集成', link: '/micro/micro-msg/integration'},
            {text: '使用指南', link: '/micro/micro-msg/usage'},
          ]
        },
      ],
      '/micro/micro-pay/': [
        {
          text: '支付服务',
          items: [
            {text: '概述', link: '/micro/micro-pay/'},
            {text: '设计思路', link: '/micro/micro-pay/design'},
            {text: '功能集成', link: '/micro/micro-pay/integration'},
            {text: '使用指南', link: '/micro/micro-pay/usage'},
          ]
        },
      ],
      '/micro/micro-pdf/': [
        {
          text: 'PDF 服务',
          items: [
            {text: '概述', link: '/micro/micro-pdf/'},
            {text: '设计思路', link: '/micro/micro-pdf/design'},
            {text: '功能集成', link: '/micro/micro-pdf/integration'},
            {text: '使用指南', link: '/micro/micro-pdf/usage'},
          ]
        },
      ],
      '/micro/micro-report/': [
        {
          text: '报表服务',
          items: [
            {text: '概述', link: '/micro/micro-report/'},
            {text: '设计思路', link: '/micro/micro-report/design'},
            {text: '功能集成', link: '/micro/micro-report/integration'},
            {text: '使用指南', link: '/micro/micro-report/usage'},
          ]
        },
      ],
      '/micro/micro-rmcheck': [
        {
          text: '微模块',
          items: [{text: '关联检查', link: '/micro/micro-rmcheck'}]
        },
      ],
      '/micro/micro-seq/': [
        {
          text: '序列服务',
          items: [
            {text: '概述', link: '/micro/micro-seq/'},
            {text: '设计思路', link: '/micro/micro-seq/design'},
            {text: '功能集成', link: '/micro/micro-seq/integration'},
            {text: '使用指南', link: '/micro/micro-seq/usage'},
          ]
        },
      ],
      '/micro/micro-ds/': [
        {
          text: '动态数据源',
          items: [
            {text: '概述', link: '/micro/micro-ds/'},
            {text: '设计思路', link: '/micro/micro-ds/design'},
            {text: '功能集成', link: '/micro/micro-ds/integration'},
            {text: '使用指南', link: '/micro/micro-ds/usage'},
          ]
        },
      ],
      '/micro/micro-shorturl/': [
        {
          text: '短网址',
          items: [
            {text: '概述', link: '/micro/micro-shorturl/'},
            {text: '设计思路', link: '/micro/micro-shorturl/design'},
            {text: '功能集成', link: '/micro/micro-shorturl/integration'},
            {text: '后端使用', link: '/micro/micro-shorturl/backend-usage'},
            {text: '管理端使用', link: '/micro/micro-shorturl/frontend-usage'},
          ]
        },
      ],
      '/micro/micro-wxmp': [
        {
          text: '微模块',
          items: [{text: '微信公众号', link: '/micro/micro-wxmp'}]
        },
      ],
      '/miniapp/': [
        {
          text: '小程序',
          items: [
            {text: '概述', link: '/miniapp/'},
            {text: '设计思路', link: '/miniapp/design'},
            {text: '功能集成', link: '/miniapp/integration'},
            {text: '后端使用', link: '/miniapp/backend-usage'},
            {text: '小程序端使用', link: '/miniapp/frontend-usage'},
          ]
        },
      ],
      // 商城 - 每个页面独立 sidebar
      '/mall/': [
        {
          text: '商城',
          items: [
            {text: '概述', link: '/mall/'},
            {text: '商品模块', link: '/mall/pms'},
            {text: '订单模块', link: '/mall/oms'},
            {text: '管理端前端', link: '/mall/pms-ui'}
          ]
        },
      ],

      // 归档 - 每个页面独立 sidebar
      '/archive/generator/': [
        {
          text: '代码生成',
          items: [
            {text: '概述', link: '/archive/generator/'},
            {text: '数据源维护', link: '/archive/generator/datasource'},
            {text: '模板维护', link: '/archive/generator/template'},
            {text: '项目维护', link: '/archive/generator/project'},
            {text: '项目接入及使用方法', link: '/archive/generator/usage'},
            {text: '客户端', link: '/archive/generator/generator-client'},
            {text: '服务端', link: '/archive/generator/generator-server'},
            {text: '服务启动器', link: '/archive/generator/generator-server-starter'},
            {text: '生成器界面', link: '/archive/generator/generator-ui'}
          ]
        },
      ],
      '/archive/micro-liteflow': [
        {
          text: '归档',
          items: [{text: '规则引擎（LiteFlow）', link: '/archive/micro-liteflow'}]
        },
      ],
    },
    editLink: {
      text: '编辑此页面',
      pattern: 'https://github.com/shrimp-group/sh-doc/edit/main/docs/:path'
    },
    socialLinks: [
      {icon: 'github', link: 'https://github.com/shrimp-group'}
    ],
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2016-present Shrimp Workstudio'
    }
  }
})
