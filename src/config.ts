import { Schema } from '@luckylillia-dev/plugin-sdk'

export interface Config {
  targets: string[]
  watchCore: boolean
  watchMarketUpdates: boolean
  watchMarketNew: boolean
  includePrerelease: boolean
  intervalMinutes: number
  cardWidth: number
  maxHeight: number
  sendDelayMs: number
}

export const Config: Schema<Config> = Schema.object({
  targets: Schema.array(Schema.string())
    .role('release-notifier-targets')
    .default([])
    .description('推送目标群白名单，可从下拉列表选择群聊，或手动输入群号 / platform:channelId'),
  watchCore: Schema.boolean()
    .default(true)
    .description('监控 LLBot 新版本发布'),
  watchMarketUpdates: Schema.boolean()
    .default(true)
    .description('监控插件市场已有插件的新版本更新'),
  watchMarketNew: Schema.boolean()
    .default(true)
    .description('监控插件市场新上架的插件'),
  includePrerelease: Schema.boolean()
    .default(false)
    .description('监控 LLBot 时是否包含预发布（next）版本'),
  intervalMinutes: Schema.number()
    .min(1)
    .max(1440)
    .step(1)
    .default(10)
    .description('定时检查间隔（分钟）'),
  cardWidth: Schema.number()
    .min(480)
    .max(1200)
    .step(10)
    .default(760)
    .description('更新通知卡片宽度（CSS 像素）'),
  maxHeight: Schema.number()
    .min(0)
    .max(20000)
    .step(100)
    .default(3200)
    .description('卡片最大高度（CSS 像素，0 表示不限制）'),
  sendDelayMs: Schema.number()
    .min(0)
    .max(30000)
    .step(100)
    .default(1200)
    .description('同时推送多张卡片时的发送间隔（毫秒）'),
})
