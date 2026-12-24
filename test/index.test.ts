import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTestApp, type TestApp } from '@luckylillia-dev/plugin-sdk/testing'
import * as ReleaseNotifier from '../src/index.js'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function buildTarGz(files: Array<{ path: string; text: string }>): Buffer {
  const blocks: Buffer[] = []
  for (const file of files) {
    const data = Buffer.from(file.text, 'utf8')
    const header = Buffer.alloc(512)
    header.write(file.path, 0, 100, 'utf8')
    header.write('0000644\0', 100)
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write('        ', 148)
    header.write('0', 156)
    header.write('ustar\0', 257)
    const checksum = header.reduce((sum, byte) => sum + byte, 0)
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148)
    blocks.push(header, data)
    const remainder = data.length % 512
    if (remainder) blocks.push(Buffer.alloc(512 - remainder))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

let app: TestApp | undefined

afterEach(async () => {
  if (app) {
    await app.dispose()
    app = undefined
  }
})

describe('semver, markdown, and core changelog utilities', () => {
  it('compares SemVer 2.0.0 accurately and filters multi-version changelogs strictly above previousVersion', () => {
    const versions = ['1.2.0', '1.10.0', '1.0.0-rc.2', '1.0.0', '1.0.0-rc.10']
    expect([...versions].sort((a, b) => ReleaseNotifier.compareSemver(b, a)))
      .toEqual(['1.10.0', '1.2.0', '1.0.0', '1.0.0-rc.10', '1.0.0-rc.2'])

    const filtered = ReleaseNotifier.filterNewerChangelogs([
      { version: '1.3.1', date: '2026-12-23', body: '- latest fix' },
      { version: '1.2.0', date: '2026-12-18', body: '- middle feat' },
      { version: '1.1.0', date: '2026-12-10', body: '- already notified' },
      { version: '1.0.0', date: '2026-12-01', body: '- old' },
    ], '1.1.0', '1.3.1')
    expect(filtered.map(item => item.version)).toEqual(['1.3.1', '1.2.0'])
  })

  it('parses bundled LLBot 更新日志.txt into multi-version CoreRelease entries', () => {
    const parsed = ReleaseNotifier.parseCoreChangelogText([
      'V9.2.0',
      '更新时间 2026-12-24',
      '',
      '* 插件更新时支持查看更新日志',
      '* 修复 CNB 图标加载失败',
      '',
      '=================',
      'V9.1.1',
      '更新时间 2026-12-21',
      '',
      '* 修复 SSR 打包问题',
    ].join('\n'))
    expect(parsed).toEqual([
      {
        version: '9.2.0',
        tag: 'v9.2.0',
        title: 'LuckyLilliaBot v9.2.0',
        date: '2026-12-24',
        url: 'https://github.com/LuckyLilliaDev/LuckyLilliaBot/releases/tag/v9.2.0',
        body: '* 插件更新时支持查看更新日志\n* 修复 CNB 图标加载失败',
        prerelease: false,
      },
      {
        version: '9.1.1',
        tag: 'v9.1.1',
        title: 'LuckyLilliaBot v9.1.1',
        date: '2026-12-21',
        url: 'https://github.com/LuckyLilliaDev/LuckyLilliaBot/releases/tag/v9.1.1',
        body: '* 修复 SSR 打包问题',
        prerelease: false,
      },
    ])
  })

  it('renders Markdown headings, lists, code, tables and escapes raw HTML safely', () => {
    const html = ReleaseNotifier.renderMarkdown([
      '### 新增功能',
      '- 支持 **Markdown** 与 `code`',
      '- [x] 已完成任务',
      '> 引用说明 <script>alert(1)</script>',
      '',
      '| 项目 | 状态 |',
      '| --- | --- |',
      '| 本体 | 正常 |',
    ].join('\n'))
    expect(html).toContain('<h3>新增功能</h3>')
    expect(html).toContain('<strong>Markdown</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('class="task-box done"')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).toContain('<table>')
  })
})

describe('market archive and icon URL resolution', () => {
  it('parses plugins.json and changelogs.json from market tarball and resolves CNB /gh/ icons', () => {
    const tgz = buildTarGz([
      {
        path: 'package/plugins.json',
        text: JSON.stringify([
          {
            name: '@luckylillia-dev/plugin-nt-protocol',
            version: '1.3.1',
            category: 'protocol',
            title: 'NTQQ 协议',
            description: 'NTQQ 账号服务',
            author: { name: 'linyuchen' },
            repository: 'https://github.com/linyuchen/lucky-lillia-plugin-ntqq-protocol',
            icon: 'assets/icon.svg',
            github: { tag: 'v1.3.1', asset: 'pkg.tgz', integrity: 'sha512-x' },
          },
          {
            name: '@luckylillia-dev/plugin-onebot11',
            version: '1.3.2',
            category: 'adapter',
            title: 'OneBot 11',
            description: 'OneBot 11 适配器',
            author: { name: 'linyuchen' },
            repository: 'https://github.com/linyuchen/lucky-lillia-plugin-onebot11',
            icon: 'assets/icon.svg',
          },
        ]),
      },
      {
        path: 'package/changelogs.json',
        text: JSON.stringify({
          '@luckylillia-dev/plugin-nt-protocol': [
            { version: '1.3.1', date: '2026-12-23', body: '- 更新全平台原生模块' },
          ],
        }),
      },
    ])

    const snapshot = ReleaseNotifier.parseMarketTarball(tgz, '0.1.62')
    expect(snapshot.catalogVersion).toBe('0.1.62')
    const nt = snapshot.plugins.get('@luckylillia-dev/plugin-nt-protocol')!
    expect(nt.changelogs).toHaveLength(1)
    expect(ReleaseNotifier.resolvePluginIconUrls(nt)).toEqual({
      iconUrl: 'https://cdn.jsdelivr.net/gh/linyuchen/lucky-lillia-plugin-ntqq-protocol@v1.3.1/assets/icon.svg',
    })

    const ob = snapshot.plugins.get('@luckylillia-dev/plugin-onebot11')!
    expect(ReleaseNotifier.resolvePluginIconUrls(ob)).toEqual({
      iconUrl: 'https://cdn.jsdelivr.net/npm/@luckylillia-dev/plugin-onebot11@1.3.2/assets/icon.svg',
      fallbackIconUrl: 'https://cdn.jsdelivr.net/gh/linyuchen/lucky-lillia-plugin-onebot11@v1.3.2/assets/icon.svg',
    })
  })
})

describe('end-to-end monitoring, mirror fallback, and card broadcasting', () => {
  it('initializes baseline silently, falls back to npm mirrors, and sends one card + link per update', async () => {
    app = await createTestApp()
    app.commands.owners = ['owner-1']
    const bot = app.bot({ platform: 'ntqq', selfId: '99999' })

    let coreVersion = '9.1.1'
    let coreTgz = buildTarGz([
      {
        path: 'package/更新日志.txt',
        text: 'V9.1.1\n更新时间 2026-12-21\n\n* 初始基线版本\n',
      },
    ])

    let marketVersion = '0.1.60'
    let marketTgz = buildTarGz([
      {
        path: 'package/plugins.json',
        text: JSON.stringify([
          {
            name: '@luckylillia-dev/plugin-onebot11',
            version: '1.3.0',
            category: 'adapter',
            title: 'OneBot 11',
            description: 'OneBot 11 适配器',
            author: { name: 'linyuchen' },
            repository: 'https://github.com/linyuchen/lucky-lillia-plugin-onebot11',
            icon: 'assets/icon.svg',
          },
        ]),
      },
      {
        path: 'package/changelogs.json',
        text: JSON.stringify({
          '@luckylillia-dev/plugin-onebot11': [
            { version: '1.3.0', date: '2026-12-18', body: '- SDK 1.3.0' },
          ],
        }),
      },
    ])

    let officialDown = false
    let tarballDownloads = 0

    const httpMock = vi.fn(async (url: string) => {
      if (officialDown && url.startsWith('https://registry.npmjs.org/')) {
        return new Response('upstream error', { status: 503 })
      }
      if (url.toLowerCase().includes('/@luckylillia-dev%2fluckylillia')) {
        const origin = new URL(url).origin
        return new Response(JSON.stringify({
          'dist-tags': { latest: coreVersion },
          versions: {
            [coreVersion]: {
              dist: { tarball: `${origin}/@luckylillia-dev/luckylillia/-/luckylillia-${coreVersion}.tgz` },
            },
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/luckylillia-')) {
        tarballDownloads++
        return new Response(new Uint8Array(coreTgz), { status: 200 })
      }
      if (url.toLowerCase().includes('/@luckylillia-dev%2fmarket')) {
        const origin = new URL(url).origin
        return new Response(JSON.stringify({
          'dist-tags': { latest: marketVersion },
          versions: {
            [marketVersion]: {
              dist: { tarball: `${origin}/@luckylillia-dev/market/-/market-${marketVersion}.tgz` },
            },
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('/market-')) {
        tarballDownloads++
        return new Response(new Uint8Array(marketTgz), { status: 200 })
      }
      return new Response('not found', { status: 404 })
    })

    app.ctx.on('http/fetch', (url) => httpMock(url.href))

    const renderHtml = vi.fn(async (html: string) => ({
      buffer: PNG,
      width: 760,
      height: html.length,
    }))
    app.ctx.provide('puppeteer')
    app.ctx.set('puppeteer', { renderHtml } as never)

    let testFetch: ((req: Request) => Promise<Response>) | undefined
    app.ctx.provide('webuiServer')
    app.ctx.set('webuiServer', {
      route: (prefix: string, handler: { fetch: (req: Request) => Promise<Response> }) => {
        if (prefix === '/api/release-notifier/test') testFetch = handler.fetch
        return () => {}
      },
    } as never)

    const sentToGroup = () => bot.sent.filter(item => item.channelId === '10086')

    await app.ctx.plugin(ReleaseNotifier, {
      watchCore: true,
      watchMarketUpdates: true,
      watchMarketNew: true,
      includePrerelease: false,
      intervalMinutes: 60,
      targets: ['10086'],
      cardWidth: 760,
      maxHeight: 3200,
      sendDelayMs: 0,
    })

    // 1. First manual check initializes baseline silently without broadcasting
    const initReplies = await bot.receive('/release-check', { userId: 'owner-1', channelId: 'private:owner-1' })
    expect(initReplies.join('\n')).toContain('已完成首次基线初始化')
    expect(sentToGroup()).toHaveLength(0)

    // 2. Simulate official npmjs outage (forces mirror fallback) + core release + plugin update + brand new plugin
    officialDown = true
    coreVersion = '9.2.0'
    coreTgz = buildTarGz([
      {
        path: 'package/更新日志.txt',
        text: [
          'V9.2.0',
          '更新时间 2026-12-24',
          '',
          '* 插件更新时支持查看更新日志',
          '* 修复 CNB 图标加载',
          '',
          '=================',
          'V9.1.1',
          '更新时间 2026-12-21',
          '',
          '* 初始基线版本',
        ].join('\n'),
      },
    ])
    marketVersion = '0.1.62'
    marketTgz = buildTarGz([
      {
        path: 'package/plugins.json',
        text: JSON.stringify([
          {
            name: '@luckylillia-dev/plugin-onebot11',
            version: '1.3.2',
            category: 'adapter',
            title: 'OneBot 11',
            description: 'OneBot 11 适配器',
            author: { name: 'linyuchen' },
            repository: 'https://github.com/linyuchen/lucky-lillia-plugin-onebot11',
            icon: 'assets/icon.svg',
          },
          {
            name: '@luckylillia-dev/plugin-release-notifier',
            version: '1.0.0',
            category: 'tool',
            title: '更新播报',
            description: '监控本体与插件市场更新',
            author: { name: 'LuckyLilliaDev' },
            repository: 'https://github.com/LuckyLilliaDev/lucky-lillia-plugin-release-notifier',
            icon: 'assets/icon.svg',
          },
        ]),
      },
      {
        path: 'package/changelogs.json',
        text: JSON.stringify({
          '@luckylillia-dev/plugin-onebot11': [
            { version: '1.3.2', date: '2026-12-23', body: '- 补充 CHANGELOG.md' },
            { version: '1.3.1', date: '2026-12-21', body: '- 修复大日志正则栈溢出' },
            { version: '1.3.0', date: '2026-12-18', body: '- 旧版本不应出现在本次播报' },
          ],
          '@luckylillia-dev/plugin-release-notifier': [
            { version: '1.0.0', date: '2026-12-24', body: '- 首次发布' },
          ],
        }),
      },
    ])

    const checkReplies = await bot.receive('/release-check', { userId: 'owner-1', channelId: 'private:owner-1' })
    expect(checkReplies.join('\n')).toContain('检测到 3 条更新，已推送 3 张卡片')

    expect(renderHtml).toHaveBeenCalledTimes(3)
    const groupMsgs = sentToGroup()
    expect(groupMsgs).toHaveLength(3)

    const onebotHtml = renderHtml.mock.calls[1][0]
    expect(onebotHtml).toContain('v1.3.0 → v1.3.2')
    expect(onebotHtml).toContain('共包含 2 个新版本')
    expect(onebotHtml).toContain('修复大日志正则栈溢出')
    expect(onebotHtml).not.toContain('旧版本不应出现在本次播报')

    expect(groupMsgs[0].content).toContain('<img ')
    expect(groupMsgs[0].content).toContain('https://github.com/LuckyLilliaDev/LuckyLilliaBot/releases/tag/v9.2.0')
    expect(groupMsgs[1].content).toContain('<img ')
    expect(groupMsgs[1].content).toContain('https://github.com/linyuchen/lucky-lillia-plugin-onebot11')
    expect(groupMsgs[2].content).toContain('<img ')
    expect(groupMsgs[2].content).toContain('https://github.com/LuckyLilliaDev/lucky-lillia-plugin-release-notifier')

    // 3. Re-running check with unchanged versions skips tarball downloads completely
    const downloadsBeforeRepeat = tarballDownloads
    const repeatReplies = await bot.receive('/release-check', { userId: 'owner-1', channelId: 'private:owner-1' })
    expect(repeatReplies.join('\n')).toContain('暂无新版本更新')
    expect(tarballDownloads).toBe(downloadsBeforeRepeat)

    // 4. Non-owner cannot trigger manual check
    const denied = await bot.receive('/release-check', { userId: 'guest-1', channelId: 'private:guest-1' })
    expect(denied.join('\n')).toContain('只有机器人主人')

    // 5. Preview works for core and plugins, and falls back to text when Puppeteer fails
    const previewCore = await bot.receive('/release-preview core', { userId: 'owner-1', channelId: 'private:owner-1' })
    expect(previewCore.join('\n')).toContain('https://github.com/LuckyLilliaDev/LuckyLilliaBot/releases/tag/v9.2.0')
    renderHtml.mockRejectedValueOnce(new Error('chromium crashed'))
    const fallbackPreview = await bot.receive('/release-preview core', { userId: 'owner-1', channelId: 'private:owner-1' })
    expect(fallbackPreview.join('\n')).toContain('LLBot 本体已发布 v9.2.0')
    expect(fallbackPreview.join('\n')).toContain('插件更新时支持查看更新日志')

    // 6. WebUI test button runs full fetch -> diff -> render -> send flow with mocked local version without mutating state
    expect(testFetch).toBeTypeOf('function')
    const testCoreRes = await testFetch!(new Request('http://localhost/api/release-notifier/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'core', config: { targets: ['999888'] } }),
    }))
    const testCoreJson = await testCoreRes.json() as { success: boolean; data: { label: string; sent: number; renderedImage: boolean } }
    expect(testCoreRes.status).toBe(200)
    expect(testCoreJson.success).toBe(true)
    expect(testCoreJson.data).toMatchObject({ label: 'LLBot v9.2.0', sent: 1, renderedImage: true })

    const testPluginUpdateRes = await testFetch!(new Request('http://localhost/api/release-notifier/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'plugin-update', config: { targets: ['999888'] } }),
    }))
    const testPluginUpdateJson = await testPluginUpdateRes.json() as { success: boolean; data: { sent: number } }
    expect(testPluginUpdateRes.status).toBe(200)
    expect(testPluginUpdateJson.data.sent).toBe(1)

    const testPluginNewRes = await testFetch!(new Request('http://localhost/api/release-notifier/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'plugin-new', config: { targets: ['999888'] } }),
    }))
    expect(testPluginNewRes.status).toBe(200)
    expect(bot.sent.filter(item => item.channelId === '999888')).toHaveLength(3)

    // Real state remains untouched (no duplicate notifications on subsequent real check)
    const afterTestCheck = await bot.receive('/release-check', { userId: 'owner-1', channelId: 'private:owner-1' })
    expect(afterTestCheck.join('\n')).toContain('暂无新版本更新')
  })

  it('parses channel, platform:channel, and platform:selfId:channel targets', () => {
    expect(ReleaseNotifier.parseTarget('123456')).toEqual({ raw: '123456', channelId: '123456' })
    expect(ReleaseNotifier.parseTarget('ntqq:123456')).toEqual({ raw: 'ntqq:123456', platform: 'ntqq', channelId: '123456' })
    expect(ReleaseNotifier.parseTarget('ntqq:10001:123456')).toEqual({ raw: 'ntqq:10001:123456', platform: 'ntqq', selfId: '10001', channelId: '123456' })
    expect(ReleaseNotifier.parseTarget('   ')).toBeUndefined()
  })
})
