import gsap from "gsap";
import { useCallback, useLayoutEffect, useRef } from "react";

interface MorphSnapshot {
  w: number;
  h: number;
  radius: number;
  headerH: number;
  metaW: number;
  metaOpacity: number;
  bodyH: number;
  bodyOpacity: number;
  bodyY: number;
  chevronRot: number;
}

export function useSidebarMorph(collapsed: boolean) {
  const panelRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLButtonElement | null>(null);
  const metaRef = useRef<HTMLSpanElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const chevronRef = useRef<SVGSVGElement | null>(null);
  const prevRef = useRef<MorphSnapshot | null>(null);
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  const mountedRef = useRef(false);

  const captureSnapshot = useCallback(() => {
    const el = panelRef.current;
    const header = headerRef.current;
    const meta = metaRef.current;
    const body = bodyRef.current;
    const chevron = chevronRef.current;
    if (!el || !header || !meta || !body || !chevron) return;

    const elStyle = getComputedStyle(el);
    const parsedRadius = parseFloat(elStyle.borderTopLeftRadius);
    const chevronRot = Number(gsap.getProperty(chevron, "rotation")) || 0;
    const bodyY = Number(gsap.getProperty(body, "y")) || 0;
    const fallbackRadius = collapsed ? 20 : 24;
    prevRef.current = {
      w: el.offsetWidth,
      h: el.offsetHeight,
      radius: Number.isFinite(parsedRadius) ? parsedRadius : fallbackRadius,
      headerH: header.offsetHeight,
      metaW: meta.offsetWidth,
      metaOpacity: parseFloat(getComputedStyle(meta).opacity) || 0,
      bodyH: body.offsetHeight,
      bodyOpacity: parseFloat(getComputedStyle(body).opacity) || 0,
      bodyY,
      chevronRot,
    };
  }, [collapsed]);

  useLayoutEffect(() => {
    const el = panelRef.current;
    const header = headerRef.current;
    const meta = metaRef.current;
    const body = bodyRef.current;
    const chevron = chevronRef.current;
    if (!el || !header || !meta || !body || !chevron) return;

    if (!mountedRef.current) {
      mountedRef.current = true;
      gsap.set(chevron, { rotation: collapsed ? 0 : 180 });
      return;
    }

    const from = prevRef.current;
    prevRef.current = null;

    tlRef.current?.kill();
    tlRef.current = null;
    gsap.set([el, header, meta, body, chevron], {
      clearProps:
        "width,height,borderRadius,bottom,top,left,position,opacity,visibility,transform",
    });

    if (!from || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.set(chevron, { rotation: collapsed ? 0 : 180 });
      return;
    }

    const targetW = el.offsetWidth;
    const targetH = el.offsetHeight;
    const targetHeaderH = header.offsetHeight;
    const targetMetaW = meta.offsetWidth;
    const targetBodyH = body.offsetHeight;
    const toRadius = collapsed ? 20 : 24;
    const toChevronRot = collapsed ? 0 : 180;

    const tl = gsap.timeline({
      onComplete: () => {
        gsap.set([el, header, meta, body], {
          clearProps:
            "width,height,borderRadius,bottom,top,left,position,opacity,visibility,transform",
        });
        gsap.set(chevron, { rotation: toChevronRot });
        tlRef.current = null;
      },
    });
    tlRef.current = tl;

    tl.fromTo(
      el,
      {
        width: from.w,
        height: from.h,
        borderRadius: from.radius,
        bottom: "auto",
      },
      {
        width: targetW,
        height: targetH,
        borderRadius: toRadius,
        duration: 0.34,
        ease: "power3.out",
      },
      0,
    );

    tl.fromTo(
      header,
      { height: from.headerH },
      { height: targetHeaderH, duration: 0.34, ease: "power3.out" },
      0,
    );

    tl.fromTo(
      chevron,
      { rotation: from.chevronRot },
      { rotation: toChevronRot, duration: 0.34, ease: "power3.out" },
      0,
    );

    if (collapsed) {
      tl.fromTo(
        meta,
        { width: from.metaW, opacity: from.metaOpacity },
        { width: targetMetaW, opacity: 1, duration: 0.22, ease: "power2.out" },
        0.11,
      );

      if (from.bodyH > 0 && from.bodyOpacity > 0.01) {
        tl.fromTo(
          body,
          {
            position: "absolute",
            left: 0,
            top: from.headerH,
            width: from.w,
            height: from.bodyH,
            autoAlpha: from.bodyOpacity,
            y: from.bodyY,
          },
          {
            autoAlpha: 0,
            y: -8,
            duration: 0.14,
            ease: "power2.out",
          },
          0,
        );
      }
    } else {
      if (from.metaW > 0 || from.metaOpacity > 0.01) {
        tl.fromTo(
          meta,
          { width: from.metaW, opacity: from.metaOpacity },
          { width: 0, opacity: 0, duration: 0.12, ease: "power2.out" },
          0,
        );
      }

      tl.fromTo(
        body,
        {
          position: "absolute",
          left: 0,
          top: targetHeaderH,
          width: targetW,
          height: targetBodyH,
          opacity: from.bodyOpacity,
          y: from.bodyOpacity > 0.01 ? from.bodyY : -10,
        },
        {
          opacity: 1,
          y: 0,
          duration: 0.24,
          ease: "power3.out",
        },
        0.07,
      );
    }

    return () => {
      tlRef.current?.kill();
      tlRef.current = null;
    };
  }, [collapsed]);

  return {
    panelRef,
    headerRef,
    metaRef,
    bodyRef,
    chevronRef,
    captureSnapshot,
  };
}
