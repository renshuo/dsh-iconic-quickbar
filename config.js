/**
 * Browser-facing configuration for the iconic quick bar.
 *
 * The Client half cannot read a Loader row's config: the boot graph carries
 * only `id`, `inject` and `immediately`, and client entries are created with
 * nothing but a name. So the Host half publishes this value into the page
 * (see `index.js`) and the Client reads it from `globalThis` at activation.
 *
 * `scanMode` picks what wakes the Client's `sync()`:
 *  - `dynamic`     — a MutationObserver on the document, so every host mutation
 *                    re-aligns on the next frame. The pre-1.4.0 behaviour, and
 *                    the default: an upgrade changes nothing for existing users.
 *  - `interactive` — no observer. One deferred re-align per user interaction
 *                    (click, focus, resize, tab switch), so a streaming
 *                    conversation costs the plugin nothing at all.
 *  - `static`      — no observer, no listener, no timer. The row aligns once
 *                    when it is seated and again only when the switch is
 *                    clicked. A panel added later, or a panel list the host
 *                    unmounted and remounted, stays unaligned until then;
 *                    reloading the page recovers.
 *
 * Every field is `.volatile()`: a plain field would restart the whole Host row
 * on edit instead of updating in place.
 */
import z from '@deepseek-ai/schemastery'

/** Page global the Host writes and the Client reads. */
export const CONFIG_GLOBAL = '__DSH_ICONIC_QUICKBAR_CONFIG__'

/** Accepted `scanMode` values, most dynamic first. */
export const SCAN_MODES = ['dynamic', 'interactive', 'static']

/** Validated configuration published to the page. */
export const Config = z.object({
  scanMode: z.union(SCAN_MODES).default('dynamic').volatile().description(
    'Scan mode. dynamic: observe the page and re-align on every host mutation '
    + '(streaming a Session costs some CPU). interactive: no observer, re-align '
    + 'once per click/focus/resize/tab switch, so streaming costs nothing. '
    + 'static: align only when the mode switch is clicked; a panel added later, '
    + 'or a panel list the host remounted, needs a page reload. Takes effect '
    + 'after a page reload.',
  ),
})
