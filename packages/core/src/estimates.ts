/** Round cost figures shown before money is spent. Kept free of Node imports so the browser can use them. */

/**
 * About what the agent's work on one view costs: the brief, the render and its checks, the image
 * included ($1.20 for two views). The benchmark runner and the app's "Create renders" both state it.
 * An estimate until #21 and #27 have measured it.
 */
export const AGENT_USD_PER_VIEW = 0.6;
