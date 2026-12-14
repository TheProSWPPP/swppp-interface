import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Files,
  MapPinned,
  Droplets,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { focusOrderSection } from "../orderSectionFocus";

// Decorative contour print. No field data or simulated site measurements.
const contours = Array.from({ length: 37 }, (_, i) => {
  const d = 8 + i * 6.5;
  const points = Array.from({ length: 145 }, (_, j) => {
    const t = (j * Math.PI) / 72;
    const r =
      d *
      (1 +
        0.14 * Math.sin(3 * t + 0.007 * d) +
        0.065 * Math.cos(5 * t - d * 0.009) +
        0.04 * Math.sin(7 * t));
    const x = 415 + 1.48 * r * Math.cos(t) - d * 0.44;
    const y = 55 + 0.67 * r * Math.sin(t) - 0.24 * (x - 415) + 0.1 * d;
    return x.toFixed(1) + "," + y.toFixed(1);
  });
  return "M" + points.join("L") + "Z";
});

export const SurveyPrint = memo(function SurveyPrint() {
  return (
    <svg
      className="survey-print"
      viewBox="0 0 640 215"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <g fill="none" stroke="currentColor">
        {contours.map((d, i) => (
          <path
            key={i}
            d={d}
            strokeWidth={i % 5 === 0 ? 1.35 : 0.8}
            opacity={i % 5 === 0 ? 0.68 : 0.38}
          />
        ))}
      </g>
      <path
        d={contours[20]}
        pathLength={1}
        className="survey-trace"
        fill="none"
        stroke="#90ffed"
        strokeWidth="1.8"
      />
      <path
        d="M170 44h12m-6 -6v12M303 146h12m-6 -6v12M568 85h12m-6 -6v12"
        fill="none"
        stroke="#e2fffd"
        opacity=".8"
      />
    </svg>
  );
});

const links = [
  ["order-project", "Project details", MapPinned, "Site"],
  ["order-documents", "Documents", Files, "Files"],
  ["order-environment", "Environmental review", Droplets, "Checks"],
  ["order-actions", "Actions", SlidersHorizontal, "Actions"],
  ["order-customer", "Customer", UserRound, "Contact"],
] as const;

export function SectionLinks({
  checks,
  children,
}: {
  checks: number;
  children: ReactNode;
}) {
  const [active, setActive] = useState<string>("order-project");
  const reduced = useReducedMotion();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    // Two sections can be side-by-side. Keep the one the employee chose highlighted.
    const handleFocus = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      const id = event.target.closest(".order-sheet")?.id;
      if (links.some((link) => link[0] === id) && id) setActive(id);
    };
    const followScroll = () => {
      const cutoff = (bar.current?.offsetHeight ?? 0) + 56;
      const visible = links
        .map(([id]) => ({
          id,
          rect: document.getElementById(id)?.getBoundingClientRect(),
        }))
        .filter(
          ({ rect }) => rect && rect.top <= cutoff && rect.bottom > cutoff,
        )
        .sort((a, b) => (b.rect?.top ?? 0) - (a.rect?.top ?? 0));
      setActive((previous) => {
        if (window.scrollY < 12) return "order-project";
        if (
          !visible.length ||
          visible.some(
            (item) =>
              item.id === previous && item.rect?.top === visible[0].rect?.top,
          )
        )
          return previous;
        return visible[0].id;
      });
    };
    document.addEventListener("focusin", handleFocus);
    document.addEventListener("scrollend", followScroll);
    return () => {
      document.removeEventListener("focusin", handleFocus);
      document.removeEventListener("scrollend", followScroll);
    };
  }, []);
  useEffect(() => {
    const list = bar.current?.querySelector(".section-track");
    const selected = list?.querySelector<HTMLButtonElement>("[aria-current]");
    if (!list || !selected || list.scrollWidth <= list.clientWidth) return;
    list.scrollTo({
      left: selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2,
      behavior: reduced ? "instant" : "smooth",
    });
  }, [active, reduced]);
  return (
    <nav className="order-jumps" aria-label="Order sections" ref={bar}>
      <div className="section-track">
        {links.map(([id, label, Icon, short]) => (
          <button
            type="button"
            key={id}
            aria-label={
              id === "order-environment" ? label + " (" + checks + ")" : label
            }
            aria-current={active === id ? "location" : undefined}
            aria-controls={id}
            onClick={() => {
              setActive(id);
              focusOrderSection(id);
            }}
          >
            <Icon size={16} aria-hidden="true" />
            <span className="full-label">{label}</span>
            <span className="short-label">{short}</span>
            {id === "order-environment" && (
              <span className="check-count">{checks}</span>
            )}
            {active === id && (
              <motion.span
                aria-hidden="true"
                className="section-indicator"
                layoutId="order-indicator"
                transition={
                  reduced
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 440, damping: 37 }
                }
              />
            )}
          </button>
        ))}
      </div>
      {children}
    </nav>
  );
}
