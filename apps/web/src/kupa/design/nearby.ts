/** How far outside its scroller's window an element still counts as near: a few flicks away. */
export const NEAR_PX = 2_000;

export type ObserveNearby = (
  element: Element,
  scroller: Element | null,
  onChange: (near: boolean, height: number) => void,
) => () => void;

/** Tells elements of one scroller when they come near its window and when they leave it. */
export function createNearbyObserver(): ObserveNearby {
  const listeners = new Map<Element, (near: boolean, height: number) => void>();
  let observer: IntersectionObserver | null = null;
  return (element, scroller, onChange) => {
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting, boundingClientRect } of entries) {
          listeners.get(target)?.(isIntersecting, boundingClientRect.height);
        }
      },
      { root: scroller, rootMargin: `${NEAR_PX}px 0px` },
    );
    listeners.set(element, onChange);
    observer.observe(element);
    return () => {
      listeners.delete(element);
      observer?.unobserve(element);
      if (listeners.size > 0) return;
      observer?.disconnect();
      observer = null;
    };
  };
}

/** Whether the user has the keyboard focus or selected text in an element. */
export function isInUse(element: Element): boolean {
  if (element.contains(document.activeElement)) return true;
  const selection = document.getSelection();
  return selection !== null && !selection.isCollapsed && selection.containsNode(element, true);
}
