// React and the SDK are provided by the host's import map; no separate frontend build.
import { createElement as h, useState } from 'react'
import { SchemaForm, TargetMultiInput, usePluginContext, usePluginStatus } from '@luckylillia-dev/plugin-sdk/webui'

const TEST_ENDPOINT = '/api/release-notifier/test'

const gridCol = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0 }
const row = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }
const textStyle = { fontSize: 13, lineHeight: 1.6, margin: 0, overflowWrap: 'anywhere', minWidth: 0 }

function inactiveReason(plugin) {
  if (!plugin) return '正在读取插件状态...'
  if (plugin.disabled) return '启用更新播报插件后即可发送测试通知。'
  if (plugin.state === 'loading') return '插件正在启动，稍后可发送测试通知。'
  if (plugin.state === 'pending') return '插件正在等待依赖服务（Puppeteer 渲染服务），请先启用依赖插件。'
  if (plugin.state === 'failed') return '插件启动失败，请在插件列表查看错误并重载。'
  return '插件尚未运行，请检查插件状态。'
}

function TargetPickerField({ value, onChange, disabled }) {
  const ids = Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
  return h(TargetMultiInput, {
    kind: 'guild',
    value: ids,
    onChange,
    prefixPlatform: true,
    disabled,
    placeholder: '下拉选择群聊，或输入群号后回车添加',
    ariaLabel: '推送目标群白名单',
  })
}

function PushTester({ value }) {
  const ctx = usePluginContext()
  const plugin = usePluginStatus()
  const active = !!plugin && !plugin.disabled && plugin.state === 'active'
  const [sending, setSending] = useState(false)
  const [feedback, setFeedback] = useState(null)

  const hasTargets = Array.isArray(value?.targets) && value.targets.some(item => String(item ?? '').trim().length > 0)
  const hasWatch = Boolean(value?.watchCore || value?.watchMarketUpdates || value?.watchMarketNew)

  const sendTest = async () => {
    setSending(true)
    setFeedback(null)
    try {
      const result = await ctx.api(TEST_ENDPOINT, {
        method: 'POST',
        body: { config: value },
      })
      const items = Array.isArray(result.labels) && result.labels.length ? `（${result.labels.join('、')}）` : ''
      const suffix = result.failed > 0 ? `，另有 ${result.failed} 次发送失败` : ''
      const msg = `测试发送完成：共发出 ${result.sent} 条${items}${suffix}`
      setFeedback({ ok: true, text: msg })
      ctx.toast(msg, 'success')
    } catch (error) {
      const msg = error instanceof Error ? error.message : '发送测试通知失败'
      setFeedback({ ok: false, text: msg })
      ctx.toast(msg, 'error')
    } finally {
      setSending(false)
    }
  }

  return h('section', {
    'aria-label': '推送测试',
    className: 'rounded-xl border border-theme-divider',
    style: { ...gridCol, padding: 'clamp(12px, 3.5vw, 16px)', gap: 10 },
  },
    h('div', { style: { ...gridCol, gap: 4 } },
      h('h4', { className: 'text-sm font-semibold text-theme', style: { margin: 0 } }, '推送测试'),
      h('p', { className: 'text-theme-muted', style: textStyle },
        '按上方当前勾选的监控项和目标群，模拟本地旧版本号走完整拉取、渲染和推送流程，不会修改真实版本基线。'),
    ),
    !active
      ? h('p', { className: 'text-theme-muted', style: textStyle }, inactiveReason(plugin))
      : h('div', { style: { ...gridCol, gap: 8 } },
        h('div', { style: row },
          h('button', {
            type: 'button',
            className: 'btn-glass text-sm',
            disabled: sending || !hasTargets || !hasWatch,
            onClick: sendTest,
            style: { flexShrink: 0, whiteSpace: 'nowrap' },
          }, sending ? '正在拉取并发送测试...' : '发送测试通知'),
          !hasTargets
            ? h('span', { className: 'text-theme-muted', style: textStyle }, '请先在上方选择或添加推送目标群')
            : !hasWatch
              ? h('span', { className: 'text-theme-muted', style: textStyle }, '请至少开启一项监控内容')
              : null,
        ),
        feedback && h('p', {
          role: feedback.ok ? 'status' : 'alert',
          style: { ...textStyle, color: feedback.ok ? 'rgb(22 163 74)' : 'rgb(239 68 68)' },
        }, feedback.text),
      ),
  )
}

function ReleaseNotifierEditor({ value, onChange, schema, errors = {} }) {
  const { '': rootError, ...fieldErrors } = errors
  return h('div', { style: { ...gridCol, gap: 20 } },
    rootError && h('p', { role: 'alert', style: { ...textStyle, color: 'rgb(239 68 68)' } }, rootError),
    h(SchemaForm, { schema, value, onChange, errors: fieldErrors }),
    h(PushTester, { value }),
  )
}

export default function apply(ctx) {
  ctx.field('release-notifier-targets', TargetPickerField)
  ctx.config(ReleaseNotifierEditor)
}
