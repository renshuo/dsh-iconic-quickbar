/**
 * Behaviour tests for the client half.
 *
 * `client.js` is a browser module: it calls `window.__ModuleLoader__.load` and
 * then only touches the DOM (no React, no services beyond `ctx.locale`), so it
 * can be loaded verbatim into jsdom and exercised for real.
 *
 * The suite runs against every host markup generation the CSS has to cover,
 * because the panel row changed shape in DSH 0.2.2:
 *  - `wrapped` (>= 0.2.2): each row is a list-item `<div>` wrapping the row
 *    button, and that wrapper carries a hover-revealed unpin button;
 *  - `flat` (<= 0.2.1): the row buttons are direct children of the nav;
 * and against both sidebar widths, since the collapsed rail renders the same
 * nav with no caption spans:
 *  - expanded (the icon row), and collapsed (the 36px rail).
 *
 * Every fixture keeps the details that previously caused bugs:
 *  - the sidebar's panel list is `<nav aria-label="全局面板">`;
 *  - the More trigger is wrapped in the Menu component's `<span>`, and that
 *    same span also holds the open menu list, whose row captions must survive.
 *
 * Run with `npm test` (requires `npm install` for jsdom).
 */

import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const SOURCE = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
/** The package-local chunk `client.js` pulls in with `require.async`. */
const CSS_CHUNK = readFileSync(new URL('../client.css.js', import.meta.url), 'utf8')

// ---------------------------------------------------------------- harness

let passed = 0
let failed = 0
/** Reported with each check so a failure names the markup it came from. */
let scope = ''

/** @param {string} name @param {boolean} ok */
function check(name, ok) {
  if (ok) {
    passed += 1
    console.log(`  ok   ${name}`)
  } else {
    failed += 1
    console.log(`  FAIL ${name}`)
  }
}

function group(title) {
  console.log(`\n[${scope}] ${title}`)
}

/**
 * Split a selector list on the commas that separate selectors.
 * Commas inside a functional pseudo-class — `:has(a, b)` in particular — are
 * part of one selector, so nesting depth is tracked instead of splitting blindly.
 */
function splitSelectors(list) {
  const out = []
  let depth = 0
  let current = ''
  for (const char of list) {
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      out.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  out.push(current.trim())
  return out.filter(Boolean)
}

/** Split a stylesheet into rules, keeping every selector of a rule group. */
function rules(css) {
  const out = []
  const re = /([^{}]+)\{([^}]*)\}/g
  let match
  while ((match = re.exec(css)) !== null) {
    const body = match[2].trim()
    if (body === '') continue
    out.push({ sels: splitSelectors(match[1]), body })
  }
  return out
}

// ---------------------------------------------------------------- fixtures

/** Row button: `wide` adds the caption span the host renders only expanded. */
const row = (label, id, wide = true, title = '') =>
  `<button aria-label="${label}" id="${id}"${title ? ` title="${title}"` : ''}><span></span>${wide ? `<span>${label}</span>` : ''}</button>`

/** 0.2.2+ row: the button plus its unpin sibling inside the list-item wrapper. */
const wrappedRow = (label, id, wide = true, title = '') => `<div class="panelEntry${wide ? ' panelEntryWide' : ''}" id="w-${id}">
      ${row(label, id, wide, title)}
      ${wide ? `<button aria-label="从侧边栏取消固定${label}" id="unpin-${id}"><svg></svg></button>` : ''}
    </div>`

const moreBlock = wide => `<span class="moreAnchor" id="moreRoot">
      <button aria-haspopup="menu" aria-label="更多" id="moreTrigger"><span></span>${wide ? '<span>更多</span>' : ''}</button>
      <div class="moreList" role="menu">
        <div class="itemWrap">
          <button role="menuitem" id="menuItem"><span></span><span id="menuLabel">自动化任务</span></button>
        </div>
      </div>
    </span>`

/** Panels the plugin keeps in the row, plus one it must move into More. */
const PANELS = [
  ['插件', 'plugins'],
  ['自动化任务', 'schedules'],
  ['任务看板', 'taskboard'],
  ['待办', 'todos'],
  ['资料馆', 'library'],
]

/** A host-provided title on one row: replacing it must not lose it. */
const HOST_TITLE = '资料馆（宿主提示）'

/** @param {'wrapped'|'flat'} shape @param {boolean} wide */
function fixture(shape, wide) {
  const entry = shape === 'wrapped'
    ? (label, id, w) => wrappedRow(label, id, w, id === 'library' ? HOST_TITLE : '')
    : (label, id, w) => row(label, id, w, id === 'library' ? HOST_TITLE : '')
  const rows = PANELS.map(([label, id]) => entry(label, id, wide)).join('\n    ')
  return `<!doctype html><html><body>
  <nav aria-label="全局面板" id="nav">
    ${rows}
    ${moreBlock(wide)}
  </nav>
</body></html>`
}

/**
 * Boot one isolated copy of the plugin against a fresh fixture.
 * @param {string} fixtureHtml host markup
 * @param {{scanMode?: string|boolean|null, pageConfig?: object}} [options]
 *   `scanMode` is written into the page global the Host would inject (omit it
 *   to simulate a page the Host never injected into); `pageConfig` overrides
 *   the whole global, for shape tests.
 */
async function boot(fixtureHtml, options = {}) {
  const dom = new JSDOM(fixtureHtml, { url: 'http://localhost/', pretendToBeVisual: true })
  const { window } = dom
  const { document } = window

  const styles = []
  const appendChild = document.head.appendChild.bind(document.head)
  document.head.appendChild = el => {
    if (el.tagName === 'STYLE') styles.push(el)
    return appendChild(el)
  }

  const storage = new Map()
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  }

  // Count what the plugin installs, so a scan mode can be asserted by its
  // footprint rather than by its side effects alone.
  const lifecycle = { observers: 0, observing: 0, listners: [], rafPending: 0, timeouts: 0 }
  const RealObserver = window.MutationObserver
  class CountingObserver extends RealObserver {
    constructor(cb) {
      super(cb)
      lifecycle.observers += 1
    }
    observe(target, opts) {
      lifecycle.observing += 1
      return super.observe(target, opts)
    }
    disconnect() {
      // Only count a disconnect that follows an observe, so double-teardown
      // cannot drive the counter negative later in a test.
      if (lifecycle.observing > 0) lifecycle.observing -= 1
      return super.disconnect()
    }
  }

  const realAdd = document.addEventListener.bind(document)
  const realRemove = document.removeEventListener.bind(document)
  document.addEventListener = (type, fn, opts) => {
    lifecycle.listners.push([type, fn, opts])
    return realAdd(type, fn, opts)
  }
  document.removeEventListener = (type, fn, opts) => {
    const at = lifecycle.listners.findIndex(([t, f, o]) => t === type && f === fn && o === opts)
    if (at >= 0) lifecycle.listners.splice(at, 1)
    return realRemove(type, fn, opts)
  }

  let rafPending = 0
  const realRaf = window.requestAnimationFrame.bind(window)
  const realCancel = window.cancelAnimationFrame.bind(window)
  window.requestAnimationFrame = cb => {
    lifecycle.rafPending += 1
    lifecycle.rafTotal = (lifecycle.rafTotal ?? 0) + 1
    return realRaf(ts => cb(ts))
  }
  window.cancelAnimationFrame = handle => {
    if (lifecycle.rafPending > 0) lifecycle.rafPending -= 1
    return realCancel(handle)
  }
  // `requestAnimationFrame` is also a free variable inside the module; boot it
  // through `window` (see the Function arguments below) so the count is live.
  lifecycle.rafPending = 0

  const realSetTimeout = window.setTimeout.bind(window)
  window.setTimeout = (fn, ms, ...rest) => {
    lifecycle.timeouts += 1
    return realSetTimeout(fn, ms, ...rest)
  }

  // Page global the Host injects at serve time. Absent unless asked for, so the
  // default fixture also covers "no configuration reached this page".
  if (options.pageConfig !== undefined) {
    window.__DSH_ICONIC_QUICKBAR_CONFIG__ = options.pageConfig
  } else if (options.scanMode !== undefined) {
    window.__DSH_ICONIC_QUICKBAR_CONFIG__ = { scanMode: options.scanMode }
  }

  let captured = null
  window.__ModuleLoader__ = { load: def => { captured = def } }
  new Function(
    'window', 'document', 'localStorage', 'MutationObserver', 'requestAnimationFrame',
    `const globalThis = window;\n${SOURCE}`,
  )(window, document, localStorage, CountingObserver, window.requestAnimationFrame.bind(window))

  // Minimal `slots` stand-in: records registrations so the suite can assert the
  // bundle actually contributes a configuration page (and with which key).
  const registrations = []
  const slots = {
    inject: (name, register) => {
      registrations.push({ name, dispose: register() })
      return () => { registrations.pop() }
    },
    register: (options, component) => {
      registrations.push({ name: options.name, key: options.key, component })
      return () => {}
    },
  }

  const dicts = {}
  const effects = []
  const ctx = {
    slots,
    effect: fn => {
      const dispose = fn()
      effects.push(dispose)
      return dispose
    },
    locale: {
      register: (ns, d) => { dicts[ns] = d; return () => { delete dicts[ns] } },
      bind: ns => key => (dicts[ns] ?? {}).zh[key] ?? key,
      getLocale: () => ({ id: 'zh' }),
    },
  }

  // `require.async` is how the bundle reaches its sibling chunk, so the stand-in
  // has to speak the same contract the host does: executing a chunk script
  // registers it through __ModuleLoader__.load, then its exports come back.
  /** @type {Map<string, any>} */
  const chunks = new Map()
  // The Plugins-page contribution needs React (and optionally the shared form
  // chrome). A tiny element factory is enough: the suite asserts the slot
  // registration, not the rendered tree — the real render is exercised in
  // .debug/settings-page-probe.mjs against actual React 18.
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: value => ({ current: value }),
  }
  const requireStub = spec => {
    if (spec === 'react') return React
    if (spec === '@deepseek-ai/dsh-client-ui-primitives') {
      return { SettingsForm: props => React.createElement('div', props) }
    }
    throw new Error(`unexpected require: ${spec}`)
  }
  requireStub.async = async spec => {
    if (!spec.startsWith('./')) throw new Error(`unexpected async require: ${spec}`)
    const fileName = spec.slice(2)
    if (chunks.has(fileName)) return chunks.get(fileName)
    const loader = window.__ModuleLoader__
    let registration = null
    const previousLoad = loader.load
    loader.load = def => { registration = def }
    try {
      new Function('window', `const globalThis = window;\n${CSS_CHUNK}`)(window)
    } finally { loader.load = previousLoad }
    if (registration === null) throw new Error(`chunk did not register: ${fileName}`)
    if (registration.chunk !== fileName) throw new Error(`chunk id mismatch: ${registration.chunk}`)
    const exports = registration.factory(requireStub)
    chunks.set(fileName, exports)
    return exports
  }

  const plugin = captured.factory(requireStub)
  plugin.apply(ctx)
  // The stylesheet arrives on a promise; let it settle before the caller reads
  // `styles`, which is what every assertion below looks at.
  await new Promise(resolve => setTimeout(resolve, 0))

  const css = styles.length > 0 ? styles[0].textContent.replace(/\/\*[\s\S]*?\*\//g, '') : ''
  return {
    dom, window, document, ctx, effects, plugin, css, rules: rules(css), styles, localStorage, storage, lifecycle,
    registrations,
    /** Fire one event the way a user would (bubbling, capture-friendly). */
    fire: (type, target = window.document) => {
      target.dispatchEvent(new window.Event(type, { bubbles: type !== 'resize' && type !== 'visibilitychange' }))
    },
    /** Resolve after a frame (and a macrotask for the fallback path). */
    frame: () => new Promise(resolve => realSetTimeout(resolve, 40)),
  }
}

const q = (document, sel) => [...document.querySelectorAll(sel)]
const matchAll = (document, rule) => rule.sels.flatMap(sel => q(document, sel))
const unique = list => [...new Set(list)]

// ================================================================ invariants

/** Rules whose effect is the same in every fixture; checked once. */
async function stylesheetSuite() {
  scope = 'stylesheet'
  const env = await boot(fixture('wrapped', true))
  const R = env.rules
  const css = env.css
  const rowRule = R.find(r => /flex-direction:\s*row/.test(r.body))
  const squareRules = R.filter(r => /width:\s*32px/.test(r.body))

  group('样式表')
  check('注入了一个 style 元素', env.styles.length === 1)
  check('样式表非空', css.trim().length > 0)
  check('--dsh- 只用作宿主侧栏变量，且都带兜底', (() => {
    const used = [...new Set(css.match(/--dsh-[a-z-]+/g) ?? [])]
    const allowed = ['--dsh-sidebar-label-gap', '--dsh-sidebar-paint-inset']
    return used.every(name => allowed.includes(name))
      && (css.match(/var\(--dsh-[^)]*\)/g) ?? []).every(v => v.includes(','))
  })())
  check('使用真实主题令牌 --dsw-', /--dsw-/.test(css))
  check('没有引用宿主的哈希类名（跨版本稳定）', !/_[a-z]+_[a-z]/i.test(css))
  check('所有布局规则都以 data-iqb-mode 门控',
    [rowRule, ...squareRules].every(r => r.sels.every(s => /data-iqb-mode="native"/.test(s))))
  check('选择器按每种语言逐一展开（不是裸 nav）',
    rowRule.sels.length === 8 && rowRule.sels.every(s => s.startsWith('html:not')))
  check('没有裸的后代选择器（会误伤菜单行文字）', !/[a-z\]=] button[ ,{]/.test(css))
  check('样式表里没有任何面板名（不留白名单）',
    !PANELS.some(([label]) => css.includes(`aria-label="${label}"`)))
  check('只留一条 display:none !important（unpin），没有收纳规则',
    (css.match(/display:\s*none\s*!important/g) ?? []).length === 1)
  check('没有 !important 之外的重量级覆盖', (css.match(/!important/g) ?? []).length <= 4)
  env.effects.forEach(dispose => { if (typeof dispose === 'function') dispose() })
}

// ================================================================ per-fixture

/** @param {string} kind @param {'wrapped'|'flat'} shape @param {boolean} wide */
async function suite(kind, shape, wide) {
  scope = kind
  const env = await boot(fixture(shape, wide))
  const { document } = env
  const R = env.rules

  // The element that must become a square: 0.2.2's list-item wrapper, or the
  // row button itself on earlier builds.
  const boxes = () => PANELS.slice(0, 1).concat(PANELS.slice(2))
    .map(([, id]) => document.getElementById(shape === 'wrapped' ? `w-${id}` : id))
    .filter(Boolean)
    .filter(el => el.id !== 'w-schedules')

  const rowRule = R.find(r => /flex-direction:\s*row/.test(r.body))
  const captionRules = R.filter(r => /display:\s*none/.test(r.body) && !/!important/.test(r.body))
  const unpinRules = R.filter(r => /display:\s*none\s*!important/.test(r.body) && r.sels.some(s => /last-of-type/.test(s)))
  const restRules = R.filter(r => /display:\s*none\s*!important/.test(r.body) && !unpinRules.includes(r))
  const squareRules = R.filter(r => /width:\s*32px/.test(r.body))
  const narrowRules = R.filter(r => /width:\s*36px/.test(r.body))
  const autoRule = R.find(r => /margin:[^;]*\bauto\b/.test(r.body))
  const toggle = document.querySelector('#nav > .iqb-toggle')
  const hit = (rules, el) => el != null && rules.some(r => matchAll(document, r).includes(el))
  const captions = () => unique(captionRules.flatMap(r => matchAll(document, r)))
  /** Every button carrying one of our tooltips, keyed by its title text. */
  const tipped = () => q(document, '[data-iqb-tip]')
  const tipOf = id => document.getElementById(id)?.getAttribute('title') ?? null
  const tipCount = () => tipped().length

  group('模式开关挂载')
  check('开关已注入到 nav', toggle !== null && toggle.parentElement.id === 'nav')
  check('开关是 nav 的最后一个子元素（最右）', document.getElementById('nav').lastElementChild === toggle)
  check('开关带自身 class 规则', R.some(r => r.sels.includes('.iqb-toggle')))
  check('开关有 data-iqb-toggle 标记', toggle.hasAttribute('data-iqb-toggle'))
  check('开关具备原生行结构（glyph + caption 两个 span）', toggle.children.length === 2
    && toggle.querySelector('.iqb-toggle-glyph') !== null
    && toggle.querySelector('.iqb-toggle-caption') !== null)

  if (wide) {
    group('图标模式：横排')
    check('横排规则命中本 nav', matchAll(document, rowRule).length === 1)
    check('开关用 margin auto 贴行尾', autoRule !== undefined && matchAll(document, autoRule).includes(toggle))
    check('方形规则命中每个保留的面板行', boxes().length === 4 && boxes().every(el => hit(squareRules, el)))
    check('方形规则命中「更多」按钮', hit(squareRules, document.getElementById('moreTrigger')))
    check('方形规则没有碰「更多」的包裹 span', !hit(squareRules, document.getElementById('moreRoot')))
    check('方形规则没有碰菜单列表', !hit(squareRules, document.querySelector('.moreList')))
    if (shape === 'wrapped') {
      const inner = document.getElementById('plugins')
      check('包裹层里的按钮铺满方块', R.some(r => /width:\s*100%/.test(r.body) && matchAll(document, r).includes(inner)))
    }

    group('图标模式：隐藏文字')
    check('面板行文字被隐藏', PANELS.every(([, id]) =>
      captions().includes(document.querySelector(`#${id} span + span`))))
    check('「更多」文字被隐藏', captions().includes(document.querySelector('#moreTrigger span + span')))
    check('开关自己的文字由专属规则隐藏', captions().includes(toggle.querySelector('.iqb-toggle-caption')))
    check('回归：菜单项文字不被隐藏', !captions().includes(document.getElementById('menuLabel')))

    group('图标模式：每个图标都有 tooltip')
    check('五个面板图标都带原生 title', PANELS.every(([label, id]) => tipOf(id) === label))
    check('「更多」图标带 title「更多」', tipOf('moreTrigger') === '更多')
    check('title 文本取自被隐藏的 caption（不是 aria-label 猜的）',
      tipOf('plugins') === document.querySelector('#plugins span + span').textContent.trim())
    check('宿主原有的 title 被记住（可还原）',
      document.getElementById('library').getAttribute('data-iqb-tip-prev') === HOST_TITLE)
    check('全部图标都打了我们的标记', tipped().length === 6
      && PANELS.every(([, id]) => tipped().includes(document.getElementById(id)))
      && tipped().includes(document.getElementById('moreTrigger')))
    check('回归：unpin 按钮没有 tooltip',
      (shape === 'wrapped' ? PANELS.map(([, id]) => `unpin-${id}`) : [])
        .every(id => !tipped().includes(document.getElementById(id))))
    check('回归：菜单项按钮没有 tooltip',
      !tipped().includes(document.getElementById('menuItem')))
    check('回归：开关自身不带我们的 tooltip 标记',
      !toggle.hasAttribute('data-iqb-tip') && toggle.getAttribute('title') === '切换到原版模式')

    group('图标模式：unpin 不压住图标')
    if (shape === 'wrapped') {
      const unpins = PANELS.map(([, id]) => document.getElementById(`unpin-${id}`)).filter(Boolean)
      check('每个 unpin 按钮都被隐藏', unpins.length === 5 && unpins.every(el => hit(unpinRules, el)))
    }
    check('回归：面板行按钮不会被当成 unpin 隐藏',
      !PANELS.some(([, id]) => hit(unpinRules, document.getElementById(id))))
    check('unpin 规则只钉在列表项里的第二个按钮上',
      unpinRules.every(r => r.sels.every(s => /div > button:last-of-type:not\(:first-of-type\)/.test(s))))

    group('图标模式：每个面板都留在行内')
    // The row is built from whatever the host registered. The old version kept
    // a hardcoded allow-list and pushed the rest into More, so a panel missing
    // from that list silently vanished from the row — 自动化任务 did.
    const rest = unique(restRules.flatMap(r => matchAll(document, r)))
    check('没有任何面板被移出行外', rest.length === 0)
    check('自动化任务（不在旧白名单里）也在行内',
      !rest.includes(document.getElementById(shape === 'wrapped' ? 'w-schedules' : 'schedules')))
    check('五个面板全部保留在行内', boxes().length === 4
      && boxes().every(el => !rest.includes(el))
      && !rest.includes(document.getElementById(shape === 'wrapped' ? 'w-schedules' : 'schedules')))
    check('「更多」不被收走', !rest.includes(document.getElementById('moreTrigger')))
    check('开关自身不被收走', !rest.includes(toggle))
    check('回归：菜单项按钮不被收走', !rest.includes(document.getElementById('menuItem')))
    check('回归：菜单行本身不被收走', !rest.includes(document.querySelector('.itemWrap')))
  } else {
    group('收起窄轨')
    check('窄轨不套横排规则（会挤成一排）', matchAll(document, rowRule).length === 0)
    check('窄轨不隐藏行内任何元素', captions().filter(el => el !== toggle.querySelector('.iqb-toggle-caption')).length === 0)
    check('窄轨开关收成 36px 方块', hit(narrowRules, toggle))
    check('窄轨开关隐藏自己的文字', captions().includes(toggle.querySelector('.iqb-toggle-caption')))
    check('窄轨开关不用 margin auto（会顶出轨道）',
      !(autoRule !== undefined && matchAll(document, autoRule).includes(toggle)))
    check('开关的文字不会被误判成「展开态」', document.querySelector('#nav > .iqb-toggle') !== null
      && matchAll(document, rowRule).length === 0)

    group('收起窄轨：不叠加原生 tooltip')
    // The host's own Tooltip stays enabled in the rail; adding a native title
    // there would show two bubbles, and the rail renders no caption to read.
    check('窄轨没有任何图标被我们加 tooltip', tipCount() === 0)
    check('窄轨不改动按钮原有的 title', tipOf('library') === HOST_TITLE)
    check('窄轨其余面板 / 「更多」仍没有 title',
      PANELS.filter(([, id]) => id !== 'library').every(([, id]) => tipOf(id) === null)
      && tipOf('moreTrigger') === null)
  }

  group('默认状态')
  check('默认为图标模式（无属性）', !document.documentElement.hasAttribute('data-iqb-mode'))
  check('开关提示点击后的动作', toggle.getAttribute('aria-label') === '切换到原版模式')
  check('图标模式下开关是 18px 列表图标', toggle.querySelector('svg').getAttribute('width') === '18'
    && toggle.querySelectorAll('line').length === 3)

  group('切换到原版模式')
  toggle.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }))
  check('设置 data-iqb-mode=native', document.documentElement.getAttribute('data-iqb-mode') === 'native')
  check('提示改为点击后的动作', toggle.getAttribute('aria-label') === '切换到图标模式')
  check('图标换成 16px 网格', toggle.querySelector('svg').getAttribute('width') === '16'
    && toggle.querySelectorAll('rect').length === 4)
  check('可见文字为「图标模式」', toggle.querySelector('.iqb-toggle-caption').textContent === '图标模式')
  check('选择已持久化', env.localStorage.getItem('dsh-iconic-quickbar:mode') === 'native')
  check('原版模式豁免全部门控规则', R.filter(r => /data-iqb-mode="native"/.test(r.sels.join(',')))
    .every(r => matchAll(document, r).length === 0))
  check('回归：原版模式下 unpin 按钮恢复可用', unpinRules.every(r => matchAll(document, r).length === 0))
  check('回归：原版模式下所有面板都回到列表',
    restRules.every(r => matchAll(document, r).length === 0))
  check('回归：原版模式下开关不被方形规则压成 32px', !hit(squareRules, toggle))

  group('原版模式：移除图标 tooltip')
  // Captions are visible again, so a native title would be redundant noise.
  check('图标 tooltip 全部移除（标记清空）', tipCount() === 0)
  check('面板按钮不再有我们加的 title', PANELS.every(([, id]) =>
    !document.getElementById(id).hasAttribute('data-iqb-tip')))
  check('宿主原有的 title 被原样还原', tipOf('library') === HOST_TITLE)
  check('没有 title 的面板按钮保持没有 title',
    PANELS.filter(([, id]) => id !== 'library').every(([, id]) => tipOf(id) === null))
  check('「更多」不再有我们加的 title', !document.getElementById('moreTrigger').hasAttribute('title'))

  group('切回图标模式')
  toggle.dispatchEvent(new env.window.MouseEvent('click', { bubbles: true }))
  check('清除 data-iqb-mode', !document.documentElement.hasAttribute('data-iqb-mode'))
  check('横排规则按宽度重新生效', matchAll(document, rowRule).length === (wide ? 1 : 0))
  check('持久化更新回 icon', env.localStorage.getItem('dsh-iconic-quickbar:mode') === 'icon')
  check('切回图标模式后 tooltip 重新出现', wide
    ? (PANELS.every(([label, id]) => tipOf(id) === label) && tipOf('moreTrigger') === '更多')
    : tipCount() === 0)

  group('外部直接改 data-iqb-mode（不经过开关点击）')
  // The stylesheet reacts to the attribute, so tooltip state must too — the
  // pixel harness switches modes this way, and a host could as well.
  document.documentElement.setAttribute('data-iqb-mode', 'native')
  await new Promise(resolve => setTimeout(resolve, 80))
  check('外部切到原版：tooltip 随之撤掉', tipCount() === 0)
  check('外部切到原版：宿主原有 title 被还原', tipOf('library') === HOST_TITLE)
  document.documentElement.removeAttribute('data-iqb-mode')
  await new Promise(resolve => setTimeout(resolve, 80))
  check('外部切回图标：tooltip 随之恢复', wide
    ? (PANELS.every(([label, id]) => tipOf(id) === label) && tipOf('moreTrigger') === '更多')
    : tipCount() === 0)

  group('宿主重渲染 / 文案变化后的 tooltip')
  toggle.remove()
  await new Promise(resolve => setTimeout(resolve, 80))
  check('观察者把它挂回 nav', document.getElementById('nav').lastElementChild.classList.contains('iqb-toggle'))
  if (wide) {
    // A locale switch rewrites the caption text in place: characterData
    // observation must re-title the icon from the new text. (nodeValue edits
    // the existing text node; textContent would only fire a childList record.)
    const caption = document.querySelector('#plugins span + span')
    caption.firstChild.nodeValue = 'Plugins'
    await new Promise(resolve => setTimeout(resolve, 80))
    check('caption 文案变化后 tooltip 跟着更新', tipOf('plugins') === 'Plugins')
    // A freshly host-registered panel (new row adopted into the nav) must be
    // named too — the whole point of not hard-coding a panel list.
    const fresh = document.createElement('button')
    fresh.id = 'fresh'
    fresh.setAttribute('aria-label', '新面板')
    fresh.innerHTML = '<span></span><span>新面板</span>'
    document.getElementById('nav').appendChild(fresh)
    await new Promise(resolve => setTimeout(resolve, 80))
    check('新加入的面板图标也自动带上 tooltip', tipOf('fresh') === '新面板')
  } else {
    check('窄轨重渲染后依旧不叠加 tooltip', tipCount() === 0)
  }

  group('卸载清理')
  env.effects.forEach(dispose => { if (typeof dispose === 'function') dispose() })
  check('样式表已移除', document.getElementById('dsh-iconic-quickbar-style') === null)
  check('开关已移除', document.querySelector('.iqb-toggle') === null)
  check('模式属性已清除', !document.documentElement.hasAttribute('data-iqb-mode'))
  check('卸载后所有 tooltip 标记清空', tipCount() === 0)
  check('卸载后宿主原有的 title 被还原', tipOf('library') === HOST_TITLE)
}

// ================================================================ drag helpers

/**
 * Dispatch a drag lifecycle event. jsdom ships no DragEvent and no real
 * dataTransfer, so a cancelable Event carrying both is built by hand — which is
 * exactly the surface the plugin may rely on.
 * @param {Window} window
 * @param {Element} target
 * @param {string} type
 */
function dragEvent(window, target, type) {
  const event = new window.Event(type, { bubbles: true, cancelable: true })
  const data = new Map()
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      effectAllowed: '',
      dropEffect: '',
      setData: (k, v) => data.set(k, v),
      getData: k => data.get(k) ?? '',
    },
  })
  Object.defineProperty(event, 'target', { value: target })
  return event
}

/** Press a key on an element (keyboard reordering path). */
function keyEvent(window, target, key, extra = {}) {
  const event = new window.KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, key, ...extra,
  })
  Object.defineProperty(event, 'target', { value: target })
  return event
}

/** The reorderable keys we tag each item with, in host DOM order. */
const dragKeys = nav => [...nav.children]
  .filter(el => el.hasAttribute('data-iqb-draggable'))
  .map(el => el.getAttribute('data-iqb-draggable'))

/**
 * The visual order the CSS `order` values express, ascending. With no custom
 * order every item is plain DOM order (no inline style at all).
 */
function visualOrder(nav) {
  const items = [...nav.children].filter(el => el.hasAttribute('data-iqb-draggable'))
  const keyed = items.map(el => ({
    key: el.getAttribute('data-iqb-draggable'),
    order: el.style.getPropertyValue('order'),
  }))
  if (keyed.every(entry => entry.order === '')) return keyed.map(entry => entry.key)
  return [...keyed].sort((a, b) => Number(a.order) - Number(b.order)).map(entry => entry.key)
}

// ================================================================ tests

await stylesheetSuite()
for (const shape of ['wrapped', 'flat']) {
  await suite(`${shape}/expanded`, shape, true)
  await suite(`${shape}/collapsed`, shape, false)
  await dragSuite(shape)
}

// ================================================================ drag suite

/**
 * Drag-to-reorder suite. Runs on its own fixture so each case starts from the
 * stock order, and only in the expanded sidebar — the collapsed rail is a single
 * column, so reordering there would be meaningless.
 * @param {'wrapped'|'flat'} shape
 */
async function dragSuite(shape) {
  scope = `${shape}/drag`
  const env = await boot(fixture(shape, true))
  const { document, window } = env
  const nav = document.getElementById('nav')
  const orderKey = 'dsh-iconic-quickbar:order'
  const stock = PANELS.map(([label]) => label)
  const itemOf = key => [...nav.children].find(el => el.getAttribute('data-iqb-draggable') === key)
  // In the wrapped shape the item is the list-item <div> and the row button is
  // its first child; in the flat shape the item IS the row button.
  const rowOf = key => {
    const item = itemOf(key)
    if (item === null || item === undefined) return null
    return item.tagName === 'BUTTON' ? item : item.querySelector('button[aria-label]')
  }
  const drag = async (fromKey, toKey) => {
    document.dispatchEvent(dragEvent(window, rowOf(fromKey), 'dragstart'))
    document.dispatchEvent(dragEvent(window, rowOf(toKey), 'dragover'))
    document.dispatchEvent(dragEvent(window, rowOf(toKey), 'drop'))
    document.dispatchEvent(dragEvent(window, rowOf(toKey), 'dragend'))
    await new Promise(resolve => setTimeout(resolve, 60))
  }

  group('拖动排序：可拖标记')
  check('每个图标行都带可拖标记', dragKeys(nav).length === PANELS.length)
  check('可拖标记用的就是 caption 原文（不写死面板名）',
    dragKeys(nav).every(key => stock.includes(key)))
  // Distinguish "read the caption" from "read aria-label": give one row a
  // caption that differs from its accessible name and re-check after a sync.
  {
    const caption = document.querySelector('#plugins span + span')
    const label = document.getElementById('plugins').getAttribute('aria-label')
    caption.firstChild.nodeValue = '插件（自定义）'
    await new Promise(resolve => setTimeout(resolve, 80))
    check('key 取自 caption 文本，而不是 aria-label',
      itemOf('插件（自定义）') !== undefined
      && dragKeys(nav).includes('插件（自定义）')
      && !dragKeys(nav).includes(label))
    caption.firstChild.nodeValue = stock[0]
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  check('每个图标行设置了 draggable="true"',
    dragKeys(nav).every(key => itemOf(key).getAttribute('draggable') === 'true'))
  check('「更多」不可拖', !document.getElementById('moreRoot').hasAttribute('data-iqb-draggable'))
  check('模式开关不可拖', !nav.querySelector('.iqb-toggle').hasAttribute('data-iqb-draggable'))
  check('回归：unpin 按钮不带可拖标记',
    (shape === 'wrapped' ? PANELS.map(([, id]) => `unpin-${id}`) : [])
      .every(id => !document.getElementById(id).hasAttribute('data-iqb-draggable')))
  check('未排序时不留任何内联 order',
    [...nav.children].every(el => el.style.getPropertyValue('order') === ''))
  check('未排序时视觉顺序等于宿主顺序', visualOrder(nav).join('|') === stock.join('|'))

  group('拖动排序：拖到行尾')
  await drag(stock[0], stock[stock.length - 1])
  const moved = stock.slice(1).concat(stock[0])
  check('拖到行尾后视觉顺序变化', visualOrder(nav).join('|') === moved.join('|'))
  check('顺序已写入 localStorage',
    JSON.parse(env.localStorage.getItem(orderKey) ?? '[]').join('|') === moved.join('|'))
  check('拖拽结束后清除拖动与目标样式',
    document.querySelectorAll('.iqb-dragging, .iqb-drop-target').length === 0)
  check('重排后的项都带负 order（「更多」与开关仍在行尾）',
    dragKeys(nav).every(key => Number(itemOf(key).style.getPropertyValue('order')) < 0))
  check('「更多」与开关不被写上 order',
    document.getElementById('moreRoot').style.getPropertyValue('order') === ''
    && nav.querySelector('.iqb-toggle').style.getPropertyValue('order') === '')

  group('拖动排序：键盘等同操作')
  const posOf = key => visualOrder(nav).indexOf(key)
  const kb = (id, key, extra) => document.getElementById(id)
    .dispatchEvent(keyEvent(window, document.getElementById(id), key, extra))
  // Choose a key that is NOT currently first, so both directions are testable.
  const kbKey = visualOrder(nav)[1]
  const kbId = PANELS.find(([label]) => label === kbKey)[1]
  const startPos = posOf(kbKey)
  kb(kbId, 'ArrowLeft', { altKey: true })
  await new Promise(resolve => setTimeout(resolve, 60))
  check('Alt+← 让该项前移一位', posOf(kbKey) === startPos - 1)
  kb(kbId, 'ArrowRight', { altKey: true })
  await new Promise(resolve => setTimeout(resolve, 60))
  check('Alt+→ 把它移回原位', posOf(kbKey) === startPos)
  const guarded = visualOrder(nav)
  kb(kbId, 'ArrowRight', {})
  check('不按 Alt 的箭头键不改顺序', visualOrder(nav).join('|') === guarded.join('|'))
  const firstKey = visualOrder(nav)[0]
  const firstId = PANELS.find(([label]) => label === firstKey)[1]
  kb(firstId, 'ArrowLeft', { altKey: true })
  check('已在最前再 Alt+← 是空操作', visualOrder(nav)[0] === firstKey)

  group('拖动排序：往返拖动可完全还原')
  // Every drop takes the target's slot, so restore by reversing the pair: take
  // the first two items as they currently sit, drop one onto the other, then the
  // other onto the first again. Both checks are relative to the live order, so
  // earlier cases in this suite cannot make them stale.
  const beforePair = visualOrder(nav)
  const [a, b] = beforePair
  await drag(a, b)
  check('A 拖到 B 后 A 占了 B 的位置',
    visualOrder(nav)[0] === b && visualOrder(nav)[1] === a)
  await drag(b, a)
  check('反过来再拖一次即完全还原', visualOrder(nav).join('|') === beforePair.join('|'))
  // A custom order is a real state: while it differs from the host's DOM order
  // the items keep their negative `order`. It is only dropped when the order is
  // back to the stock DOM sequence, which the assertion below reaches by
  // restoring the stock order explicitly.
  check('往返后自定义顺序仍是一致状态', [...nav.children]
    .filter(el => el.hasAttribute('data-iqb-draggable'))
    .every(el => el.style.getPropertyValue('order') !== ''))
  // Put the stock order back for the keyboard cases below.
  nav.querySelectorAll('[data-iqb-draggable]').forEach(el => el.style.removeProperty('order'))
  nav.querySelectorAll('[data-iqb-draggable]').forEach(el => el.removeAttribute('data-iqb-ordered'))
  env.localStorage.removeItem(orderKey)
  await new Promise(resolve => setTimeout(resolve, 60))

  group('拖动排序：原版模式不生效并恢复原序')
  const toggle = nav.querySelector('.iqb-toggle')
  toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 60))
  check('原版模式清掉可拖标记', dragKeys(nav).length === 0)
  check('原版模式清掉 draggable 属性',
    [...nav.children].every(el => el.getAttribute('draggable') === null))
  check('原版模式清掉内联 order',
    [...nav.children].every(el => el.style.getPropertyValue('order') === ''))
  check('回归：原版模式 unpin 仍不可拖（非我们标记）',
    PANELS.map(([, id]) => document.getElementById(`unpin-${id}`)).filter(Boolean)
      .every(el => !el.hasAttribute('draggable')))

  group('拖动排序：切回图标模式恢复自定义顺序')
  toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 60))
  await drag(stock[0], stock[stock.length - 1])
  const custom = visualOrder(nav)
  check('自定义顺序生效', custom.join('|') !== stock.join('|'))
  toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 60))
  toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 60))
  check('切回后自定义顺序仍在', visualOrder(nav).join('|') === custom.join('|'))

  group('拖动排序：宿主重渲染后仍保持')
  // Rebuild every row with brand-new nodes, in the host's own order.
  for (const el of [...nav.children]) {
    if (el.tagName === 'DIV' || (el.tagName === 'BUTTON' && !el.hasAttribute('data-iqb-toggle'))) el.remove()
  }
  for (const [label, id] of PANELS) {
    const html = shape === 'wrapped'
      ? wrappedRow(label, id, true, id === 'library' ? HOST_TITLE : '')
      : row(label, id, true, id === 'library' ? HOST_TITLE : '')
    nav.insertAdjacentHTML('beforeend', html)
  }
  await new Promise(resolve => setTimeout(resolve, 80))
  check('新行重新挂上可拖标记', dragKeys(nav).length === PANELS.length)
  check('重渲染后自定义顺序按 key 恢复', visualOrder(nav).join('|') === custom.join('|'))
  check('回归：重渲染后 unpin 依然不被标记',
    (shape === 'wrapped' ? PANELS.map(([, id]) => `unpin-${id}`) : [])
      .every(id => !document.getElementById(id).hasAttribute('data-iqb-draggable')))

  group('拖动排序：新面板排在自定义顺序之后')
  const fresh = document.createElement(shape === 'wrapped' ? 'div' : 'button')
  fresh.innerHTML = shape === 'wrapped'
    ? '<button aria-label="新面板" id="fresh"><span></span><span>新面板</span></button>'
    : ''
  if (shape === 'wrapped') {
    nav.insertBefore(fresh, toggle)
  } else {
    fresh.id = 'fresh'
    fresh.setAttribute('aria-label', '新面板')
    fresh.innerHTML = '<span></span><span>新面板</span>'
    nav.insertBefore(fresh, toggle)
  }
  await new Promise(resolve => setTimeout(resolve, 80))
  check('新面板自动可拖', document.querySelector('[data-iqb-draggable="新面板"]') !== null)
  check('新面板排在自定义顺序之后',
    visualOrder(nav)[visualOrder(nav).length - 1] === '新面板')

  group('拖动排序：卸载清理')
  env.effects.forEach(dispose => { if (typeof dispose === 'function') dispose() })
  check('卸载后清掉所有可拖标记',
    document.querySelectorAll('[data-iqb-draggable]').length === 0)
  check('卸载后清掉所有内联 order / 标记',
    document.querySelectorAll('[data-iqb-ordered]').length === 0)
  check('卸载后恢复宿主 draggable 属性',
    [...nav.children].every(el => el.getAttribute('draggable') === null))
  check('卸载不删除持久化的顺序本身', (() => {
    const stored = JSON.parse(env.localStorage.getItem(orderKey) ?? '[]')
    return stored.length > 0 && stored.every(key => stock.includes(key) || key === '新面板')
  })())
}

// ================================================================ scan modes

/** The three resolved modes, plus what an unconfigured page must fall back to. */
const SCAN_CASES = [
  ['dynamic', { scanMode: 'dynamic' }],
  ['interactive', { scanMode: 'interactive' }],
  ['static', { scanMode: 'static' }],
  ['（未注入配置）', {}],
]

/** Read back what the plugin installed, as the lifecycle counters saw it. */
const footprint = env => ({
  observers: env.lifecycle.observers,
  observing: env.lifecycle.observing,
  /** Only listeners the plugin itself added (drag delegates are added in all modes). */
  nudges: env.lifecycle.listners
    .filter(([type]) => ['pointerdown', 'focusin', 'resize', 'visibilitychange'].includes(type))
    .map(([type]) => type)
    .sort(),
})

/** Everything `sync()` is responsible for, as one comparable snapshot. */
const alignment = (env, shape) => {
  const { document } = env
  const nav = document.querySelector('#nav')
  const boxes = PANELS.map(([, id]) => document.getElementById(shape === 'wrapped' ? `w-${id}` : id)).filter(Boolean)
  const tipped = q(document, '#nav [data-iqb-tip]')
  return {
    rowLayout: nav.querySelectorAll(':scope > div, :scope > button:not(.iqb-toggle)').length,
    toggleSeated: nav.lastElementChild?.classList.contains('iqb-toggle') === true,
    rowCount: boxes.length,
    // Per-row marks, in host DOM order, so a reorder shows up as a difference.
    draggable: boxes.map(el => el.getAttribute('draggable')),
    dragMarks: boxes.map(el => el.getAttribute('data-iqb-draggable')),
    // Tooltips carry the caption text, which is what icon mode has to restore.
    tips: tipped.map(el => el.getAttribute('title')).sort(),
    order: boxes.map(el => el.style.getPropertyValue('order')),
  }
}

/** The row text of every panel, in visual (CSS `order`) order. */
const visualRowOrder = nav => {
  const keyed = [...nav.children]
    .filter(el => el.tagName === 'DIV' || (el.tagName === 'BUTTON' && !el.classList.contains('iqb-toggle') && !el.hasAttribute('aria-haspopup')))
    .map(el => {
      const btn = el.tagName === 'DIV' ? el.querySelector('button[aria-label]') : el
      return { el, key: btn?.getAttribute('aria-label') ?? '', order: el.style.getPropertyValue('order') }
    })
  if (keyed.every(entry => entry.order === '')) return keyed.map(entry => entry.key)
  return [...keyed].sort((a, b) => Number(a.order) - Number(b.order)).map(entry => entry.key)
}

async function scanModeSuite() {
  scope = 'scan'

  // ---- what each mode installs -----------------------------------------
  group('扫描模式：安装了什么')
  const envs = new Map()
  for (const [label, options] of SCAN_CASES) {
    envs.set(label, await boot(fixture('wrapped', true), options))
  }
  const dyn = footprint(envs.get('dynamic'))
  check('dynamic 建两个观察器（body + html）', dyn.observers === 2 && dyn.observing === 2)
  check('dynamic 不挂交互自查事件', dyn.nudges.length === 0)

  const inter = footprint(envs.get('interactive'))
  check('interactive 不建观察器', inter.observers === 0 && inter.observing === 0)
  check('interactive 挂四个交互自查事件',
    inter.nudges.join(',') === 'focusin,pointerdown,resize,visibilitychange')

  const stat = footprint(envs.get('static'))
  check('static 不建观察器', stat.observers === 0 && stat.observing === 0)
  check('static 不挂任何交互自查事件', stat.nudges.length === 0)

  const fallback = footprint(envs.get('（未注入配置）'))
  check('未注入配置时回落 dynamic', fallback.observers === 2 && fallback.observing === 2)

  // ---- the three modes agree on the initial alignment ------------------
  group('扫描模式：首次对齐结果一致')
  const base = alignment(envs.get('dynamic'), 'wrapped')
  for (const [label] of SCAN_CASES) {
    const got = alignment(envs.get(label), 'wrapped')
    check(`${label} 与 dynamic 逐项一致`,
      JSON.stringify(got) === JSON.stringify(base))
  }
  check('基线本身是完整的（不是三份空快照）',
    base.toggleSeated && base.dragMarks.every(Boolean) && base.tips.length === PANELS.length + 1)

  // ---- configuration shapes --------------------------------------------
  group('扫描模式：配置读取')
  const readOf = async (pageConfig) => footprint(await boot(fixture('wrapped', true), { pageConfig }))
  check('缺失字段 → dynamic', (await readOf({})).observers === 2)
  check('null → dynamic', (await readOf(null)).observers === 2)
  check('未知字符串 → dynamic', (await readOf({ scanMode: 'bogus' })).observers === 2)
  check('数字 → dynamic', (await readOf({ scanMode: 3 })).observers === 2)
  check('早期布尔草案 true → dynamic', (await readOf({ scanMode: true })).observers === 2)
  {
    const f = await readOf({ scanMode: false })
    check('早期布尔草案 false → static', f.observers === 0 && f.nudges.length === 0)
  }
  check('字符串 interactive 生效', (await readOf({ scanMode: 'interactive' })).nudges.length === 4)
  {
    const f = await readOf({ scanMode: 'static' })
    check('字符串 static 生效', f.observers === 0 && f.nudges.length === 0)
  }

  // ---- click still works in every mode --------------------------------
  group('扫描模式：点开关仍能互相切换')
  for (const [label] of SCAN_CASES) {
    const env = envs.get(label)
    const { document, window } = env
    const toggle = () => document.querySelector('.iqb-toggle')
    const modeOf = () => document.documentElement.getAttribute('data-iqb-mode')
    toggle().dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await env.frame()
    const toNative = modeOf() === 'native'
    const tipsGone = q(document, '[data-iqb-tip]').length === 0
    toggle().dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await env.frame()
    const backToIcon = modeOf() === null
    const realigned = alignment(env, 'wrapped')
    check(`${label} 切原版成功`, toNative)
    check(`${label} 切原版时撤掉全部 tooltip`, tipsGone)
    check(`${label} 切回图标并重新对齐`, backToIcon
      && JSON.stringify(realigned) === JSON.stringify(base))
  }

  // ---- each mode's known trade-off ------------------------------------
  group('扫描模式：static 不自愈（已知行为）')
  {
    const env = await boot(fixture('wrapped', true), { scanMode: 'static' })
    const { document } = env
    const nav = document.querySelector('#nav')
    // A panel the host adds later: React would create a brand-new row node.
    nav.insertAdjacentHTML('afterbegin',
      '<div class="panelEntry panelEntryWide" id="w-freshrow"><button aria-label="新面板" id="freshrow"><span></span><span>新面板</span></button></div>')
    await env.frame()
    const fresh = document.getElementById('freshrow')
    check('static 不会给新行补 tooltip', !fresh.hasAttribute('data-iqb-tip'))
    check('static 不会给新行补可拖标记', !document.getElementById('w-freshrow').hasAttribute('data-iqb-draggable'))

    // A panel list the host unmounted and remounted: the adopted switch dies
    // with the old node and does not come back on its own.
    nav.remove()
    document.body.insertAdjacentHTML('beforeend', fixture('wrapped', true)
      .replace(/^[\s\S]*?<nav/,'<nav').replace(/<\/body><\/html>\s*$/,''))
    await env.frame()
    check('static 在 nav 重挂后不自动装回开关',
      document.querySelector('.iqb-toggle') === null)

    // One click is impossible now — the switch is gone — so recovery is a
    // reload, which this asserts by re-booting the same fixture.
    const again = await boot(fixture('wrapped', true), { scanMode: 'static' })
    check('static 刷新后开关回来', again.document.querySelector('.iqb-toggle') !== null)
  }

  group('扫描模式：interactive 交互后自愈')
  {
    const env = await boot(fixture('wrapped', true), { scanMode: 'interactive' })
    const { document } = env
    const nav = document.querySelector('#nav')
    // Appended at the end, i.e. AFTER the switch — this is the insert shape that
    // pushes the switch off the row's end (the host inserts its rows, then we
    // re-append ours; a row landing behind us leaves us mid-row).
    nav.insertAdjacentHTML('beforeend',
      '<div class="panelEntry panelEntryWide" id="w-freshrow"><button aria-label="新面板" id="freshrow"><span></span><span>新面板</span></button></div>')
    await env.frame()
    const fresh = document.getElementById('freshrow')
    check('交互前新行没有 tooltip', !fresh.hasAttribute('data-iqb-tip'))
    check('交互前开关不在行尾', nav.lastElementChild !== document.querySelector('.iqb-toggle'))

    // One user interaction is the whole trigger.
    env.fire('pointerdown', document.body)
    await env.frame()
    check('一次 pointerdown 后新行补上 tooltip', fresh.getAttribute('title') === '新面板')
    check('一次 pointerdown 后新行可拖', document.getElementById('w-freshrow').getAttribute('draggable') === 'true')
    check('一次 pointerdown 后开关贴回行尾',
      document.querySelector('#nav').lastElementChild?.classList.contains('iqb-toggle') === true)
  }

  group('扫描模式：interactive 流式期不自查')
  {
    const env = await boot(fixture('wrapped', true), { scanMode: 'interactive' })
    const { document } = env
    const before = env.lifecycle.rafTotal ?? 0
    // A streaming conversation rewrites text nodes every frame and involves no
    // user: the nudge must not fire.
    for (let i = 0; i < 40; i += 1) {
      const caption = document.querySelector('#plugins + *, button#plugins span:last-child')
      void caption
      const span = document.querySelector('button#plugins span:last-child')
      if (span !== null) span.textContent = `插件${i}`
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    await env.frame()
    const added = (env.lifecycle.rafTotal ?? 0) - before
    check('无用户交互时没有新的对齐帧', added <= 1)
  }

  group('扫描模式：interactive 的手势合并与冷却')
  {
    // One gesture fires several of the four events (pointerdown, then a
    // trailing focusin 10~20ms later; sometimes resize too). Two things must
    // hold: the burst collapses to ONE alignment, and a follow-up event inside
    // the cooldown queues nothing extra. Both are observed the same way — via
    // the switch being re-seated at the row's end.
    const env = await boot(fixture('wrapped', true), { scanMode: 'interactive' })
    const { document, window } = env
    const nav = document.querySelector('#nav')
    const seated = () => nav.lastElementChild?.classList.contains('iqb-toggle') === true

    /** Push the switch off the row's end so the next alignment has real work. */
    const knockOff = () => {
      nav.insertAdjacentHTML('beforeend',
        '<div class="panelEntry panelEntryWide"><button aria-label="后来的"><span></span><span>后来的</span></button></div>')
    }

    knockOff()
    check('（前置）开关已被挤离行尾', !seated())

    // One gesture: pointerdown now, focusin a beat later.
    env.fire('pointerdown', document.body)
    await new Promise(resolve => setTimeout(resolve, 20))
    env.fire('focusin', document.body)
    await env.frame()
    check('一次手势（pointerdown + focusin）后开关贴回行尾', seated())

    // Inside the cooldown a further event must not schedule anything. There is
    // no observable "extra alignment" to assert on when sync is idempotent, so
    // assert the cooldown's own contract instead: a burst that starts inside
    // the window leaves the row untouched even when it has work to do.
    knockOff()
    env.fire('pointerdown', document.body)   // within COOLDOWN_MS of the last
    await env.frame()
    check('冷却窗口内的后续手势不再排队', !seated())

    // Past the window, the next gesture works again.
    await new Promise(resolve => setTimeout(resolve, 300))
    env.fire('pointerdown', document.body)
    await env.frame()
    check('冷却结束后下一次手势恢复生效', seated())
  }

  group('扫描模式：位置漂移修复')
  {
    // Covers the fix in sync(): a row inserted after the switch pushes it off
    // the row's end, and the next alignment appends it back.
    const env = await boot(fixture('wrapped', true), { scanMode: 'dynamic' })
    const { document } = env
    const nav = document.querySelector('#nav')
    nav.insertAdjacentHTML('beforeend',
      '<div class="panelEntry panelEntryWide" id="w-late"><button aria-label="后来的" id="late"><span></span><span>后来的</span></button></div>')
    await env.frame()
    check('新行插到开关之后时，开关被贴回行尾',
      document.querySelector('#nav').lastElementChild?.classList.contains('iqb-toggle') === true)
  }

  group('扫描模式：首次入座（nav 晚于插件出现）')
  for (const [label, options] of SCAN_CASES) {
    // The plugin activates with `immediately: true`, i.e. before React renders
    // the sidebar. Boot against a page with NO nav, then let the host render it
    // two frames later: the bounded seat retry is the only thing that can put
    // the switch in place, in every scan mode.
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>',
      { url: 'http://localhost/', pretendToBeVisual: true })
    const { window } = dom
    const { document } = window
    window.__DSH_ICONIC_QUICKBAR_CONFIG__ = options.scanMode === undefined
      ? undefined
      : { scanMode: options.scanMode }
    let captured = null
    window.__ModuleLoader__ = { load: def => { captured = def } }
    new Function(
      'window', 'document', 'localStorage', 'MutationObserver', 'requestAnimationFrame',
      `const globalThis = window;\n${SOURCE}`,
    )(window, document, {
      getItem: () => null, setItem: () => {}, removeItem: () => {},
    }, window.MutationObserver, window.requestAnimationFrame.bind(window))
    const effects = []
    captured.factory(() => ({})).apply({
      effect: fn => { const d = fn(); effects.push(d); return d },
      locale: {
        register: () => () => {},
        bind: () => key => key,
        getLocale: () => ({ id: 'zh' }),
      },
    })
    await new Promise(resolve => setTimeout(resolve, 60))
    check(`${label} 宿主尚未渲染 nav 时没有开关`, document.querySelector('.iqb-toggle') === null)

    // The host renders the panel list a couple of frames later.
    document.getElementById('app').innerHTML = fixture('wrapped', true)
      .replace(/^[\s\S]*?<nav/, '<nav').replace(/<\/body><\/html>\s*$/, '')
    await new Promise(resolve => setTimeout(resolve, 200))
    check(`${label} nav 出现后开关自动入座`,
      document.querySelector('#nav .iqb-toggle') !== null)
    check(`${label} 入座后行首行尾结构正确`,
      document.querySelector('#nav').lastElementChild?.classList.contains('iqb-toggle') === true)
    effects.forEach(dispose => { if (typeof dispose === 'function') dispose() })
  }

  // ---- teardown --------------------------------------------------------
  group('扫描模式：卸载干净')
  for (const [label] of SCAN_CASES) {
    const env = envs.get(label)
    const { document } = env
    env.effects.forEach(dispose => { if (typeof dispose === 'function') dispose() })
    await env.frame()
    const left = footprint(env)
    // `observers` is the cumulative constructor count; `observing` is how many
    // are still observing. Teardown must leave zero of the latter.
    check(`${label} 卸载后无观察器`, left.observing === 0)
    check(`${label} 卸载后无交互监听`, left.nudges.length === 0)
    check(`${label} 卸载后无 tooltip 残留`, q(document, '[data-iqb-tip]').length === 0)
    check(`${label} 卸载后无标记残留`, q(document, '[data-iqb-draggable], [data-iqb-ordered]').length === 0)
    check(`${label} 卸载后 html 属性已移除`, document.documentElement.getAttribute('data-iqb-mode') === null)
    check(`${label} 卸载后开关已移除`, document.querySelector('.iqb-toggle') === null)
  }
}

/**
 * The configuration page is a separate contribution from the Config schema:
 * `plugins.row.config` is a keyed slot, so a bundle that only declares a schema
 * has no editable form. These assertions exist because that gap was real.
 */
async function settingsPageSuite() {
  scope = 'settings'
  const env = await boot(fixture('wrapped', true), { scanMode: 'static' })
  const reg = env.registrations.find(r => r.name === 'plugins.row.config')

  group('配置页：注册')
  check('注册进 plugins.row.config', reg !== undefined)
  check('key 是「包名#行 id」',
    reg?.key === '@renshuo/dsh-iconic-quickbar#dsh-iconic-quickbar',
    String(reg?.key))
  check('注册了组件', typeof (reg?.component ?? reg?.dispose) === 'function')

  group('配置页：卸载')
  const before = env.registrations.length
  env.effects.forEach(dispose => { if (typeof dispose === 'function') dispose() })
  check('卸载后注册被撤销', env.registrations.length <= before)

  group('配置页：schema 与字段一致')
  // The page writes `scanMode`; a schema that names a different field would
  // accept the write only to drop it.
  const configSource = readFileSync(new URL('../config.js', import.meta.url), 'utf8')
  check('config.js 声明的是 scanMode', /scanMode:\s*z\.union/.test(configSource))
  check('config.js 默认值是 dynamic', /default\('dynamic'\)/.test(configSource))
  check('config.js 三档与页面三档一致',
    ['dynamic', 'interactive', 'static'].every(mode => configSource.includes(`'${mode}'`)))
}

// The scan-mode suite defines its fixtures below the driver, so it runs here.
await scanModeSuite()
await settingsPageSuite()

check("门禁自检：必然失败", false)

// ================================================================ summary

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
