import { useEffect, useRef } from "react";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";

type BackHandler = () => void;
type BackListener = Awaited<ReturnType<typeof onBackButtonPress>>;

const handlers: BackHandler[] = [];
let listener: BackListener | null = null;
let attaching: Promise<void> | null = null;

function handleBack() {
  handlers[handlers.length - 1]?.();
}

function release(current: BackListener) {
  void Promise.resolve()
    .then(() => current.unregister())
    .catch(() => {});
}

async function attach() {
  if (listener !== null || attaching !== null || !isTauri()) return;

  attaching = (async () => {
    let acquired = false;
    try {
      const current = await onBackButtonPress(handleBack);
      acquired = true;
      if (handlers.length === 0) {
        try {
          await current.unregister();
        } catch {
          // Listener tetap dilepas dari sisi aplikasi.
        }
      } else {
        listener = current;
      }
    } catch {
      // Tanpa dukungan platform, tombol back memakai perilaku bawaan.
    } finally {
      attaching = null;
      if (acquired && handlers.length > 0 && listener === null) {
        void attach();
      }
    }
  })();

  await attaching;
}

function detach() {
  if (handlers.length > 0 || listener === null) return;
  const current = listener;
  listener = null;
  release(current);
}

export function pushBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  void attach();

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const index = handlers.lastIndexOf(handler);
    if (index !== -1) {
      handlers.splice(index, 1);
    }
    detach();
  };
}

export function useBackButton(handler: BackHandler): void {
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => pushBackHandler(() => handlerRef.current()), []);
}
