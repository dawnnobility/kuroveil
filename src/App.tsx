import { useEffect, useRef } from "react";
import { SESSION_POLL_MS, TOUCH_THROTTLE_MS } from "./lib/constants";
import { useVault } from "./store/useVault";
import { FirstRunScreen } from "./ui/FirstRunScreen";
import { LockScreen } from "./ui/LockScreen";
import { VeilBackdrop } from "./ui/VeilBackdrop";

export default function App() {
  const phase = useVault((state) => state.phase);
  const bootstrap = useVault((state) => state.bootstrap);
  const checkSession = useVault((state) => state.checkSession);
  const touch = useVault((state) => state.touch);
  const lastTouchRef = useRef<number | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (phase !== "unlocked") return;

    lastTouchRef.current = null;
    const interval = window.setInterval(() => {
      void checkSession();
    }, SESSION_POLL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkSession();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    const handleActivity = () => {
      if (useVault.getState().phase !== "unlocked") return;
      const now = Date.now();
      const last = lastTouchRef.current;
      if (last !== null && now - last < TOUCH_THROTTLE_MS) return;
      lastTouchRef.current = now;
      void touch();
    };
    window.addEventListener("pointerdown", handleActivity);
    window.addEventListener("keydown", handleActivity);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pointerdown", handleActivity);
      window.removeEventListener("keydown", handleActivity);
    };
  }, [phase, checkSession, touch]);

  return (
    <>
      <VeilBackdrop open={phase === "unlocked"} />
      <div className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-5">
        {phase === "loading" && (
          <p role="status" className="m-auto text-sm text-kv-fog">
            Membuka…
          </p>
        )}
        {phase === "firstRun" && <FirstRunScreen />}
        {phase === "locked" && <LockScreen />}
        {phase === "unlocked" && (
          <section data-testid="layar-brankas" className="flex flex-col gap-4 py-10">
            <h1 className="font-display text-3xl leading-tight text-kv-aluminium">
              Brankas
            </h1>
          </section>
        )}
      </div>
    </>
  );
}
