// React and the SDK are provided by the host's import map; no separate frontend build.
import { createElement as h, useState } from 'react'
import { SchemaForm, usePluginContext, usePluginStatus } from '@luckylillia-dev/plugin-sdk/webui'

const TEST_ENDPOINT = '/api/release-notifier/test'

const TEST_OPTIONS = [
  { id: 'core', label: '本体更新' },
  { id: 'plugin-update', label: '插件更新' },
  { id: 'plugin-new', label: '新插件上架' },
]

const gridCol = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0 }
const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }
const textStyle = { fontSize: 13, lineHeight: 1.6, margin: 0, overflowWrap: 'anywhere', minWidth: 0 }

function inactiveReason(plugin) {
  if (!plugin) return '正在读取插件状态...'
  if (plugin.disabled) return '启用更新播报插件后即可发送测试通知。'
  if (plugin.state === 'loading') return '插件正在启动，稍后可发送测试通知。'
  if (plugin.state === 'pending') return '插件正在等待依赖服务（Puppeteer 渲染服务），请先启用依赖插件。'
  if (plugin.state === 'failed') return '插件启动失败，请在插件列表查看错误并重载。'
  return '插件尚未运行，请检查插件状态。'
}

function PushTester({ value }) {
  const ctx = usePluginContext()
  const plugin = usePluginStatus()
  const active = !!plugin && !plugin.disabled && plugin.state === 'active'
  const [kind, setKind] = useState('core')
  const [sending, setSending] = useState(false)
  const [feedback, setFeedback] = useState(null)

  const hasTargets = Array.isArray(value?.targets) && value.targets.some(item => String(item ?? '').trim().length > 0)

  const sendTest = async () => {
    setSending(true)
    setFeedback(null)
    try {
      const result = await ctx.api(TEST_ENDPOINT, {
        method: 'POST',
        body: { kind, config: value },
      })
      const mode = result.renderedImage ? '卡片图片' : '纯文本（渲染降级）'
      const msg = `已向 ${result.sent} 个目标发送测试${mode}：${result.label}${result.failed > 0 ? `（另有 ${result.failed} 个失败）` : ''}`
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
    style: { ...gridCol, padding: 'clamp(12px, 3.5vw, 16px)', gap: 12 },
  },
    h('div', { style: { ...gridCol, gap: 4 } },
      h('h4', { className: 'text-sm font-semibold text-theme', style: { margin: 0 } }, '推送测试'),
      h('p', { className: 'text-theme-muted', style: textStyle },
        '使用上方当前填写的目标群和卡片配置，以模拟旧版本号的方式走完整拉取、渲染和推送流程，不会修改已记录的真实版本基线。'),
    ),
    !active
      ? h('p', { className: 'text-theme-muted', style: textStyle }, inactiveReason(plugin))
      : h('div', { style: { ...gridCol, gap: 10 } },
        h('div', { style: row },
          ...TEST_OPTIONS.map(opt => h('button', {
            key: opt.id,
            type: 'button',
            disabled: sending,
            onClick: () => setKind(opt.id),
            className: kind === opt.id ? 'btn-primary text-xs' : 'btn-glass text-xs',
            style: { flexShrink: 0, whiteSpace: 'nowrap', padding: '6px 12px' },
          }, opt.label)),
        ),
        h('div', { style: row },
          h('button', {
            type: 'button',
            className: 'btn-glass text-sm',
            disabled: sending || !hasTargets,
            onClick: sendTest,
            style: { flexShrink: 0, whiteSpace: 'nowrap' },
          }, sending ? '正在拉取并发送测试...' : '发送测试通知'),
          !hasTargets && h('span', { className: 'text-theme-muted', style: textStyle }, '请先在上方添加至少一个推送目标群号'),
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
  ctx.config(ReleaseNotifierEditor)
}
