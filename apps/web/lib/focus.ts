// Keeping the keyboard focus in place when what had it leaves the page.

/**
 * Where the focus goes once a tile (a list item) is removed: to what takes its place, the next tile
 * or the last item of its list (the drop tile, "Add a photo"); or, when the list itself is gone (the
 * canvas then shows how to start), to the canvas's first control.
 * Taken before the removal, since the page may drop the tile before the removal answers.
 */
export function placeOf(item: HTMLLIElement | null): () => void {
  const list = item?.parentElement;
  const canvas = item?.closest("main");
  if (!item || !list || !canvas) return () => {};
  const index = [...list.children].indexOf(item);
  return () =>
    requestAnimationFrame(() => {
      const next = list.isConnected ? (list.children[index] ?? list.lastElementChild) : canvas;
      next?.querySelector<HTMLElement>("button")?.focus();
    });
}
