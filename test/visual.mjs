/**
 * Pixel check for the icon row, run against the host's own stylesheet.
 *
 * The unit suite asserts the rules exist and hit the right elements; it cannot
 * tell whether the result actually looks right, because jsdom does not lay
 * anything out. This script closes that gap without a running DSH: it pulls
 * the INSTALLED host's compiled sidebar + theme CSS out of the DSH checkout,
 * rebuilds the exact panel-list DOM the host renders, loads `client.js` into
 * Chromium, and then measures and screenshots both modes.
 *
 * So when the host ships a new sidebar, this reports the real geometry —
 * which is how the 0.2.2 per-row list-item wrapper (and the 32px rows that
 * came with it) was caught.
 *
 * Usage:
 *   npm run visual            # measure + write .debug/*.png
 *   DSH_REPO=/path npm run visual
 *
 * Skipped with a message when the checkout, Playwright, or a Chromium build is
 * missing; it never fails the ordinary `npm test` run.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, '.debug')
const DSH_REPO = process.env.DSH_REPO ?? '/home/backup/app/deepseek-harness/deepseek-harness'
const SOURCE = readFileSync(join(ROOT, 'client.js'), 'utf8')
/** The package-local chunk supplying the stylesheet; `client.js` awaits it. */
const CSS_CHUNK = readFileSync(join(ROOT, 'client.css.js'), 'utf8')

/** Give up with a readable reason instead of a stack trace. */
function skip(reason) {
  console.log(`visual check skipped: ${reason}`)
  process.exit(0)
}

/** Load Playwright from wherever this machine keeps it. */
function loadPlaywright() {
  const direct = [
    join(ROOT, 'node_modules/playwright/index.mjs'),
    join(DSH_REPO, 'node_modules/playwright/index.mjs'),
  ]
  // pnpm keeps the package one level deeper than the store link.
  try {
    const pnpm = join(DSH_REPO, 'node_modules/.pnpm')
    for (const dir of readdirSync(pnpm)) {
      if (!dir.startsWith('playwright@')) continue
      direct.push(join(pnpm, dir, 'node_modules/playwright/index.mjs'))
    }
  } catch { /* no pnpm store here */ }
  return direct.find(candidate => existsSync(candidate)) ?? null
}

/** Newest Chromium that Playwright already downloaded on this machine. */
function findChromium() {
  if (process.env.DSH_CHROMIUM !== undefined) {
    return existsSync(process.env.DSH_CHROMIUM) ? process.env.DSH_CHROMIUM : null
  }
  const cache = join(process.env.HOME ?? '', '.cache/ms-playwright')
  if (!existsSync(cache)) return null
  const builds = readdirSync(cache)
    .filter(dir => /^chromium-\d+$/.test(dir))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const build of builds) {
    const binary = join(cache, build, 'chrome-linux64/chrome')
    if (existsSync(binary)) return binary
  }
  return null
}

/**
 * Pull one injected CSS string out of a compiled client module.
 * The bundles store their styles as a JS string literal, so the quotes and
 * escapes have to be decoded the way the runtime would.
 */
function extractCss(file, marker) {
  const source = readFileSync(file, 'utf8')
  const at = source.indexOf(marker)
  if (at < 0) throw new Error(`marker not found in ${file}: ${marker}`)
  const start = source.lastIndexOf('"', at) + 1
  let end = at
  for (;;) {
    end = source.indexOf('"', end)
    let slashes = 0
    for (let i = end - 1; source[i] === '\\'; i -= 1) slashes += 1
    if (slashes % 2 === 0) break
    end += 1
  }
  return JSON.parse(`"${source.slice(start, end)}"`)
}

/** Read the host's compiled sidebar CSS and its class-name prefix. */
function hostSidebar() {
  const file = join(DSH_REPO, 'packages/client/ui-sidebar/lib/client.js')
  if (!existsSync(file)) skip(`no built sidebar at ${file}`)
  const source = readFileSync(file, 'utf8')
  // The prefix keeps its trailing underscore: every class is `${prefix}panelRow`.
  const prefix = (source.match(/\b([A-Za-z0-9_]+_panelList)\b/) ?? [])[1]?.replace(/panelList$/, '')
  if (prefix === undefined) skip('cannot find the sidebar class-name prefix')
  const marker = `.${prefix}root{`
  if (!source.includes(marker)) skip('cannot find the sidebar stylesheet')
  return { css: extractCss(file, marker), prefix }
}

function hostTheme() {
  const file = join(DSH_REPO, 'packages/client/ui-theme/lib/client.js')
  if (!existsSync(file)) skip(`no built theme at ${file}`)
  return extractCss(file, '--dsw-alias-bg-base')
}

/** A minimal stroke glyph, standing in for a panel icon. */
const glyph = c => `<span class="${c}panelGlyph" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="12" cy="12" r="2.5"/></svg></span>`

/** One panel row, in the shape the host renders at the given width. */
const entry = (c, label, wide) => `
      <div class="${c}panelEntry${wide ? ` ${c}panelEntryWide` : ''}">
        <button type="button" class="${c}panelRow" aria-label="${label}">${glyph(c)}${
  wide ? `<span class="${c}panelTitle ${c}wide">${label}</span>` : ''}</button>
        ${wide ? `<button type="button" class="${c}panelUnpin" aria-label="从侧边栏取消固定${label}"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="6"/></svg></button>` : ''}
      </div>`

const more = (c, wide) => `
      <span class="${c}moreAnchor"><button type="button" class="${c}panelRow" aria-label="更多" aria-haspopup="menu">
        ${glyph(c)}${wide ? `<span class="${c}panelTitle ${c}wide">更多</span>` : ''}
      </button></span>`

/** The harness page: host CSS, host DOM, the plugin's real client module. */
function page({ sidebarCss, themeCss, prefix, wide, scanMode, cssChunkUrl }) {
  const labels = ['插件', '自动化任务', '任务看板', '待办', '资料馆']
  const configScript = scanMode === undefined
    ? ''
    : `<script>window.__DSH_ICONIC_QUICKBAR_CONFIG__ = ${JSON.stringify({ scanMode })}</script>`
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<style>${themeCss}</style>
<style>${sidebarCss}</style>
<style>body { margin: 0; background: var(--dsw-specific-sidebar-fill); font-family: "Noto Sans CJK SC", sans-serif; }</style>
</head><body data-platform="linux">
<div class="${prefix}root${wide ? '' : ` ${prefix}collapsed`}" style="width:${wide ? 300 : 56}px;height:520px">
  <nav class="${prefix}panelList" aria-label="全局面板">
${labels.map(l => entry(prefix, l, wide)).join('')}
${more(prefix, wide)}
  </nav>
</div>
${configScript}
<script>
  window.__chunks = {}
  window.__ModuleLoader__ = { load: def => {
    if (def.chunk !== undefined) window.__chunks[def.chunk] = def.factory((s) => { throw new Error('chunk require: ' + s) })
    else window.__mod = def
  } }
</script>
<script src="${cssChunkUrl}"></script>
<script>${SOURCE}</script>
<script>
  // The bundle resolves its stylesheet through require.async. The harness page
  // is written next to client.js, so the chunk loads exactly as the host serves
  // it: a script tag for client.css.js registers itself through
  // __ModuleLoader__.load with a chunk field, and require.async resolves it.
  const chunks = {}
  const req = spec => { throw new Error('unexpected require: ' + spec) }
  req.async = async spec => {
    const fileName = spec.slice(2)
    if (chunks[fileName] !== undefined) return chunks[fileName]
    const id = window.__mod.id + '/' + fileName
    if (window.__chunks[fileName] === undefined) throw new Error('chunk not preloaded: ' + fileName)
    chunks[fileName] = window.__chunks[fileName]
    return chunks[fileName]
  }
  const dicts = {}
  window.__mod.factory(req).apply({
    effect: fn => fn(),
    locale: {
      register: (ns, d) => { dicts[ns] = d; return () => {} },
      bind: ns => k => (dicts[ns] ?? {}).zh[k] ?? k,
      getLocale: () => ({ id: 'zh' }),
    },
  })
</script></body></html>`
}

/** Read the geometry the assertions below care about, straight from the page. */
const MEASURE = () => {
  const box = el => {
    const r = el.getBoundingClientRect()
    return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }
  }
  const nav = document.querySelector('nav[aria-label="全局面板"]')
  const toggle = document.querySelector('.iqb-toggle')
  const visibleText = b => [...b.querySelectorAll('span')]
    .some(s => s.textContent.trim() !== '' && getComputedStyle(s).display !== 'none'
      && s.getBoundingClientRect().width > 0)
  // Each icon-only row carries our native title, read from its hidden caption.
  const rowButtons = [...nav.querySelectorAll(':scope > div > button, :scope > span > button[aria-haspopup]')]
  return {
    nav: { direction: getComputedStyle(nav).flexDirection, box: box(nav) },
    rows: [...nav.querySelectorAll(':scope > div')].map(wrap => {
      const b = wrap.querySelector('button[aria-label]')
      return {
        label: b.getAttribute('aria-label'),
        hidden: getComputedStyle(wrap).display === 'none',
        box: box(wrap),
        textShown: visibleText(b),
        title: b.getAttribute('title'),
      }
    }),
    more: box(nav.querySelector(':scope > span > button[aria-haspopup]')),
    moreTitle: nav.querySelector(':scope > span > button[aria-haspopup]').getAttribute('title'),
    tipCount: rowButtons.filter(b => b.hasAttribute('data-iqb-tip')).length,
    unpinTipped: [...nav.querySelectorAll(':scope > div > button:not(:first-child)')]
      .some(b => b.hasAttribute('data-iqb-tip')),
    // Drag affordances: the icon squares carry the marker + draggable, and the
    // More menu / mode switch must not (they are not reorderable items).
    dragItems: [...nav.querySelectorAll(':scope > [data-iqb-draggable]')].map(el => ({
      key: el.getAttribute('data-iqb-draggable'),
      draggable: el.getAttribute('draggable'),
      order: el.style.getPropertyValue('order'),
      box: box(el),
    })),
    moreDraggable: nav.querySelector(':scope > span > button[aria-haspopup]').closest('[data-iqb-draggable]') !== null,
    toggleDraggable: toggle.hasAttribute('data-iqb-draggable'),
    toggle: { box: box(toggle), textShown: visibleText(toggle) },
  }
}

const checked = []
const check = (name, ok) => { checked.push({ name, ok }); console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`) }

async function main() {
  const sidebar = hostSidebar()
  const themeCss = hostTheme()
  const playwright = loadPlaywright()
  if (playwright === null) skip('Playwright is not installed')
  const { chromium } = await import(playwright)
  const executable = findChromium()
  if (executable === null) skip('no Chromium build (set DSH_CHROMIUM)')

  mkdirSync(OUT, { recursive: true })
  // The harness pages are written into OUT, so the chunk is referenced relative
  // to them; the file itself stays beside client.js in the package root.
  const cssChunkUrl = relative(OUT, join(ROOT, 'client.css.js')).split(sep).join('/')
  const browser = await chromium.launch({ headless: true, executablePath: executable })
  const context = await browser.newContext({ viewport: { width: 420, height: 560 }, deviceScaleFactor: 2 })

  for (const wide of [true, false]) {
    const width = wide ? 'expanded' : 'rail'
    const file = join(OUT, `harness-${width}.html`)
    writeFileSync(file, page({ sidebarCss: sidebar.css, themeCss, prefix: sidebar.prefix, wide, cssChunkUrl }))

    const tab = await context.newPage()
    tab.on('pageerror', error => console.log('  pageerror:', error.message))
    await tab.goto(`file://${file}`)
    await tab.waitForTimeout(250)

    for (const mode of ['icon', 'native']) {
      await tab.evaluate(m => {
        if (m === 'native') document.documentElement.setAttribute('data-iqb-mode', 'native')
        else document.documentElement.removeAttribute('data-iqb-mode')
      }, mode)
      await tab.waitForTimeout(120)
      const m = await tab.evaluate(MEASURE)
      console.log(`\n${width}/${mode}`)
      await tab.screenshot({ path: join(OUT, `${width}-${mode}.png`), clip: { x: 0, y: 0, width: 420, height: 560 } })

      if (mode === 'icon') {
        check(`图标模式下 nav ${wide ? '横排' : '保持窄轨竖排'}`, m.nav.direction === (wide ? 'row' : 'column'))
        if (wide) check('图标模式 nav 收成单行', m.nav.box.h < 48)
        // Built from whatever the host registered: nothing may drop out.
        const kept = m.rows.filter(r => !r.hidden)
        check('图标模式每个注册的面板都在行内', kept.length === m.rows.length)
        check('图标模式含「自动化任务」（曾因白名单被漏掉）',
          kept.some(r => r.label === '自动化任务'))
        check('图标模式行内没有可见文字', wide ? kept.every(r => !r.textShown) && !m.toggle.textShown : !m.toggle.textShown)
        check('图标模式每格是 32px 方块', wide ? kept.every(r => r.box.w === 32 && r.box.h === 32) : true)
        check('图标模式开关在行尾（32px 方块）', wide ? m.toggle.box.w === 32 && m.toggle.box.x > m.more.x : true)
        // The icon row hides captions, so each icon must carry the caption text
        // as a native tooltip. In the rail the host's own Tooltip stays on, so
        // none of ours may be added there (no double bubble).
        check('图标模式每个面板图标都有 caption 原文的 tooltip',
          wide ? kept.every(r => r.title === r.label) : m.tipCount === 0)
        check('图标模式「更多」也有 tooltip', wide ? m.moreTitle === '更多' : m.moreTitle === null)
        check('图标模式 tooltip 只加在行按钮上（不含 unpin）',
          wide ? m.tipCount === kept.length + 1 && !m.unpinTipped : m.tipCount === 0)
        // Drag-to-reorder affordances: every icon square is a drag source, and
        // the More menu / switch are never. The rail has no reordering.
        check('图标模式每个图标都可拖', wide ? m.dragItems.length === m.rows.length : m.dragItems.length === 0)
        check('图标模式可拖项都标了 draggable=true',
          wide ? m.dragItems.every(item => item.draggable === 'true') : true)
        check('「更多」与开关永不可拖', !m.moreDraggable && !m.toggleDraggable)
      } else if (wide) {
        // The switch sits at the end of the list, so it has to line up with
        // the rows above it: same left edge, same height, and a caption.
        const row = m.rows[0]
        check('原版模式恢复纵向列表', m.nav.direction === 'column')
        check('原版模式所有面板都在', m.rows.every(r => !r.hidden))
        check('原版模式每行显示文字', m.rows.every(r => r.textShown))
        check('原版模式行高与宿主一致（32px）', m.rows.every(r => r.box.h === 32))
        check('原版模式开关左边缘与行一致', Math.abs(m.toggle.box.x - row.box.x) <= 1)
        check('原版模式开关高度与行一致', m.toggle.box.h === row.box.h)
        check('原版模式开关文字可见', m.toggle.textShown)
        // Captions are visible again, so our icon tooltips must be gone.
        check('原版模式面板按钮没有残留 tooltip', m.tipCount === 0 && m.rows.every(r => r.title === null))
        check('原版模式「更多」没有残留 tooltip', m.moreTitle === null)
        // Reordering is icon-mode only: no drag markers or inline order here.
        check('原版模式没有任何可拖标记', m.dragItems.length === 0)
        check('原版模式「更多」与开关仍不可拖', !m.moreDraggable && !m.toggleDraggable)
      }

      if (!wide) {
        // The rail keeps the host's own stacked glyphs in both modes; the
        // switch has to become one of those 36px columns.
        check('窄轨两种模式都保持纵向', m.nav.direction === 'column')
        check('窄轨不隐藏面板', m.rows.every(r => !r.hidden))
        check('窄轨每格沿用宿主 36px', m.rows.every(r => r.box.w === 36))
        check('窄轨开关是 36px 方块且不出轨', m.toggle.box.w === 36 && !m.toggle.textShown)
        check('窄轨开关与轨道同宽同列', Math.abs(m.toggle.box.x + m.toggle.box.w / 2 - (m.rows[0].box.x + 18)) <= 1)
      }
    }
    await tab.close()
  }

  // ---- scan modes: the three settings must render identically ----------
  // The modes only change WHAT wakes sync(), never what it produces, so the
  // expanded icon row has to be pixel-identical across all three. A difference
  // here means a mode failed to align at all.
  console.log('\nscan modes')
  const shots = new Map()
  for (const scanMode of ['dynamic', 'interactive', 'static']) {
    const file = join(OUT, `harness-scan-${scanMode}.html`)
    writeFileSync(file, page({ sidebarCss: sidebar.css, themeCss, prefix: sidebar.prefix, wide: true, scanMode, cssChunkUrl }))
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', error => errors.push(error.message))
    await tab.goto(`file://${file}`)
    await tab.waitForTimeout(250)
    const m = await tab.evaluate(MEASURE)
    const shot = await tab.screenshot({ clip: { x: 0, y: 0, width: 420, height: 560 } })
    shots.set(scanMode, { m, shot })
    check(`${scanMode}：图标行已对齐（32px 方块 + 开关在行尾）`,
      m.rows.every(r => r.box.w === 32) && m.toggle.box.w === 32 && m.toggle.box.x > m.more.x)
    check(`${scanMode}：每个图标都有 tooltip`, m.rows.every(r => r.title === r.label))
    check(`${scanMode}：每个图标都可拖`, m.dragItems.length === m.rows.length)
    check(`${scanMode}：没有页面错误`, errors.length === 0)
    await tab.close()
  }
  const baseShot = shots.get('dynamic').shot
  for (const scanMode of ['interactive', 'static']) {
    check(`${scanMode}：截图与 dynamic 逐字节一致`,
      Buffer.compare(baseShot, shots.get(scanMode).shot) === 0)
  }

  // One click in `static` mode is the only thing that re-aligns it; the switch
  // must still work, and the native list must come back with its geometry.
  {
    const file = join(OUT, 'harness-scan-static-click.html')
    writeFileSync(file, page({ sidebarCss: sidebar.css, themeCss, prefix: sidebar.prefix, wide: true, scanMode: 'static', cssChunkUrl }))
    const tab = await context.newPage()
    await tab.goto(`file://${file}`)
    await tab.waitForTimeout(250)
    await tab.click('.iqb-toggle')
    await tab.waitForTimeout(150)
    const m = await tab.evaluate(MEASURE)
    // Icon mode squares the row to 32px and hides captions; the native list is
    // the stock 300px-wide row with its caption. Direction stays `row` in both
    // (that rule is the icon-row layout, gated on the mode attribute).
    check('static：点一次开关即切到原版列表',
      m.rows.every(r => r.box.w > 100) && m.rows.every(r => r.textShown))
    check('static：原版列表的开关仍是一整行宽度', m.toggle.box.w > 100)
    check('static：切到原版后 tooltip 全部撤掉', m.tipCount === 0)
    await tab.screenshot({ path: join(OUT, 'static-native.png'), clip: { x: 0, y: 0, width: 420, height: 560 } })
    await tab.close()
  }

  await browser.close()
  const failures = checked.filter(c => !c.ok)
  console.log(`\nscreenshots: ${OUT}`)
  console.log(`${checked.length - failures.length} passed, ${failures.length} failed`)
  process.exit(failures.length === 0 ? 0 : 1)
}

await main()
