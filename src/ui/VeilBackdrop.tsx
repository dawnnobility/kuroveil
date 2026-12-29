import { motion, useReducedMotion } from "motion/react";

export function veilPanelMotion(
  open: boolean,
  reduced: boolean,
  index: number,
): {
  animate: Record<string, number | string>;
  transition: { duration: number; ease: number[] | "linear"; delay: number };
} {
  if (reduced) {
    return {
      animate: { opacity: open ? 1 : 0.35 },
      transition: { duration: 0.3, ease: "linear", delay: 0 },
    };
  }
  if (open) {
    return {
      animate: { y: "-104%", scaleY: 0.72 },
      transition: {
        duration: 0.7,
        ease: [0.22, 1, 0.36, 1],
        delay: index * 0.04,
      },
    };
  }
  return {
    animate: { y: "0%", scaleY: 1 },
    transition: {
      duration: 0.45,
      ease: [0.22, 1, 0.36, 1],
      delay: 0,
    },
  };
}

const PANELS = [0, 1, 2, 3, 4, 5] as const;

function panelClass(index: number): string {
  return `min-w-0 flex-1 origin-top`;
}

function panelInnerClass(index: number): string {
  const border = index % 2 === 0 ? "border-kv-steel" : "border-kv-fog/25";
  const skew = index % 2 === 0 ? "skew-x-[0.8deg]" : "skew-x-[-0.8deg]";
  const gradient =
    index % 2 === 0
      ? "bg-gradient-to-b from-kv-graphite via-kv-obsidian to-kv-graphite"
      : "bg-gradient-to-b from-kv-obsidian via-kv-graphite to-kv-obsidian";
  return `kv-veil h-full w-full origin-top border-r ${border} ${skew} ${gradient}`;
}

export function VeilBackdrop({ open }: { open: boolean }) {
  const reducedMotion = useReducedMotion();

  return (
    <div
      data-testid="veil-backdrop"
      data-open={open ? "true" : "false"}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-0 overflow-hidden"
    >
      <div className="absolute inset-0 flex">
        {PANELS.map((index) => {
          const panelMotion = veilPanelMotion(open, reducedMotion ?? false, index);
          return (
            <motion.div
              key={index}
              data-panel={index}
              className={panelClass(index)}
              animate={panelMotion.animate}
              transition={{
                duration: panelMotion.transition.duration,
                delay: panelMotion.transition.delay,
                ease: panelMotion.transition.ease as
                  | [number, number, number, number]
                  | "linear",
              }}
            >
              <div className={panelInnerClass(index)} />
            </motion.div>
          );
        })}
      </div>
      <div
        className={`absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-kv-obsidian/90 to-transparent transition-opacity duration-500 motion-reduce:transition-none ${
          open ? "opacity-0" : "opacity-100"
        }`}
      />
      <div
        className={`absolute inset-x-0 bottom-0 h-60 bg-gradient-to-t from-kv-obsidian via-kv-obsidian/70 to-transparent transition-opacity duration-500 motion-reduce:transition-none ${
          open ? "opacity-0" : "opacity-100"
        }`}
      />
      <div className="absolute inset-y-0 right-0 w-px bg-kv-amber/70" />
    </div>
  );
}
