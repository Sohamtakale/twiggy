"use client";
import { useEffect } from "react";

/**
 * Drives the scroll effects. Elements with `data-scroll` get `--p`, from 0 to 1: "pass" while they cross
 * the screen, "pin" while their sticky child is held. Elements with `data-reveal` get the class `in` once seen.
 */
export function ScrollFx() {
  useEffect(() => {
    const seen = new IntersectionObserver((all) => all.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); } }), { threshold: 0.15 });
    document.querySelectorAll("[data-reveal]").forEach((el) => seen.observe(el));
    const moving = [...document.querySelectorAll<HTMLElement>("[data-scroll]")];
    let frame = 0;
    const update = () => {
      frame = 0;
      for (const el of moving) {
        const { top, height } = el.getBoundingClientRect();
        const p = el.dataset.scroll === "pin" ? -top / Math.max(1, height - innerHeight) : (innerHeight - top) / (innerHeight + height);
        el.style.setProperty("--p", Math.min(1, Math.max(0, p)).toFixed(4));
      }
    };
    const queue = () => { frame ||= requestAnimationFrame(update); };
    update();
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", queue);
    return () => { seen.disconnect(); cancelAnimationFrame(frame); removeEventListener("scroll", queue); removeEventListener("resize", queue); };
  }, []);
  return null;
}
