import { useLayoutEffect, useRef } from "react";

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}

export function useContentEntrance<T extends HTMLElement>(content: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || prefersReducedMotion()) return;
    const style = getComputedStyle(element);
    const entrance = element.animate(
      [{ opacity: .48, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }],
      { duration: parseFloat(style.getPropertyValue("--motion-enter")), easing: style.getPropertyValue("--ease-enter").trim() },
    );
    return () => entrance.cancel();
  }, [content]);
  return ref;
}
