/**
 * Stand-ins for the paid services, for the browser test of the whole flow (apps/web/e2e):
 * RENDERISM_STUB_IMAGE_MODEL replaces the image model, RENDERISM_STUB_AGENT the agent. And one for the
 * physical renderer, which is free but slow and has to be installed: RENDERISM_PHYSICAL_STUB (packages/physical).
 */
export type StubSwitch = "RENDERISM_STUB_IMAGE_MODEL" | "RENDERISM_STUB_AGENT" | "RENDERISM_PHYSICAL_STUB";

/** The keys of the paid services. An empty value, as in a copied .env.example, is not a key. */
const REAL_KEYS = ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"] as const;

/**
 * Whether a stand-in is switched on. Any value but empty or "0" counts, so a misspelt "true"
 * cannot quietly fall through to the paid service. A stand-in never runs next to a real key:
 * a machine with keys is one where the real thing is meant to run, and a stub left switched on
 * there would hide that nothing was rendered.
 */
export function stubSwitchedOn(name: StubSwitch): boolean {
  const value = process.env[name]?.trim();
  if (!value || value === "0") return false;
  const present = REAL_KEYS.filter((key) => process.env[key]?.trim());
  if (present.length) {
    throw new Error(
      `${name} is set, but so is ${present.join(" and ")}. The stand-ins are for the browser test only and never run while a real key is present: remove ${name} or the key from the environment and restart.`,
    );
  }
  return true;
}
