// Runs React components that draw nothing under plain Node, so a test can see which of them an
// update renders again. React asks the page for very little when there is nothing to draw; that
// little is stood in for here. Not for components that return elements.
import type { ReactNode } from "react";

export async function rootWithoutPage(): Promise<{ render: (node: ReactNode) => void; update: (change: () => void) => void; unmount: () => void }> {
  Object.assign(globalThis, { window: globalThis, HTMLIFrameElement: class {} });
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const ownerDocument = { nodeType: 9, addEventListener() {} };
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", textContent: "", ownerDocument, addEventListener() {} };
  const root = createRoot(container as unknown as Element);
  return {
    render: (node) => flushSync(() => root.render(node)),
    /** Makes the change and returns once everything it renders again has been rendered. */
    update: (change) => flushSync(change),
    unmount: () => flushSync(() => root.unmount()),
  };
}
