/**
 * Host half of the iconic quick bar bundle.
 *
 * The Client half does all the rendering and DOM work. This half exists for one
 * reason: a Client plugin cannot read its own Loader row's config (the boot
 * graph carries only `id`/`inject`/`immediately`), so the value has to reach
 * the page as a served global instead. `webserver/index-inject` is the Host's
 * supported channel for that — it fires on every index render and every worker
 * boot payload, and each listener pushes its current rows.
 *
 * Nothing here reads `scanMode` or makes a decision: the Client owns the
 * behaviour. The Host only transports the snapshot, which is also why an edit
 * needs a page reload — this table is only collected while a page is being
 * served.
 */
import { CONFIG_GLOBAL } from './config.js'

export { Config, CONFIG_GLOBAL, SCAN_MODES } from './config.js'

/**
 * Publish the browser-facing configuration into every served page.
 * @param ctx - Host plugin context carrying the page bootstrap collector.
 * @param config - validated configuration from the Loader row.
 */
export function apply(ctx, config) {
  ctx.on('webserver/index-inject', (table) => {
    // `.volatile()` fields arrive as live boxes; the page wants plain values so
    // the Client reads a snapshot rather than a serialized wrapper.
    const scanMode = typeof config?.scanMode?.get === 'function'
      ? config.scanMode.get()
      : config?.scanMode
    table.push({ kind: 'global', name: CONFIG_GLOBAL, value: { scanMode } })
  })
}
