# 开发计划：三档扫描模式

> 依据：[需求说明](./req-dynamic-scan.md) ｜ 目标版本 1.4.0 ｜ 2026-11-15
> 已定决策：D1 宿主 Config + index-inject、D2 三档、D3 纯静态必须独立存在

---

## 阶段 0：先落地已有的性能修复（约半小时）

这部分代码**已写好并在工作区**，只是没提交。先独立提交，与三档功能解耦，回滚时互不牵连。

| 改动 | 位置 | 现状 |
|---|---|---|
| 全文档扫描收窄到 nav | `syncDrag`、`clearAllDragMarks(nav)` | 已改 |
| `clearTips(root)` 增加根节点参数 | `clearTips`、`syncTips` | 已改 |
| 缓存 nav 节点（`isConnected` 失效） | `findNav` | 已改 |
| 写入前比对属性值 | `syncDrag` 末段 | 已改 |

- [ ] `npm test` 全绿（当前 303 项，已确认）
- [ ] `git commit -m "perf: 把每帧的全文档扫描收窄到面板列表"`

---

## 阶段 1：宿主半部（配置项本身）

### 1.1 新增 `config.js`

```js
import z from '@deepseek-ai/schemastery'

export const CONFIG_GLOBAL = '__DSH_ICONIC_QUICKBAR_CONFIG__'

export const SCAN_MODES = ['dynamic', 'interactive', 'static']

export const Config = z.object({
  scanMode: z.union(SCAN_MODES).default('dynamic')
    .description('扫描模式：dynamic 持续观察页面变化；interactive 不观察但交互时自查；static 只在点击模式开关时对齐。修改后需刷新页面生效。')
    .volatile(),
})
```

要点：

- **必须 `.volatile()`**：否则改配置会重启整个 Host 插件行，而不是原地生效。
- schemastery（不是 zod）：`SettingsForms.schema()` 要求 schema 带 `toJSON`，
  否则配置项不出现在插件页。
- 枚举用 `z.union([...])`，与宿主 `ui-theme` 的 `preference: z.union([...])` 同款写法。

### 1.2 改写 `index.js`

```js
import { CONFIG_GLOBAL } from './config.js'
export { Config, SCAN_MODES } from './config.js'

/** Host half: publish the browser-facing configuration, nothing else. */
export function apply(ctx, config) {
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: CONFIG_GLOBAL, value: config })
  })
}
```

现在 `index.js` 是空 `apply()`，正好填。**不要在 Host 里读 `scanMode` 做判断**——它只负责投递。

### 1.3 依赖与清单

- `package.json`：`dependencies: { "@deepseek-ai/schemastery": "^3.19.0" }`
  （npm 有 3.19.0，本机实测可安装；**注意**：实测装它会带进 `@standard-schema` 与 `cosmokit`，
  需确认这三个都是纯 JS、无原生模块）
- `files` 加 `config.js`；`exports` 加 `"./config": "./config.js"`
- `cordis.patch.yml` 不用改——缺省走 schema 默认值 `dynamic`

### 1.4 验收

- [ ] `dsh --profile web --dump-config` 能看到本行与 `scanMode` 默认值
- [ ] 页面 `index.html` 出现 `globalThis["__DSH_ICONIC_QUICKBAR_CONFIG__"] = {"scanMode":"dynamic"}`
- [ ] 插件页 → 本插件 → 出现配置表单，三档可选、可保存
- [ ] 改配置后刷新页面，值生效

---

## 阶段 2：客户端读配置 + 三路分支

### 2.1 读取与兼容

```js
/** Host-injected configuration; anything unexpected falls back to dynamic. */
function readScanMode() {
  try {
    const raw = globalThis[CONFIG_GLOBAL]
    if (raw === null || typeof raw !== 'object') return 'dynamic'
    const value = raw.scanMode
    // 兼容早期布尔草案：true→dynamic，false→static
    if (value === true) return 'dynamic'
    if (value === false) return 'static'
    return SCAN_MODES.includes(value) ? value : 'dynamic'
  } catch { return 'dynamic' }
}
```

**任何异常/缺失/非法值一律回落 `dynamic`**——最坏情况是"和现在一样"，不能是"功能失效"。

### 2.2 拆出三个驱动

现在观察器创建与 `sync()` 调用混在 `mountSwitch` 尾部（[client.js:861](../client.js#L861) 起）。
目标结构：

```js
function mountSwitch(ctx) {
  ...
  const scanMode = readScanMode()
  let queued = false
  const schedule = () => { ... }        // 不变，三档共用节流

  const drive = installDriver(scanMode, schedule)   // 返回 teardown

  sync()                                 // 首次对齐，三档都要

  return () => {
    drive()
    ...其余不变
  }
}
```

```js
/** What wakes sync(): host mutations, user interaction, or nothing but clicks. */
function installDriver(scanMode, schedule) {
  const teardown = []
  if (scanMode === 'dynamic') teardown.push(installObservers(schedule))
  if (scanMode === 'interactive') teardown.push(installInteractiveNudge(schedule))
  // 三档都需要首次入座的有界重试（R1）
  teardown.push(installBoundedSeat(schedule))
  return () => { for (const off of teardown.reverse()) off() }
}
```

### 2.3 首次入座（R1，三档共用）

apply 早期 nav 还不存在，必须重试到它出现，否则开关永远不挂上：

```js
const SEAT_MAX_FRAMES = 180   // ≈3 秒

/** Bounded rAF retry until the switch is seated; always ends, never observes. */
const installBoundedSeat = (schedule) => {
  if (typeof requestAnimationFrame !== 'function') return () => {}
  let frames = 0
  let handle = 0
  let stopped = false
  const tick = () => {
    if (stopped) return
    if (document.querySelector('.iqb-toggle') !== null) return   // 已就位，收工
    schedule()
    if (++frames >= SEAT_MAX_FRAMES) return                       // 上限，安静放弃
    handle = requestAnimationFrame(tick)
  }
  handle = requestAnimationFrame(tick)
  return () => { stopped = true; if (handle !== 0) cancelAnimationFrame(handle) }
}
```

- 一次性、有上限、成功即停。不是观察器、不是轮询。
- 上限内没出现（例如侧栏被关着）就放弃，用户下次刷新或点开关再说。
- **测试要能排除它**：验收里"5 秒内无 setTimeout/setInterval"必须把这段 rAF 排除在外。

### 2.4 动态档（`installObservers`）

原样抽取现有两个观察器，行为一字不改：

```js
const installObservers = (schedule) => {
  const body = new MutationObserver(schedule)
  body.observe(document.body, { childList: true, characterData: true, subtree: true })
  const root = new MutationObserver(schedule)
  root.observe(document.documentElement, { attributes: true, attributeFilter: [ATTR] })
  return () => { body.disconnect(); root.disconnect() }
}
```

### 2.5 半动态档（`installInteractiveNudge`）

```js
/** Fire one deferred sync() per user interaction; never on host mutations. */
const installInteractiveNudge = (schedule) => {
  let armed = false
  const once = () => {
    if (armed) return
    armed = true
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => { armed = false; schedule() })
    } else {
      setTimeout(() => { armed = false; schedule() }, 16)
    }
  }
  const types = ['pointerdown', 'focusin', 'resize', 'visibilitychange']
  for (const type of types) document.addEventListener(type, once, true)
  return () => { for (const type of types) document.removeEventListener(type, once, true) }
}
```

- **流式输出期间一次都不触发**（流式不产生用户交互），所以全部收益保留。
- `pointerdown` 用捕获阶段：宿主可能 `stopPropagation`，捕获阶段保证我们先看到。

### 2.6 纯静态档

**什么都不装**。`installDriver` 在这个分支只返回 `installBoundedSeat`。
唯一会调 `sync()` 的地方是 `onClick`（[client.js:602](../client.js#L602)），它本来就调了。

需要在代码注释里写明这是刻意的：

```js
// 'static' installs no observer and no listener on purpose: the row is static
// until the switch is clicked. A panel added, or a <nav> the host unmounted and
// remounted, stays unmarked until then — refresh the page to recover.
```

### 2.7 位置漂移修复（R4）

`sync()` 里当前是"父节点不是 nav 才 appendChild"：

```js
if (nav !== null && button.parentNode !== nav) nav.appendChild(button)
```

改成"不在 nav **或不在行尾**就贴回"：

```js
if (nav !== null && (button.parentNode !== nav || nav.lastElementChild !== button)) {
  nav.appendChild(button)
}
```

已实测：新增行后按钮会落到 `idx 3/5`，重新 `appendChild` 能贴回 `last`。
注意 `nav.lastElementChild` 比较的是元素（宿主 nav 里有文本空白节点，不能用 `lastChild`）。

### 2.8 不要动的地方

`clearAllDragMarks()` / `clearTips()` 的**卸载路径**必须仍然扫全文档（要清掉历史痕迹）；
只有**每帧路径**收窄到 nav。这是阶段 0 已经区分好的，阶段 2 别改回去。

---

## 阶段 3：测试

### 3.1 jsdom 套件（`test/dom.test.mjs`）

现有夹具 `boot()` 已经注入 `MutationObserver`，改成可计数的替身即可。新增用例矩阵：

| 用例 | 断言 |
|---|---|
| `dynamic` 建观察器 | 构造次数 = 2（body + html） |
| `interactive` 不建观察器 | 构造次数 = 0；4 个监听各 1 个 |
| `static` 不建观察器 | 构造次数 = 0；**事件监听数为 0**（对比 interacive） |
| 三档初始结果一致 | 横排、32×32、文字隐藏、开关在位、tooltip 数、可拖标记数、自定义顺序 —— 逐项相等 |
| 三档点开关 | 切原版成功；再点回图标；两次之后所有对齐项都在 |
| `static` 新增行不自愈 | 新行无 `title`/无标记（断言已知行为） |
| `static` nav 重挂不自愈 | 开关不回来（断言），点一次开关后回来 |
| `static` 可恢复 | 刷新语义 = 重新 boot，验证结果正确 |
| `interactive` 交互后自愈 | 派发 `pointerdown` → 下一帧后新行补上标记、开关贴回行尾 |
| `interactive` 流式不自查 | 只改文本节点、不派发任何事件 → sync 次数 = 0 |
| 位置漂移 | 新增行后 `<button>` 不在行尾；一次 `sync()` 后回到行尾 |
| 配置读取 | 缺失 / `null` / `'dynamic'` / `'interactive'` / `'static'` / `'bogus'` / `true` / `false` 八种 |
| 三档卸载 | 无观察器、无监听器、无 `data-iqb-*` 残留、`html` 属性已移除、rAF 句柄已取消 |

### 3.2 像素校验（`test/visual.mjs`）

- 三档截图逐像素一致（同一 DOM 同一 CSS，本就该一样）。
- `static` 档点开关后原版模式几何一致。

### 3.3 性能回归（`.debug/bench.mjs` → 建议提升为 `test/bench.mjs`）

| 断言 | 阈值 |
|---|---|
| `interactive` / `static` 3 秒流式负载 sync 次数 | **= 0** |
| 两者插件 JS 时间 | **= 0 ms** |
| `dynamic` 3000 blocks 相对无插件 | **< 1.5%** 单核（当前 0.6–0.7%） |
| `dynamic` 单次 sync 耗时 | **< 0.5 ms**，且不随文档规模增长 |
| `interactive` 单次自查 | **< 0.5 ms** |

### 3.4 变异测试（沿用项目习惯）

每条新断言都要反向验证会失败：删分支判断、默认值改成 `static`、
去掉 nudge 事件、去掉有界重试、卸载时不断开观察器、位置漂移修复改回原写法。

---

## 阶段 4：文档与说明文字

| 文件 | 改动 |
|---|---|
| `README.md` | 新增「扫描模式」一节：三档对比表（含实测的"会丢什么/不会丢什么"）、默认值、**改配置需刷新页面**、何时选哪档 |
| `CHANGELOG.md` | `[1.4.0]`：新增三档配置 + 阶段 0 的性能修复 |
| `locale/zh.json`、`locale/en.json` | `meta.description` 补一句配置项存在 |
| `docs/req-dynamic-scan.md`、`docs/plan-dynamic-scan.md` | 保留为主要设计依据 |

配置项的 `.description()` 文字要直接点明三档差别：

> 扫描模式（默认 dynamic）：
> **dynamic** —— 持续观察页面变化，侧栏重渲染、换语言、装新插件都即时跟上；会话流式输出期间有持续开销。
> **interactive** —— 不观察页面，只在点击/聚焦/窗口变化/切回标签页时对齐一次；流式期间零开销。
> **static** —— 只在点击模式开关时对齐；面板新增、或侧栏被宿主重挂后，需刷新页面才恢复。
> 修改此项后需刷新页面生效。

---

## 阶段 5：发布

- [ ] 版本 `1.3.0` → `1.4.0`（新增功能，向后兼容）
- [ ] `npm pack --dry-run` 确认含 `config.js`、`docs/`（若纳入 `files`）
- [ ] `git tag v1.4.0`
- [ ] `npm publish`（用户执行，本机需 `npm login`）

---

## 工作量与顺序

| 阶段 | 内容 | 预估 | 依赖 |
|---|---|---|---|
| 0 | 提交已有性能修复 | 0.5h | 无 |
| 1 | 宿主半部 + Config + 依赖 | 1.5h | 无 |
| 2 | 客户端三路分支 + 有界入座 + 漂移修复 | 2.5h | 阶段 1 |
| 3 | 测试（jsdom / 像素 / bench / 变异） | 3.5h | 阶段 2 |
| 4 | 文档 | 1h | 阶段 2 |
| 5 | 发布 | 0.5h | 全绿 |

**风险点**（按概率排序）：

1. **`schemastery` 依赖链**——实测会带进 `@standard-schema`、`cosmokit` 两个包。
   需确认无原生模块、无动态 `require` 破坏浏览器端（这三个只在 Host 侧用，
   客户端 `client.js` 不 import 它，风险较低）。
2. **`webserver/index-inject` 在 Desktop 形态下**——本机 Web profile 已验证；Desktop 未验证。
   若不生效，配置项静默回落 `dynamic`（安全，但不生效）。
3. **`static` 档"开关消失"仍会发生**——只在 nav 被卸载重挂时。这在实测中需要
   `panels.length === 0`（面板全被删光），属罕见路径；文档需说清"刷新即恢复"。
4. **三档的测试矩阵膨胀**——现有 303 项断言若全部 ×3 会到 900+。
   建议只对"档位相关"的用例 ×3，布局类用例保持单份。
