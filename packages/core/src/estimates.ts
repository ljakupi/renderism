/** Round cost figures shown before money is spent. Kept free of Node imports so the browser can use them. */

/**
 * About what the agent's work on one view costs: the brief, the render and its checks, the image
 * included ($1.20 for two views). The benchmark runner and the app's "Create renders" both state it.
 * An estimate until #21 and #27 have measured it.
 */
export const AGENT_USD_PER_VIEW = 0.6;

/**
 * What one 4K version of a render costs. The only copy: the server charges it (ESTIMATED_PRICE_USD
 * in packages/render), the 4K question of "Download all" totals it, and the page states it.
 */
export const PRICE_4K_USD = 0.11;

/**
 * What one render at working size costs. The only copy: the server charges it (ESTIMATED_PRICE_USD
 * in packages/render) and the page states it before a render is started.
 */
export const PRICE_RENDER_USD = 0.03;
