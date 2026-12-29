import { useEffect, useRef } from "react";
import { LoaderCircle } from "lucide-react";
import { MotionConfig } from "motion/react";
import { SESSION_POLL_MS, TOUCH_THROTTLE_MS } from "./lib/constants";
import { useMotionReduced } from "./store/usePrefs";
import { useVault } from "./store/useVault";
import { BrandMark } from "./ui/BrandMark";
import { FirstRunScreen } from "./ui/FirstRunScreen";
import { LockScreen } from "./ui/LockScreen";
import { Toast } from "./ui/Toast";
import { VaultScreen } from "./ui/VaultScreen";
import { VeilBackdrop } from "./ui/VeilBackdrop";

export default function App() {
  const phase = useVault((state) => state.phase);
  const bootstrap = useVault((state) => state.bootstrap);
  const checkSession = useVault((state) => state.checkSession);
  const touch = useVault((state) => state.touch);
  const reducedMotion = useMotionReduced();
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
    <MotionConfig reducedMotion={reducedMotion ? "always" : "never"}>
      <div
        aria-hidden="true"
        className="kv-velvet pointer-events-none fixed inset-0 z-0"
      />
      <VeilBackdrop open={phase === "unlocked"} />
      <div
        aria-hidden="true"
        className="kv-ambient pointer-events-none fixed inset-0 z-0"
      />
      <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col px-4 sm:px-6 lg:px-10">
        {phase === "loading" && (
          <div
            role="status"
            className="m-auto flex flex-col items-center gap-4 py-16"
          >
            <BrandMark className="size-16 drop-shadow-[0_12px_24px_rgba(4,10,8,0.55)]" />
            <p className="flex items-center gap-2 text-sm text-kv-fog">
              <LoaderCircle
                aria-hidden="true"
                className="kv-spin size-4 text-kv-amber"
              />
              Membuka…
            </p>
          </div>
        )}
        {phase === "firstRun" && <FirstRunScreen />}
        {phase === "locked" && <LockScreen />}
        {phase === "unlocked" && <VaultScreen />}
      </main>
      <Toast />
    </MotionConfig>
  );
}
