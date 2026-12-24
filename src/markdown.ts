// Safe Markdown-to-HTML renderer for changelog cards. Raw HTML is always escaped.

export function escapeHtml(source: string): string {
  return source.replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch] as string))
}

function safeHref(url: string): string | undefined {
  const trimmed = url.trim()
  if (/^https?:\/\/[^\s<>"]+$/i.test(trimmed)) return trimmed
  if (/^mailto:[^\s<>"]+$/i.test(trimmed)) return trimmed
  return undefined
}

function inline(text: string): string {
  let out = escapeHtml(text)
  const codes: string[] = []
  out = out.replace(/`([^`\n]+)`/g, (_, code: string) => {
    codes.push(`<code>${code}</code>`)
    return `\u0000C${codes.length - 1}\u0000`
  })

  out = out
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt: string, url: string) => {
      const href = safeHref(url)
      return href ? `<img alt="${alt}" src="${href}" referrerpolicy="no-referrer"/>` : alt
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, label: string, url: string) => {
      const href = safeHref(url)
      return href ? `<a href="${href}">${label}</a>` : label
    })
    .replace(/(^|[\s(])(https?:\/\/[^\s<>()]+)/g, '$1<a href="$2">$2</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')

  return out.replace(/\u0000C(\d+)\u0000/g, (_, idx: string) => codes[Number(idx)])
}

function renderTable(rows: string[]): string {
  const cells = (line: string) => line.replace(/^\||\|$/g, '').split('|').map(c => c.trim())
  const head = cells(rows[0]).map(c => `<th>${inline(c)}</th>`).join('')
  const body = rows.slice(2)
    .map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`)
    .join('')
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

const TABLE_DIVIDER = /^\|?[\s:-]*-[\s|:-]*$/

export function renderMarkdown(source: string): string {
  if (!source?.trim()) return ''
  const lines = source
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')

  const out: string[] = []
  let listType: 'ul' | 'ol' | null = null
  let quoting = false

  const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null } }
  const closeQuote = () => { if (quoting) { out.push('</blockquote>'); quoting = false } }
  const closeAll = () => { closeList(); closeQuote() }

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]

    const fence = line.match(/^\s*(`{3,}|~{3,})\s*(\S*)/)
    if (fence) {
      closeAll()
      const marker = fence[1][0]
      const minLen = fence[1].length
      const endRe = new RegExp(`^\\s*${marker}{${minLen},}\\s*$`)
      const code: string[] = []
      while (++i < lines.length && !endRe.test(lines[i])) code.push(lines[i])
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    if (line.includes('|') && lines[i + 1] && TABLE_DIVIDER.test(lines[i + 1].trim())) {
      closeAll()
      const rows = [line, lines[i + 1]]
      while (i + 2 < lines.length && lines[i + 2].includes('|')) rows.push(lines[++i + 1])
      i++
      out.push(renderTable(rows))
      continue
    }

    if (!line.trim()) {
      closeAll()
      continue
    }

    const quote = line.match(/^\s*>\s?(.*)$/)
    if (quote) {
      closeList()
      if (!quoting) {
        out.push('<blockquote>')
        quoting = true
      }
      line = quote[1]
      if (!line.trim()) continue
    } else {
      closeQuote()
    }

    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      closeList()
      out.push('<hr/>')
      continue
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/)
    if (heading) {
      closeList()
      const level = heading[1].length
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      continue
    }

    const ul = line.match(/^\s*[-*+]\s+(.*)$/)
    if (ul) {
      if (listType !== 'ul') {
        closeList()
        out.push('<ul>')
        listType = 'ul'
      }
      const task = ul[1].match(/^\[([ xX])\]\s+(.*)$/)
      if (task) {
        const checked = task[1].toLowerCase() === 'x'
        out.push(`<li class="task"><span class="task-box ${checked ? 'done' : ''}">${checked ? 'v' : ''}</span><span>${inline(task[2])}</span></li>`)
      } else {
        out.push(`<li>${inline(ul[1])}</li>`)
      }
      continue
    }

    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
    if (ol) {
      if (listType !== 'ol') {
        closeList()
        out.push('<ol>')
        listType = 'ol'
      }
      out.push(`<li>${inline(ol[1])}</li>`)
      continue
    }

    closeList()
    const para = [line.trim()]
    while (
      i + 1 < lines.length
      && lines[i + 1].trim()
      && !/^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|~~~|[-*_](?:\s*[-*_]){2,}\s*$)/.test(lines[i + 1])
      && !(lines[i + 1].includes('|') && lines[i + 2] && TABLE_DIVIDER.test(lines[i + 2].trim()))
    ) {
      para.push(lines[++i].trim())
    }
    out.push(`<p>${para.map(inline).join('<br/>')}</p>`)
  }

  closeAll()
  return out.join('\n')
}
