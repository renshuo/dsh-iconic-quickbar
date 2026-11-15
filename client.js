/**
 * Sidebar icon bar for the DSH left sidebar.
 *
 * Restyles the sidebar's own global-panel list (`sidebar.panellist` — a vertical
 * <nav> sitting directly under the New Session button) into one horizontal row
 * of text-less icon buttons, and appends a mode switch at the row's right edge
 * that toggles between this icon row and the untouched original list.
 *
 * The native rows keep their own glyphs, selected-panel highlight, accessible
 * names, and the list's More button rides the same row, so this stays a
 * presentation change: no plugin is disabled and no panel loses its launcher.
 *
 * Icon mode is carried by three scoped rule groups, all gated on
 * `html:not([data-iqb-mode="native"])` so the switch restores the stock sidebar
 * exactly:
 *  - the row layout applies only while rows still render their text label
 *    (i.e. the sidebar is expanded; the collapsed rail keeps its stacked icons,
 *    where a row of them would not fit);
 *  - labels are hidden but aria-label still names each button;
 *  - every registered panel keeps its button — the row wraps, so the set can
 *    grow without any launcher dropping out.
 *
 * Icon mode hides each row's caption, so it also restores the name that caption
 * used to give the icon: a native `title` tooltip is put on every panel button
 * (and More), its text read straight from the hidden caption span. The host's
 * own Tooltip is deliberately `disabled={wide}` — on in the collapsed rail,
 * off in the expanded sidebar — so icon mode is exactly the state where nothing
 * else names the icon-only buttons; the rail keeps its themed tooltip and is
 * left alone (a native title there would show two bubbles).
 *
 * No panel is named anywhere in this file: the row is built from whatever the
 * host registered, so a new or renamed launcher needs no change here.
 *
 * Icon items are also manually reorderable by dragging one onto another. The
 * host renders the rows as keyed React children that it can re-seat at any
 * time, so the custom order is NOT kept by moving DOM nodes: it is persisted to
 * localStorage as an ordered list of row keys and re-applied as a CSS `order`
 * on every sync. The host's `.panelList` is already a flex container, so setting
 * `order` reorders the squares without touching React's children — and because
 * the rules are gated on icon mode / expanded sidebar, the stock list order is
 * restored the moment either gate is off. HTML5 drag events are delegated on
 * `document`, so a host re-render never loses a listener. Only the icon-mode
 * panel rows are draggable: the More menu, the mode switch and the collapsed
 * rail keep their stock behaviour.
 *
 * Host markup this targets, and why each shape is matched: through 0.2.1 the
 * panel list held its `<button>` rows directly; 0.2.2 added a per-row list-item
 * `<div>` wrapper (the row now carries a hover-revealed unpin button beside it)
 * and moved to 32px rows. Every rule therefore covers both the wrapper and the
 * bare button, and the "expanded sidebar" test keys on the caption span rather
 * than on either structure.
 */
window.__ModuleLoader__.load({
  id: '@renshuo/dsh-iconic-quickbar',
  factory(require) {
    /** Locale namespace for the switch's accessible name. */
    const NS = 'sidebar-icon-bar'
    /** Persisted choice; absence of the DOM attribute means icon mode. */
    const STORAGE_KEY = 'dsh-iconic-quickbar:mode'
    const ATTR = 'data-iqb-mode'
    const MODE_ICON = 'icon'
    const MODE_NATIVE = 'native'

    /**
     * Page global the Host writes its configuration into. The Client cannot
     * read its own Loader row's config, so this is the only channel; see
     * `config.js` for the shape and `index.js` for who fills it.
     */
    const CONFIG_GLOBAL = '__DSH_ICONIC_QUICKBAR_CONFIG__'
    /**
     * What wakes `sync()`.
     *  - `dynamic` observes the document (pre-1.4.0 behaviour).
     *  - `interactive` observes nothing; one deferred sync per user interaction.
     *  - `static` observes nothing and listens to nothing: the row is aligned
     *    once when seated, then only when the switch is clicked.
     */
    const SCAN_DYNAMIC = 'dynamic'
    const SCAN_INTERACTIVE = 'interactive'
    const SCAN_STATIC = 'static'
    /**
     * Frames the bounded seat retry may spend waiting for the panel list. The
     * plugin activates before React renders the sidebar, so the switch's host
     * element does not exist yet; without a retry no mode could ever seat it.
     * ~180 frames is three seconds at 60Hz — long enough for a slow first paint,
     * short enough to give up rather than keep a frame callback alive.
     */
    const SEAT_MAX_FRAMES = 180
    /** Interaction events that make `interactive` mode re-align once. */
    const NUDGE_EVENTS = ['pointerdown', 'focusin', 'resize', 'visibilitychange']

    /** Persisted custom order: an array of row keys (the caption text). */
    const ORDER_KEY = 'dsh-iconic-quickbar:order'
    /** Marks the element whose CSS `order` we set, so only ours is removed. */
    const ORDER_ATTR = 'data-iqb-ordered'
    /** Marks a row button we made draggable, so only ours is reset. */
    const DRAG_ATTR = 'data-iqb-draggable'
    /** CSS class on the item being dragged / hovered as the drop target. */
    const DRAGGING_CLASS = 'iqb-dragging'
    const DROP_TARGET_CLASS = 'iqb-drop-target'

    const LOCALES = {
      zh: {
        'action.toNative': '切换到原版模式',
        'action.toIcon': '切换到图标模式',
      },
      en: {
        'action.toNative': 'Switch to the original list',
        'action.toIcon': 'Switch to the icon row',
      },
    }

    /**
     * Visible caption per mode. Icon mode renders no text (it is one more
     * square icon in the row); native mode sits among the stock rows, which
     * all carry a caption, so it needs one to read as a peer of them.
     */
    const CAPTIONS = {
      zh: { toIcon: '图标模式', toNative: '原版模式' },
      en: { toIcon: 'Icon row', toNative: 'Original list' },
    }

    /** aria-labels of the sidebar's panel-list <nav>, across shipped locales. */
    const PANEL_NAV_LABELS = [
      '全局面板', 'Global panels', 'グローバルパネル', 'Paneles globales',
      'Panneaux globaux', 'Globale Bereiche', 'Глобальные панели', 'Painéis globais',
    ]

    const STYLE_ID = 'dsh-iconic-quickbar-style'

    /** Marks a `title` we put on a host button, so only ours is removed. */
    const TIP_ATTR = 'data-iqb-tip'
    /** Holds a host-provided `title` that our tooltip temporarily replaced. */
    const TIP_PREV_ATTR = 'data-iqb-tip-prev'

    /**
     * Row controls, scoped to the nav's own children so the More menu's list
     * (nested one level deeper) is never reached. Mirrors the CSS `rowButton`
     * shapes: 0.2.2's list-item wrapper, the bare row button on <= 0.2.1, and
     * the More trigger inside the Menu component's <span>. The switch is left
     * out — it already carries its own `title` describing the click action.
     */
    const ROW_BUTTON_SELS = [
      ':scope > div > button',
      ':scope > button:not([data-iqb-toggle])',
      ':scope > span > button[aria-haspopup]',
    ]

    /**
     * Put a native tooltip on one icon-only row button, its text taken from the
     * caption that icon mode hides. Native `title` is what the switch already
     * uses, and it needs no React context or host component: the host's own
     * Tooltip is `disabled={wide}` precisely in this (expanded) state.
     * A pre-existing `title` is remembered so removing ours restores it.
     */
    function setTip(button, text) {
      if (!button.hasAttribute(TIP_ATTR)) {
        const prior = button.getAttribute('title')
        if (prior !== null) button.setAttribute(TIP_PREV_ATTR, prior)
        button.setAttribute(TIP_ATTR, '')
      }
      button.setAttribute('title', text)
    }

    /** Undo one of our tooltips, restoring a host `title` if there was one. */
    function dropTip(button) {
      if (!button.hasAttribute(TIP_ATTR)) return
      const prior = button.getAttribute(TIP_PREV_ATTR)
      if (prior !== null) button.setAttribute('title', prior)
      else button.removeAttribute('title')
      button.removeAttribute(TIP_PREV_ATTR)
      button.removeAttribute(TIP_ATTR)
    }

    /**
     * Remove every tooltip we added (mode switch back to text, or unmount).
     * Takes the host's panel list as the search root when it has one: the
     * document-wide scan is a whole-tree query, and this runs on every
     * observer wakeup, so the row's own subtree is the whole answer.
     * @param {Element|null|undefined} root the panel list, or null for the document
     */
    function clearTips(root) {
      if (typeof document === 'undefined') return
      const scope = root === null || root === undefined ? document : root
      for (const button of scope.querySelectorAll(`[${TIP_ATTR}]`)) dropTip(button)
    }

    /**
     * Keep the icon row named. In icon mode each row button gets a `title` from
     * its hidden caption; a button with no caption (the collapsed rail, or the
     * hover-revealed unpin) loses any title we had left on it — the rail keeps
     * the host's themed tooltip, so a native one there would double up. In
     * native mode the captions are visible again, so all our titles come off.
     * @param {Element|null} nav the panel list, or null if the host has none
     * @param {boolean} iconMode whether icon mode is active
     */
    function syncTips(nav, iconMode) {
      if (!iconMode || nav === null) { clearTips(nav); return }
      for (const button of nav.querySelectorAll(ROW_BUTTON_SELS.join(', '))) {
        const caption = button.querySelector(':scope > span + span')
        const text = caption === null ? '' : (caption.textContent ?? '').trim()
        if (text === '') dropTip(button)
        else if (!button.hasAttribute(TIP_ATTR) || button.getAttribute('title') !== text) setTip(button, text)
      }
    }

    /** Build the scoped stylesheet from the label tables above. */
    function buildCss() {
      // Every selector is expanded per locale explicitly: appending a
      // descendant combinator to a comma-joined list would bind it to the last
      // selector only, silently mis-targeting the other locales.
      const join = parts => parts.join(',\n')
      // Icon-mode rules only; dropping the attribute restores the stock list.
      const gate = 'html:not([data-iqb-mode="native"])'
      const navOf = sel => join(PANEL_NAV_LABELS.map(l => `${gate} nav[aria-label="${l}"]${sel}`))
      // Mode-independent nav rules (the rail layout), so the switch also sits
      // correctly while the list is showing its stock rows.
      const navOfAny = sel => join(PANEL_NAV_LABELS.map(l => `nav[aria-label="${l}"]${sel}`))

      // A rendered caption span is what tells the wide sidebar from the 36px
      // collapsed rail, so these rules leave the rail alone. Both row shapes
      // count: the button directly under the nav (<= 0.2.1) or inside its
      // list-item wrapper (>= 0.2.2). The switch's own caption is excluded —
      // otherwise the switch alone would make the rail look expanded and turn
      // its 36px column into a wrapping row of icons.
      const wide = ':has(> button:not([data-iqb-toggle]) > span + span, > div > button > span + span)'
      const narrow = `:not(${wide})`

      // The box squared off per control: 0.2.2's list-item wrapper, the bare
      // row button on earlier builds, or the More trigger inside the Menu's
      // anchor span.
      const rowBox = join([
        navOf(`${wide} > div:has(> button)`),
        navOf(`${wide} > button:not([data-iqb-toggle])`),
        navOf(`${wide} > span > button[aria-haspopup]`),
      ])

      // A row control, plus the More trigger one level deeper inside the
      // Menu's anchor <span>. That span also holds the open menu list, so the
      // descendant part is pinned to the trigger itself —
      // `button[aria-haspopup]` and its own children only, never a bare
      // descendant selector, which would reach the menu rows' captions.
      const rowButton = sel => join([
        navOf(`${wide} > div > button${sel}`),
        navOf(`${wide} > button:not([data-iqb-toggle])${sel}`),
        navOf(`${wide} > span > button[aria-haspopup]${sel}`),
      ])

      return `
/* ---- the mode switch ---- */
/* Stock row geometry: a 3px wrapper inset plus a 3px button inset plus the
   row padding is where the host's captions start, so the switch lines up with
   the rows above it in either mode. */
.iqb-toggle {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--dsh-sidebar-label-gap, 6px);
  width: auto;
  min-height: 32px;
  margin: 0;
  padding: 5px 9px;
  box-sizing: border-box;
  border: none;
  border-inline: var(--dsh-sidebar-paint-inset, 3px) solid transparent;
  border-radius: var(--dsw-radius-md, 8px);
  background: transparent;
  background-clip: padding-box;
  color: var(--dsw-alias-label-primary, currentColor);
  font: inherit;
  line-height: 22px;
  text-align: left;
  cursor: pointer;
}
.iqb-toggle:hover {
  background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 10%, transparent));
}
.iqb-toggle:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, currentColor));
  outline-offset: -2px;
}
.iqb-toggle-glyph {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.iqb-toggle-caption {
  color: var(--dsw-alias-label-secondary, currentColor);
}

/* ---- one horizontal row, directly under the New Session button ---- */
${navOf(wide)} {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
}

/* ---- compact square hit areas, icon only ---- */
${rowBox} {
  flex: none;
  width: 32px;
  height: 32px;
  min-height: 0;
  margin: 0;
  padding: 0;
  box-sizing: border-box;
  border: none;
  border-radius: var(--dsw-radius-md, 8px);
  align-items: center;
  justify-content: center;
  gap: 0;
}

/* The row control fills 0.2.2's wrapper; on earlier builds the rule above
   squares the button itself. */
${navOf(`${wide} > div > button`)} {
  width: 100%;
  height: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  border: none;
  align-items: center;
  justify-content: center;
  gap: 0;
}

/* 0.2.2 keeps a hover-revealed unpin button in that same wrapper. A 32px
   square has no room for it — it would sit over the glyph and turn the
   panel's click into an unpin — so it is hidden here; unpinning stays in the
   stock list, one switch click away. Only the wrapper's *second* button is
   touched, so a panel row is never hit. */
${navOf(`${wide} > div > button:last-of-type:not(:first-of-type)`)} {
  display: none !important;
}

/* The caption is hidden; aria-label still names the button. This covers the
   panel rows in both shapes and the More button inside the Menu's span. */
${rowButton(' > span + span')} {
  display: none;
}

/* Every registered panel keeps its button. The row wraps, so a plugin that
   adds a fifth or sixth launcher simply flows onto a second line; nothing here
   names a panel, so no launcher can go missing when the set changes. */

/* Icon mode: the switch collapses into one more 32px square at the row's end. */
${navOf(`${wide} > button.iqb-toggle`)} {
  width: 32px;
  height: 32px;
  min-height: 0;
  margin: 0 0 0 auto;
  padding: 0;
  border-inline-width: 0;
  justify-content: center;
  gap: 0;
}
${navOf(`${wide} > button.iqb-toggle > .iqb-toggle-caption`)} {
  display: none;
}
${navOf(`${wide} > button.iqb-toggle > .iqb-toggle-glyph`)} {
  color: var(--dsw-alias-label-secondary, currentColor);
}
${navOf(`${wide} > button.iqb-toggle:hover > .iqb-toggle-glyph`)} {
  color: var(--dsw-alias-label-primary, currentColor);
}

/* The 36px rail is glyph-only in either mode: a caption there would overflow
   the column and push the glyph off the rail's centreline. */
${navOfAny(`${narrow} > button.iqb-toggle`)} {
  width: 36px;
  height: 36px;
  min-height: 0;
  margin: 0;
  padding: 0;
  border-inline-width: 0;
  justify-content: center;
  gap: 0;
}
${navOfAny(`${narrow} > button.iqb-toggle > .iqb-toggle-caption`)} {
  display: none;
}

/* ---- manual drag-to-reorder (icon mode only) ---- */
/* Only the icon squares we mark with data-iqb-draggable become draggable; the
   More menu, the mode switch and the collapsed rail keep their stock look.
   Reordering is expressed as a CSS order value on each item (see applyOrder),
   so the host's keyed React children are never moved. These rules are gated on
   icon mode + expanded sidebar, so the stock list order returns the moment
   either gate is off (and syncDrag drops the inline order too). */
${join([
  navOf(`${wide} > div[data-iqb-draggable]`),
  navOf(`${wide} > button[data-iqb-draggable]`),
])} {
  cursor: grab;
}
${join([
  navOf(`${wide} > div[data-iqb-draggable].${DRAGGING_CLASS}`),
  navOf(`${wide} > button[data-iqb-draggable].${DRAGGING_CLASS}`),
])} {
  opacity: 0.4;
  cursor: grabbing;
}
/* An outline is enough feedback on a 32px square, and never shifts layout. */
${join([
  navOf(`${wide} > div[data-iqb-draggable].${DROP_TARGET_CLASS}`),
  navOf(`${wide} > button[data-iqb-draggable].${DROP_TARGET_CLASS}`),
])} {
  outline: 2px solid var(--dsw-alias-state-business-primary, currentColor);
  outline-offset: -2px;
}
`
    }

    /** Inject the stylesheet; the returned disposer removes it. */
    function installStyle() {
      if (typeof document === 'undefined') return () => {}
      const existing = document.getElementById(STYLE_ID)
      if (existing !== null) return () => { existing.remove() }
      const el = document.createElement('style')
      el.id = STYLE_ID
      el.textContent = buildCss()
      document.head.appendChild(el)
      return () => { el.remove() }
    }

    const SVG_NS = 'http://www.w3.org/2000/svg'

    /** Build a stroke icon of the given edge length from [tag, attributes] pairs. */
    function icon(parts, size = 18) {
      const svg = document.createElementNS(SVG_NS, 'svg')
      const base = {
        viewBox: '0 0 24 24', width: String(size), height: String(size),
        fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8',
        'stroke-linecap': 'round', 'aria-hidden': 'true',
      }
      for (const [key, value] of Object.entries(base)) svg.setAttribute(key, value)
      for (const [tag, attrs] of parts) {
        const node = document.createElementNS(SVG_NS, tag)
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
        svg.appendChild(node)
      }
      return svg
    }

    /** Offered while in icon mode: go back to the original list. */
    const LIST_GLYPH = [
      ['line', { x1: 4, y1: 7, x2: 20, y2: 7 }],
      ['line', { x1: 4, y1: 12, x2: 20, y2: 12 }],
      ['line', { x1: 4, y1: 17, x2: 20, y2: 17 }],
    ]

    /** Offered while in original mode: switch to the icon row. */
    const GRID_GLYPH = [
      ['rect', { x: 4, y: 4, width: 6.5, height: 6.5, rx: 1.5 }],
      ['rect', { x: 13.5, y: 4, width: 6.5, height: 6.5, rx: 1.5 }],
      ['rect', { x: 4, y: 13.5, width: 6.5, height: 6.5, rx: 1.5 }],
      ['rect', { x: 13.5, y: 13.5, width: 6.5, height: 6.5, rx: 1.5 }],
    ]

    function readMode() {
      try {
        return localStorage.getItem(STORAGE_KEY) === MODE_NATIVE ? MODE_NATIVE : MODE_ICON
      } catch {
        return MODE_ICON
      }
    }

    function saveMode(mode) {
      try { localStorage.setItem(STORAGE_KEY, mode) } catch { /* private mode */ }
    }

    /** Icon mode is the CSS default, so only native mode needs the attribute. */
    function paintMode(mode) {
      const root = typeof document === 'undefined' ? null : document.documentElement
      if (root === null || root === undefined) return
      if (mode === MODE_NATIVE) root.setAttribute(ATTR, MODE_NATIVE)
      else root.removeAttribute(ATTR)
    }

    /**
     * Resolve the configured scan mode.
     *
     * Anything unexpected — no injected global, a non-object, an unknown value,
     * a throwing getter — falls back to `dynamic`: the worst case has to be
     * "behaves exactly like the previous release", never "the feature is off".
     * The thrown-in-boolean branch keeps an early draft of this option readable
     * (`true`/`false` instead of the three string values).
     * @returns one of {@link SCAN_DYNAMIC}, {@link SCAN_INTERACTIVE}, {@link SCAN_STATIC}
     */
    function readScanMode() {
      try {
        const raw = globalThis[CONFIG_GLOBAL]
        if (raw === null || typeof raw !== 'object') return SCAN_DYNAMIC
        const value = raw.scanMode
        if (value === true) return SCAN_DYNAMIC
        if (value === false) return SCAN_STATIC
        if (value === SCAN_INTERACTIVE) return SCAN_INTERACTIVE
        if (value === SCAN_STATIC) return SCAN_STATIC
        return SCAN_DYNAMIC
      } catch {
        return SCAN_DYNAMIC
      }
    }

    /**
     * Read the gate from the DOM, not from the closure's `mode`. The attribute
     * is what the stylesheet actually reacts to, so tooltip state stays in step
     * with the rendered layout even if the attribute is set from outside the
     * click handler (e.g. a host or a test toggling it directly).
     */
    function isIconMode() {
      if (typeof document === 'undefined') return false
      return document.documentElement.getAttribute(ATTR) !== MODE_NATIVE
    }

    /** Persisted custom order, as an array of row keys (caption text). */
    function readOrder() {
      try {
        const raw = localStorage.getItem(ORDER_KEY)
        if (raw === null) return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed.filter(k => typeof k === 'string' && k !== '')
      } catch {
        return []
      }
    }

    function saveOrder(list) {
      try { localStorage.setItem(ORDER_KEY, JSON.stringify(list)) } catch { /* private mode */ }
    }

    /**
     * Read a row button's visible caption — the same text icon mode hides and
     * the tooltip reuses. It is the only stable, host-provided identifier for a
     * panel row: the host keys its rows by an internal id that never reaches
     * the DOM, while `aria-label` and this caption both carry the label. Using
     * the caption (not a hardcoded panel list) keeps this working when panels
     * are added, removed or renamed. A locale switch changes the caption, so a
     * stored order falls back to the stock order until the old locale returns.
     */
    function captionOf(button) {
      if (button === null || button === undefined) return null
      const span = button.querySelector(':scope > span + span')
      if (span === null) return null
      const text = (span.textContent ?? '').trim()
      return text === '' ? null : text
    }

    /**
     * Collect the reorderable icon-row items, in DOM order. An item is the flex
     * child the squared CSS applies to: 0.2.2's list-item <div>, or the bare
     * row <button> on earlier builds. The More menu's <span>, the mode switch,
     * and any row without a caption (the collapsed rail) are skipped.
     * @returns {{ el: Element, key: string, rowBtn: Element }[]}
     */
    function panelItems(nav) {
      const out = []
      if (nav === null || nav === undefined) return out
      for (const child of nav.children) {
        let el = null
        let rowBtn = null
        if (child.tagName === 'DIV') {
          // Wrapped row: the first direct-child button is the panel row (a
          // hover-revealed unpin button may follow it).
          rowBtn = child.querySelector(':scope > button:not([aria-haspopup])')
          el = child
        } else if (child.tagName === 'BUTTON' && !child.hasAttribute('data-iqb-toggle')) {
          rowBtn = child
          el = child
        } else {
          continue // span.moreAnchor, button.iqb-toggle
        }
        const key = captionOf(rowBtn)
        if (key === null) continue
        out.push({ el, key, rowBtn })
      }
      return out
    }

    /**
     * Expanded-sidebar test, matching the stylesheet's `wide` selector: a
     * direct-child row button renders a caption span, excluding the switch.
     */
    function isWide(nav) {
      if (nav === null || nav === undefined) return false
      return nav.querySelector(
        ':scope > button:not([data-iqb-toggle]) > span + span, :scope > div > button > span + span',
      ) !== null
    }

    /** Nearest drag item for an event target, walking up through SVG glyphs. */
    function dragItem(target) {
      let el = (target !== null && target !== undefined && typeof target.hasAttribute === 'function')
        ? target : null
      while (el !== null) {
        if (el.hasAttribute(DRAG_ATTR)) return el
        el = el.parentElement
      }
      return null
    }

    /**
     * Undo every trace we leave on host nodes: `draggable`, the inline
     * `order`, our markers and the drag/drop classes. Used whenever the gates
     * that make reordering meaningful are off, and on unmount, so the stock list
     * order and markup are fully restored. Only our own attributes are touched,
     * and only the `order` property of an inline style is dropped.
     */
    function clearAllDragMarks(root) {
      if (typeof document === 'undefined') return
      const sel = `[${DRAG_ATTR}], [${ORDER_ATTR}], .${DRAGGING_CLASS}, .${DROP_TARGET_CLASS}`
      const scope = root === null || root === undefined ? document : root
      for (const el of scope.querySelectorAll(sel)) {
        el.removeAttribute(DRAG_ATTR)
        el.removeAttribute('draggable')
        el.removeAttribute(ORDER_ATTR)
        // Only drop the `order` property; the host may keep other inline styles.
        if (el.hasAttribute('style')) el.style.removeProperty('order')
        el.classList.remove(DRAGGING_CLASS, DROP_TARGET_CLASS)
      }
    }

    // ---- what wakes sync() ------------------------------------------------
    // Each installer owns one wake-up source and returns its teardown. They are
    // module-level so a composition can pick one without going through the DOM:
    // `dynamic` watches the page, `interactive` watches the user, `static`
    // watches neither and is driven purely by the switch's click handler.

    /**
     * `dynamic`: observe the document, so every host mutation re-aligns on the
     * next frame. This is the pre-1.4.0 behaviour and the default.
     * @param schedule - coalesced re-align request
     * @returns teardown that disconnects both observers
     */
    function installObservers(schedule) {
      if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return () => {}
      const body = new MutationObserver(schedule)
      // characterData catches a caption's text changing in place (e.g. a locale
      // switch) without replacing its node; childList catches adopted buttons
      // and rows the host re-renders.
      body.observe(document.body, { childList: true, characterData: true, subtree: true })
      // The mode gate lives on <html>, outside body: watch it so a gate change
      // made from outside the click handler still re-syncs.
      const root = new MutationObserver(schedule)
      root.observe(document.documentElement, { attributes: true, attributeFilter: [ATTR] })
      return () => { body.disconnect(); root.disconnect() }
    }

    /**
     * `interactive`: observe nothing, but re-align once per user interaction.
     *
     * A streaming conversation mutates text nodes every frame and never
     * involves the user, so this collects none of the dynamic mode's cost while
     * still catching the changes a user can notice: a panel added by clicking
     * something, a sidebar resize, a tab switch. The listener runs in the
     * capture phase because the host may stop propagation on the way up.
     * @param schedule - coalesced re-align request
     * @returns teardown that removes the listeners
     */
    function installInteractiveNudge(schedule) {
      if (typeof document === 'undefined') return () => {}
      /**
       * Cooldown after a sync. One gesture fires several of the four events
       * (`pointerdown` then `focusin` a frame or two later, sometimes `resize`
       * too), and a single-frame flag is too short to absorb that: measured at
       * ~17ms apart, which cost two alignments per click. A window measured in
       * milliseconds covers the whole gesture, and an interaction already
       * followed by a fresh alignment cannot have anything new to pick up.
       */
      const COOLDOWN_MS = 250
      let last = 0
      let pending = 0
      const once = () => {
        const now = Date.now()
        if (now - last < COOLDOWN_MS) return
        last = now
        // Defer so a burst inside one frame still collapses to one alignment.
        if (pending !== 0) return
        const run = () => {
          pending = 0
          schedule()
        }
        pending = typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(run)
          : setTimeout(run, 16)
      }
      for (const type of NUDGE_EVENTS) document.addEventListener(type, once, true)
      return () => {
        for (const type of NUDGE_EVENTS) document.removeEventListener(type, once, true)
        if (pending !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pending)
      }
    }

    /**
     * Bounded retry that seats the switch once the host has rendered the panel
     * list. Wanted by every scan mode: the plugin activates with
     * `immediately: true`, before React renders the sidebar, so a single
     * synchronous sync() at activation would never find the nav and the switch
     * would never appear.
     *
     * Deliberately not an observer and not a poll: it is one frame callback
     * chain that stops the moment the switch is seated, gives up after
     * {@link SEAT_MAX_FRAMES}, and is cancelled on teardown.
     * @param schedule - coalesced re-align request
     * @returns teardown that cancels the pending frame
     */
    function installBoundedSeat(schedule) {
      if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') {
        return () => {}
      }
      let frames = 0
      let handle = 0
      let stopped = false
      const tick = () => {
        if (stopped) return
        // Seated: the frame chain has done its job and ends here.
        if (document.querySelector('.iqb-toggle') !== null) return
        schedule()
        frames += 1
        if (frames >= SEAT_MAX_FRAMES) return
        handle = requestAnimationFrame(tick)
      }
      handle = requestAnimationFrame(tick)
      return () => {
        stopped = true
        if (handle !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
        handle = 0
      }
    }

    /**
     * Choose and install the wake-up source for one scan mode.
     * @param scanMode - resolved mode (see {@link readScanMode})
     * @param schedule - coalesced re-align request
     * @returns teardown for every source this mode installed
     */
    function installDriver(scanMode, schedule) {
      const teardowns = []
      if (scanMode === SCAN_DYNAMIC) teardowns.push(installObservers(schedule))
      else if (scanMode === SCAN_INTERACTIVE) teardowns.push(installInteractiveNudge(schedule))
      // `static` installs neither on purpose: no observer, no listener, no
      // timer. It is aligned once when seated and again only on a click, so a
      // panel added later or a panel list the host remounted stays unaligned
      // until then — reloading the page recovers.
      teardowns.push(installBoundedSeat(schedule))
      return () => {
        for (const off of teardowns.reverse()) off()
        teardowns.length = 0
      }
    }

    /**
     * Append the mode switch to the panel-list nav and keep it there.
     *
     * The list is host-rendered, so the button is adopted into its DOM rather
     * than registered through a slot (no slot renders inside the panel rows).
     * React may drop adopted children on re-render, so a MutationObserver
     * re-seats the button whenever it detaches.
     * @returns disposer that removes the observer, the button and the mode.
     */
    function mountSwitch(ctx) {
      if (typeof document === 'undefined') return () => {}
      const t = ctx.locale.bind(NS)
      // Read the active language so the caption follows the UI language.
      const pickCaption = key => {
        let lang = 'zh'
        try { lang = ctx.locale.getLocale()?.id ?? 'zh' } catch { /* keep zh */ }
        const table = CAPTIONS[lang] ?? CAPTIONS.zh
        return table[key] ?? CAPTIONS.zh[key]
      }

      let mode = readMode()
      paintMode(mode)

      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'iqb-toggle'
      button.setAttribute('data-iqb-toggle', '')

      const onClick = () => {
        mode = mode === MODE_ICON ? MODE_NATIVE : MODE_ICON
        saveMode(mode)
        paintMode(mode)
        sync()
      }
      button.addEventListener('click', onClick)

      // The nav is looked up on every observer wakeup (several times per sync:
      // the row itself, its items, the order pass). Keep the node once it is
      // resolved and only search again after the host has detached it, so a
      // streaming Session pays one attribute lookup instead of a tree walk per
      // locale. A host re-render replaces the node, which makes the cached one
      // `!isConnected` — that is exactly the invalidation signal.
      let cachedNav = null
      const findNav = () => {
        if (cachedNav !== null && cachedNav.isConnected) return cachedNav
        cachedNav = null
        for (const label of PANEL_NAV_LABELS) {
          const nav = document.querySelector(`nav[aria-label="${label}"]`)
          if (nav !== null) { cachedNav = nav; return nav }
        }
        return null
      }

      // ---- manual drag-to-reorder ---------------------------------------
      // The host owns these rows as keyed React children and can replace them at
      // any time, so the custom order is data, not DOM: `order` is a list of row
      // keys (caption text) kept in localStorage, and syncDrag re-applies it as
      // CSS `order` on every wakeup. Nothing here moves a host node.
      let order = readOrder()
      /** Key of the item currently being dragged (closure fallback for DnD). */
      let draggedKey = null

      /**
       * Effective order for the current DOM: stored keys that still exist, in
       * their stored order, then any new panels in host DOM order. A panel that
       * was removed (or a locale switch that renamed every caption) simply
       * falls back to the stock order until its key comes back.
       */
      const effectiveOrder = items => {
        const keys = items.map(item => item.key)
        const out = order.filter(key => keys.includes(key))
        for (const key of keys) if (!out.includes(key)) out.push(key)
        return out
      }

      /**
       * Paint the effective order as CSS `order`. Reordered items get a
       * NEGATIVE order, so they stay ahead of the untouched More menu and mode
       * switch (flex `order: 0`), which must remain at the row's right edge.
       * When the effective order equals the host's DOM order nothing is written
       * — the stock layout stands and no inline style is left behind. Only our
       * own `order` property is ever set or removed.
       */
      const applyOrder = items => {
        const eff = effectiveOrder(items)
        const custom = eff.some((key, index) => key !== items[index].key)
        for (const item of items) {
          if (!custom) {
            if (item.el.hasAttribute(ORDER_ATTR)) item.el.removeAttribute(ORDER_ATTR)
            if (item.el.style.getPropertyValue('order') !== '') item.el.style.removeProperty('order')
            continue
          }
          if (!item.el.hasAttribute(ORDER_ATTR)) item.el.setAttribute(ORDER_ATTR, '')
          const next = String(eff.indexOf(item.key) - items.length)
          if (item.el.style.getPropertyValue('order') !== next) item.el.style.setProperty('order', next)
        }
      }

      /**
       * Move one item to an index in the effective order. `to` is an index in
       * the array BEFORE removal, so the rule is the familiar list move: pulled
       * forward, the item lands just after the slot it was dropped on; pulled
       * backward, just before it. That makes every position reachable (including
       * both ends) without a separate "insert after" branch.
       */
      const moveTo = (fromKey, to) => {
        const items = panelItems(findNav())
        const eff = effectiveOrder(items)
        const from = eff.indexOf(fromKey)
        if (from < 0 || to < 0 || to >= eff.length || from === to) return
        eff.splice(from, 1)
        eff.splice(to, 0, fromKey)
        order = eff
        saveOrder(order)
        applyOrder(panelItems(findNav()))
      }

      /** Move `fromKey` into `toKey`'s slot. */
      const commitReorder = (fromKey, toKey) => {
        const eff = effectiveOrder(panelItems(findNav()))
        moveTo(fromKey, eff.indexOf(toKey))
      }

      const clearDropTargets = () => {
        for (const el of document.querySelectorAll(`.${DROP_TARGET_CLASS}`)) {
          el.classList.remove(DROP_TARGET_CLASS)
        }
      }

      const endDrag = () => {
        draggedKey = null
        clearDropTargets()
        for (const el of document.querySelectorAll(`.${DRAGGING_CLASS}`)) {
          el.classList.remove(DRAGGING_CLASS)
        }
      }

      // Drag events are delegated on `document`: the host can re-render the rows
      // (or re-seat the whole nav) at any moment, and a per-node listener would
      // be lost with it. Only elements carrying our DRAG_ATTR are acted on.
      const onDragStart = event => {
        const el = dragItem(event.target)
        if (el === null) return
        const key = el.getAttribute(DRAG_ATTR)
        if (key === null || key === '') return
        draggedKey = key
        el.classList.add(DRAGGING_CLASS)
        // Firefox needs dataTransfer populated for a drag to begin at all.
        const dt = event.dataTransfer
        if (dt !== null && dt !== undefined) {
          try {
            dt.effectAllowed = 'move'
            dt.setData('text/plain', key)
          } catch { /* synthetic event without a real data store */ }
        }
      }

      const onDragOver = event => {
        if (draggedKey === null) return
        const el = dragItem(event.target)
        if (el === null) return
        const key = el.getAttribute(DRAG_ATTR)
        if (key === null || key === draggedKey) return
        // Without this the browser will not fire `drop`.
        if (event.cancelable) event.preventDefault()
        clearDropTargets()
        el.classList.add(DROP_TARGET_CLASS)
        const dt = event.dataTransfer
        if (dt !== null && dt !== undefined) {
          try { dt.dropEffect = 'move' } catch { /* synthetic event */ }
        }
      }

      const onDrop = event => {
        const el = dragItem(event.target)
        const to = el === null ? null : el.getAttribute(DRAG_ATTR)
        if (draggedKey !== null && to !== null && to !== draggedKey) {
          commitReorder(draggedKey, to)
        }
        endDrag()
        if (event.cancelable) event.preventDefault()
      }

      const onDragEnd = () => { endDrag() }

      /**
       * Keyboard reordering: a dragged item that is not keyboard reachable can
       * never be moved by these users, so the same move is bound to
       * Alt+ArrowLeft/Right (and Up/Down, since the row wraps onto more lines).
       * Bound on the item itself via delegation on `document` (`keydown`), so a
       * host re-render never loses the handler.
       */
      const onKeyDown = event => {
        if (!event.altKey || event.ctrlKey || event.metaKey) return
        const el = dragItem(event.target)
        if (el === null) return
        const dir = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
          : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
            : 0
        if (dir === 0) return
        const key = el.getAttribute(DRAG_ATTR)
        if (key === null || key === '') return
        const eff = effectiveOrder(panelItems(findNav()))
        const from = eff.indexOf(key)
        const to = from + dir
        if (from < 0 || to < 0 || to >= eff.length) return
        event.preventDefault()
        // One step in the effective list is the same array move a drop onto the
        // neighbour performs, so the two paths cannot drift apart.
        moveTo(key, to)
      }

      /** Align drag affordances + CSS order with the rendered gate, idempotently. */
      const syncDrag = (nav, iconMode) => {
        if (!iconMode || !isWide(nav)) { clearAllDragMarks(nav); return }
        const items = panelItems(nav)
        const live = new Set(items.map(item => item.el))
        // The host replaced some rows: drop our marks from the detached ones.
        // Scoped to the nav: every element we mark is one of its row children,
        // and a detached row is simply gone from the tree (its marks die with
        // it), so a whole-document scan here only ever re-found our own rows.
        for (const el of nav.querySelectorAll(`[${DRAG_ATTR}], [${ORDER_ATTR}]`)) {
          if (live.has(el)) continue
          el.removeAttribute(DRAG_ATTR)
          el.removeAttribute('draggable')
          el.removeAttribute(ORDER_ATTR)
          if (el.hasAttribute('style')) el.style.removeProperty('order')
          el.classList.remove(DRAGGING_CLASS, DROP_TARGET_CLASS)
        }
        // Write only what actually changed: an observer wakeup runs this on
        // every frame while a Session streams, and re-setting an attribute to
        // the value it already holds still invalidates style for the subtree.
        for (const item of items) {
          if (item.el.getAttribute(DRAG_ATTR) !== item.key) item.el.setAttribute(DRAG_ATTR, item.key)
          if (item.el.getAttribute('draggable') !== 'true') item.el.setAttribute('draggable', 'true')
        }
        applyOrder(items)
      }

      // Presentation is rebuilt only when the mode actually changed, so the
      // observer's own wakeups settle instead of looping.
      let painted = null
      const sync = () => {
        if (painted !== mode) {
          const iconMode = mode === MODE_ICON
          // The accessible name says what the click DOES; the caption names the
          // mode the button is offering, matching the adjacent native rows.
          const action = t(iconMode ? 'action.toNative' : 'action.toIcon')
          const captionText = pickCaption(iconMode ? 'toNative' : 'toIcon')
          button.setAttribute('aria-label', action)
          button.setAttribute('title', action)
          // Mirrors the native row shape (glyph span + label span) so the CSS
          // that hides row captions in icon mode covers this button too.
          const glyph = document.createElement('span')
          glyph.className = 'iqb-toggle-glyph'
          glyph.setAttribute('aria-hidden', 'true')
          glyph.appendChild(icon(iconMode ? LIST_GLYPH : GRID_GLYPH, iconMode ? 18 : 16))
          const caption = document.createElement('span')
          caption.className = 'iqb-toggle-caption'
          caption.textContent = captionText
          button.replaceChildren(glyph, caption)
          painted = mode
        }
        const nav = findNav()
        // Re-seat when the switch is detached OR no longer last. React keeps an
        // adopted child alive across its own updates, but a row inserted after
        // us lands *behind* us, leaving the switch mid-row; appending again puts
        // it back at the row's end. `lastElementChild` (not `lastChild`) skips
        // the host's whitespace text nodes.
        if (nav !== null && (button.parentNode !== nav || nav.lastElementChild !== button)) {
          nav.appendChild(button)
        }
        // The icon row hides captions, so name each icon with the caption's own
        // text. Gate on the rendered attribute (what the CSS reacts to), not on
        // the closure's `mode`, so an external gate change stays in sync. Runs
        // on every wakeup (idempotent) so a re-render, a locale switch or a new
        // host-registered panel re-names itself.
        const iconMode = isIconMode()
        syncTips(nav, iconMode)
        // Same gate, same idempotent re-application: makes the icon squares
        // draggable, restores the persisted order as CSS `order`, and drops every
        // trace of both when the gate is off (native mode / collapsed rail).
        syncDrag(nav, iconMode)
      }

      let queued = false
      const schedule = () => {
        if (queued) return
        queued = true
        const run = () => { queued = false; sync() }
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
        else setTimeout(run, 16)
      }

      // What wakes sync() is the configured scan mode, not this file's opinion:
      // `dynamic` observes the page, `interactive` observes the user, `static`
      // observes nothing. All three also get the bounded seat retry, because the
      // panel list does not exist yet at activation time.
      const scanMode = readScanMode()
      const stopDriving = installDriver(scanMode, schedule)

      // Delegated drag + keyboard listeners live on `document` and are added
      // once: the host may replace every row (or the nav) on re-render, and a
      // per-node listener would be dropped with it. `dragend` also arrives on
      // `document` when the drag is cancelled (Esc / drop outside the row).
      document.addEventListener('dragstart', onDragStart)
      document.addEventListener('dragover', onDragOver)
      document.addEventListener('drop', onDrop)
      document.addEventListener('dragend', onDragEnd)
      document.addEventListener('keydown', onKeyDown)
      sync()

      return () => {
        stopDriving()
        document.removeEventListener('dragstart', onDragStart)
        document.removeEventListener('dragover', onDragOver)
        document.removeEventListener('drop', onDrop)
        document.removeEventListener('dragend', onDragEnd)
        document.removeEventListener('keydown', onKeyDown)
        button.removeEventListener('click', onClick)
        button.remove()
        clearTips()
        clearAllDragMarks()
        document.documentElement.removeAttribute(ATTR)
      }
    }

    // ---- Plugins-page configuration ----------------------------------------
    // `plugins.row.config` is a keyed slot the Plugins page dispatches on
    // `<package name>#<row id>`; nothing renders for a bundle that declares a
    // Config schema without registering here. That is a separate step from
    // `export const Config` in config.js (which only lets the Host validate and
    // mirror the value), so both are required.
    const SETTINGS_KEY = '@renshuo/dsh-iconic-quickbar#dsh-iconic-quickbar'
    const SETTINGS_COPY = {
      zh: {
        label: '扫描模式',
        hint: '决定插件多久重新对齐一次侧栏图标行。修改后需刷新页面生效。',
        save: '保存',
        saving: '保存中…',
        saveFailed: '保存失败，请重试',
        readOnly: '当前部署不接受配置修改',
        unavailable: '配置暂不可用',
        overridden: '已自定义',
        reset: '恢复默认',
        dynamic: '动态跟随（默认）：页面一变就对齐',
        interactive: '交互时对齐：不观察页面，只在点击 / 聚焦 / 改窗口 / 切标签页时对齐',
        static: '纯静态：只在点击模式开关时对齐',
        dynamicNote: '会话流式输出期间每帧都会对齐一次（实测约 4.3 ms/s）。',
        interactiveNote: '流式输出期间零开销；新增面板行会在下次交互时补上。',
        staticNote: '流式输出期间零开销；新增面板行、或侧栏被宿主重挂后，需点开关或刷新页面恢复。',
      },
      en: {
        label: 'Scan mode',
        hint: 'How often the plugin re-aligns the sidebar icon row. Takes effect after a page reload.',
        save: 'Save',
        saving: 'Saving…',
        saveFailed: 'Save failed, please retry',
        readOnly: 'This deployment does not accept configuration edits',
        unavailable: 'Configuration is unavailable',
        overridden: 'Customized',
        reset: 'Reset to default',
        dynamic: 'Follow the page (default): re-align on every change',
        interactive: 'On interaction: no observer, re-align on click / focus / resize / tab switch',
        static: 'Fully static: re-align only when the mode switch is clicked',
        dynamicNote: 'Re-aligns once per frame while a Session streams (measured ~4.3 ms/s).',
        interactiveNote: 'No cost while streaming; a row added later is picked up on the next interaction.',
        staticNote: 'No cost while streaming; a row added later, or a panel list the host remounted, needs a switch click or a page reload.',
      },
    }
    /** Selectable modes, in form order, each naming its explanatory line. */
    const SETTINGS_MODES = [
      ['dynamic', 'dynamicNote'],
      ['interactive', 'interactiveNote'],
      ['static', 'staticNote'],
    ]
    /** Schema default for the field, mirroring `config.js`. */
    const SETTINGS_DEFAULT = SCAN_DYNAMIC

    /**
     * Read the accepted `scanMode` from a form snapshot.
     * @param state - snapshot the Plugins page passed in
     * @returns the configured mode, or the schema default
     */
    function settingsModeOf(state) {
      const value = state === null || state === undefined ? null : state.value
      if (value === null || typeof value !== 'object') return SETTINGS_DEFAULT
      const mode = value.scanMode
      return SETTINGS_MODES.some(([id]) => id === mode) ? mode : SETTINGS_DEFAULT
    }

    /**
     * Whether the profile carries an explicit value. The user layer's PRESENCE
     * marks an override — a value equal to the default is still an override, so
     * this must not compare values.
     * @param state - form snapshot
     * @returns true when the profile sets the field
     */
    function settingsOverridden(state) {
      const user = state === null || state === undefined ? null : state.user
      return user !== null && typeof user === 'object'
        && Object.prototype.hasOwnProperty.call(user, 'scanMode')
    }

    /**
     * Register this bundle's configuration page on the Plugins page.
     *
     * React and the shared form chrome come from the page's module table; a
     * missing ui-primitives (an older host) degrades to a plain controls block
     * rather than taking the whole plugin down.
     * @param ctx - plugin context carrying `slots`
     * @returns disposer removing the registration
     */
    function mountSettingsPage(ctx) {
      if (ctx === null || ctx === undefined || ctx.slots === undefined) return () => {}
      let React = null
      let SettingsForm = null
      try {
        React = require('react')
      } catch { /* no React on this page: nothing to render with */ }
      if (React === null) return () => {}
      try {
        SettingsForm = require('@deepseek-ai/dsh-client-ui-primitives').SettingsForm
      } catch { /* older host: render bare controls */ }

      const h = React.createElement

      /**
       * The scan-mode form. Staged locally, written on Save, matching every
       * other Plugins-page form so a half-edited field never reaches the Host.
       * @param props - slot props: `view` ('summary' | 'page') and, on the page
       *   view, the owner's `form` (accepted values + revision-fenced mutate)
       */
      function ScanModeSettings(props) {
        const t = (() => {
          try {
            const lang = document.documentElement.getAttribute('lang') ?? 'zh'
            return lang.toLowerCase().startsWith('en') ? SETTINGS_COPY.en : SETTINGS_COPY.zh
          } catch {
            return SETTINGS_COPY.zh
          }
        })()
        const form = props === null || props === undefined ? undefined : props.form
        const state = form === null || form === undefined ? undefined : form.state
        const accepted = settingsModeOf(state)
        const [draft, setDraft] = React.useState(accepted)
        const [saving, setSaving] = React.useState(false)
        const [failed, setFailed] = React.useState(false)
        const revision = state === null || state === undefined ? undefined : state.revision

        // A Host reload or another page's write replaces the accepted value;
        // the draft follows unless the user has unsaved edits.
        const seen = React.useRef(revision)
        if (seen.current !== revision) {
          seen.current = revision
          if (draft !== accepted) setDraft(accepted)
        }

        if (props !== null && props !== undefined && props.view === 'summary') {
          return h('span', null, t[SETTINGS_MODES.find(([id]) => id === accepted)?.[0] ?? 'dynamic'])
        }

        const writable = state === undefined || state.writable !== false
        const available = state === undefined || state.status !== 'unavailable'
        if (!available) return h('p', { role: 'status' }, t.unavailable)
        const dirty = draft !== accepted
        const disabled = !writable || saving

        const write = async ops => {
          if (form === undefined || saving) return
          setSaving(true)
          setFailed(false)
          try {
            const ok = await form.mutate(ops, revision)
            if (!ok) setFailed(true)
          } catch {
            setFailed(true)
          } finally {
            setSaving(false)
          }
        }

        const id = 'iqb-scan-mode'
        const controls = h('div', { key: 'field' },
          h('label', { htmlFor: id, style: { display: 'block', fontWeight: 600, marginBottom: 4 } }, t.label),
          h('p', { style: { margin: '0 0 8px', opacity: 0.75, fontSize: 12 } }, t.hint),
          h('select', {
            id,
            value: draft,
            disabled,
            onChange: event => { setDraft(event.target.value); setFailed(false) },
          }, SETTINGS_MODES.map(([value]) => h('option', { key: value, value }, t[value]))),
          h('p', { style: { margin: '6px 0 0', opacity: 0.75, fontSize: 12 } },
            t[SETTINGS_MODES.find(([value]) => value === draft)?.[1] ?? 'dynamicNote']),
          settingsOverridden(state) && h('div', {
            key: 'override', style: { marginTop: 8, display: 'flex', gap: 8, alignItems: 'center' },
          },
          h('span', { style: { fontSize: 12, opacity: 0.7 } }, t.overridden),
          h('button', {
            type: 'button',
            disabled,
            onClick: () => { void write([{ op: 'unset', path: ['scanMode'] }]) },
          }, t.reset)),
        )

        if (SettingsForm === null) return h('div', null, controls)
        const shell = { available, writable, dirty, invalid: false, saving, failed }
        const labels = {
          save: t.save,
          saving: t.saving,
          saveFailed: t.saveFailed,
          readOnly: t.readOnly,
          unavailable: t.unavailable,
        }
        return h(SettingsForm, {
          labels,
          state: shell,
          onSave: () => { void write([{ op: 'set', path: ['scanMode'], value: draft }]) },
          onDiscard: () => { setDraft(accepted); setFailed(false) },
        }, controls)
      }

      return ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config',
        key: SETTINGS_KEY,
        locale: NS,
      }, ScanModeSettings))
    }

    return {
      inject: ['locale', 'slots'],
      apply(ctx) {
        // ctx.effect owns each resource's lifetime: the fiber calls the returned
        // disposer when this plugin is stopped, reloaded or removed.
        ctx.effect(() => ctx.locale.register(NS, { zh: LOCALES.zh, en: LOCALES.en }))
        ctx.effect(() => installStyle())
        ctx.effect(() => mountSwitch(ctx))
        ctx.effect(() => mountSettingsPage(ctx))
      },
    }
  },
})
