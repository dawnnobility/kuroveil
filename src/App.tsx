import { useEffect, useRef } from "react";
import { LoaderCircle, Vault } from "lucide-react";
import { SESSION_POLL_MS, TOUCH_THROTTLE_MS } from "./lib/constants";
import { useVault } from "./store/useVault";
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
      <div
        aria-hidden="true"
        className="kv-ambient pointer-events-none fixed inset-0 z-0"
      />
      <div
        aria-hidden="true"
        className="kv-blueprint pointer-events-none fixed inset-0 z-0"
      />
      <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col px-4 sm:px-6 lg:px-10">
        {phase === "loading" && (
          <div
            role="status"
            className="m-auto flex flex-col items-center gap-4 py-16"
          >
            <span
              aria-hidden="true"
              className="relative grid size-14 place-items-center rounded-[6px] border border-kv-edge/70 bg-kv-graphite text-kv-amber shadow-[inset_0_1px_0_rgb(213_219_224/0.08)]"
            >
              <span className="absolute -inset-1.5 -z-10 rounded-[8px] border border-kv-amber/25" />
              <Vault className="size-6" strokeWidth={1.75} />
            </span>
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
    </>
  );
}
