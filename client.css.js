/**
 * The icon row's stylesheet.
 *
 * Kept in its own package-local chunk (`client.css.js`) because these rules are
 * by far the largest single block of the client half, and reading them beside
 * the DOM logic made both harder to follow. The chunk registers under the same
 * package id with a `chunk` field, which is how a bundle splits: the host serves
 * any `client.*.js` sitting next to `client.js`. The main half loads it with
 * `require.async('./client.css.js')`.
 *
 * Nothing here names a panel: every selector is built from the sidebar's own
 * `aria-label`s and from the class names the caller passes in.
 */

/**
 * Build the stylesheet text.
 * @param options - panel-list labels plus the two classes the rules reference
 * @returns the CSS source, injected as one <style> element
 */
window.__ModuleLoader__.load({
  id: '@renshuo/dsh-iconic-quickbar',
  chunk: 'client.css.js',
  factory() {
    function buildCss(options) {
      const { PANEL_NAV_LABELS, DRAGGING_CLASS, DROP_TARGET_CLASS } = options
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

    return { buildCss }
  },
})
