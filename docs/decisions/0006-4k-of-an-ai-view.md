# 0006 · 4K of an AI view: enlarged, then checked against native passes

**Status:** accepted, 2026-12-17

**Context.** Renders are made at working size; 4K is made only on the user's click. A physical render can simply be rendered again at 4K. A photographic view cannot be regenerated at 4K without risking a different image.

**Decision.** For a physical view, 4K is a native Mitsuba render. For a photographic view, the approved image is enlarged and the result is checked against native 4K passes of the same camera; a failed check is reported, never delivered silently.

**Consequences.** The 4K check reuses the structural checks at that size (M16, H9). The price is shown before the click.
