"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

type DiagnosticEvent = { at: string; type: string; route: string; target?: string; metrics?: unknown };
type DiagnosticWindow = Window & { __captureAppLayoutDiagnostics?: () => unknown };

const events: DiagnosticEvent[] = [];
const errors: Array<{ at: string; type: string; message: string }> = [];
function remember<T>(list: T[], item: T, limit = 80) {
  list.push(item);
  if (list.length > limit) list.splice(0, list.length - limit);
}

function describe(element: Element) {
  const html = element as HTMLElement;
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return {
    tag: element.tagName.toLowerCase(), id: html.id || undefined,
    slot: element.getAttribute("data-slot") || undefined,
    role: element.getAttribute("role") || undefined,
    classes: typeof html.className === "string" ? html.className.slice(0, 180) : undefined,
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    client: { width: html.clientWidth, height: html.clientHeight },
    scroll: { width: html.scrollWidth, height: html.scrollHeight, top: html.scrollTop, left: html.scrollLeft },
    style: { display: style.display, position: style.position, height: style.height, minHeight: style.minHeight,
      overflow: style.overflow, overflowX: style.overflowX, overflowY: style.overflowY,
      flex: style.flex, visibility: style.visibility, opacity: style.opacity, transform: style.transform,
      pointerEvents: style.pointerEvents, touchAction: style.touchAction },
    flags: { hidden: html.hidden, inert: html.inert, ariaHidden: element.getAttribute("aria-hidden"), state: element.getAttribute("data-state") },
  };
}

function capture(route: string) {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>("body, body *"))
    .filter((element) => {
      const style = getComputedStyle(element);
      return element.scrollHeight > element.clientHeight + 2 && /auto|scroll|overlay/.test(style.overflowY);
    }).slice(0, 80);
  const activeAncestors: Element[] = [];
  for (let node = document.activeElement; node && activeAncestors.length < 12; node = node.parentElement) activeAncestors.push(node);
  const doc = (element: HTMLElement) => ({ inline: element.getAttribute("style"), overflow: getComputedStyle(element).overflow,
    overflowY: getComputedStyle(element).overflowY, scroll: { top: element.scrollTop, height: element.scrollHeight, clientHeight: element.clientHeight } });
  return {
    capturedAt: new Date().toISOString(), route,
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
      visual: window.visualViewport ? { width: window.visualViewport.width, height: window.visualViewport.height,
        offsetTop: window.visualViewport.offsetTop, scale: window.visualViewport.scale } : null },
    recentEvents: [...events], scrollCandidates: candidates.map(describe), activeAncestors: activeAncestors.map(describe),
    overlays: Array.from(document.querySelectorAll<HTMLElement>("[role='dialog'], [role='alertdialog'], [data-slot='sheet-content']")).map(describe),
    document: { html: doc(document.documentElement), body: doc(document.body),
      locks: Array.from(document.querySelectorAll("[data-scroll-locked], [data-base-ui-inert], [inert]"))
        .slice(0, 40).map((el) => ({ tag: el.tagName.toLowerCase(), slot: el.getAttribute("data-slot"),
          attrs: Array.from(el.attributes).filter((attr) => /scroll|inert/i.test(attr.name)).map((attr) => attr.name) })) },
    errors: [...errors],
  };
}

export function ApplicationLayoutDiagnostics() {
  const pathname = usePathname();
  const routeRef = useRef(pathname);
  useEffect(() => {
    if (process.env.NODE_ENV !== "development" || localStorage.getItem("app-layout-diagnostics") !== "enabled") return;
    const diagnosticWindow = window as DiagnosticWindow;
    const add = (type: string, target?: EventTarget | null) => {
      const element = target instanceof Element ? target : null;
      remember(events, { at: new Date().toISOString(), type, route: routeRef.current,
        target: element ? `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${element.getAttribute("data-slot") ? `[${element.getAttribute("data-slot")}]` : ""}` : undefined,
        metrics: element instanceof HTMLElement ? { top: element.scrollTop, height: element.scrollHeight, clientHeight: element.clientHeight } : undefined });
    };
    const onScroll = (event: Event) => add("scroll", event.target);
    const onResize = () => add("resize");
    const onPopState = () => add("popstate");
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        const snapshot = capture(routeRef.current);
        console.info("Application layout diagnostic snapshot", snapshot);
      }
    };
    const onError = (event: ErrorEvent) => remember(errors, { at: new Date().toISOString(), type: "error", message: event.error instanceof Error ? event.error.name : "Browser runtime error" });
    const onRejection = (event: PromiseRejectionEvent) => remember(errors, { at: new Date().toISOString(), type: "unhandledrejection", message: event.reason instanceof Error ? event.reason.name : "Unhandled promise rejection" });
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "attributes" && record.attributeName && /style|class|inert|data-scroll-locked|data-state|aria-hidden/.test(record.attributeName))) {
        add("layout-or-overlay-attributes");
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "inert", "data-scroll-locked", "data-state", "aria-hidden"], subtree: true });
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("popstate", onPopState);
    window.visualViewport?.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKey);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    const diagnosticWindowCapture = () => capture(routeRef.current);
    diagnosticWindow.__captureAppLayoutDiagnostics = diagnosticWindowCapture;
    add("diagnostics-enabled");
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("popstate", onPopState);
      window.visualViewport?.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      delete diagnosticWindow.__captureAppLayoutDiagnostics;
    };
  }, []);
  useEffect(() => {
    routeRef.current = pathname;
    if (process.env.NODE_ENV === "development" && localStorage.getItem("app-layout-diagnostics") === "enabled") {
      remember(events, { at: new Date().toISOString(), type: "route", route: pathname });
    }
  }, [pathname]);
  return null;
}
