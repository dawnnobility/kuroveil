import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => {
  type Entry = { id: number; handler: () => void };
  let active: Entry | null = null;
  let nextId = 0;
  let registrations = 0;
  let unregistrations = 0;

  async function onBackButtonPress(handler: () => void) {
    registrations += 1;
    const entry: Entry = { id: (nextId += 1), handler };
    active = entry;
    return {
      unregister: async () => {
        unregistrations += 1;
        if (active?.id === entry.id) {
          active = null;
        }
      },
    };
  }

  return {
    onBackButtonPress,
    reset() {
      active = null;
      nextId = 0;
      registrations = 0;
      unregistrations = 0;
    },
    press() {
      active?.handler();
    },
    hasListener: () => active !== null,
    registrations: () => registrations,
    unregistrations: () => unregistrations,
  };
});

vi.mock("@tauri-apps/api/app", () => ({
  onBackButtonPress: tauri.onBackButtonPress,
}));

import { pushBackHandler, useBackButton } from "./backButton";

const isTauriDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "isTauri",
);

function setIsTauri(value: boolean) {
  Object.defineProperty(globalThis, "isTauri", {
    configurable: true,
    value,
  });
}

beforeEach(() => {
  tauri.reset();
  setIsTauri(true);
});

afterEach(async () => {
  cleanup();
  await waitFor(() => expect(tauri.hasListener()).toBe(false));
  if (isTauriDescriptor) {
    Object.defineProperty(globalThis, "isTauri", isTauriDescriptor);
  } else {
    delete (globalThis as { isTauri?: boolean }).isTauri;
  }
});

describe("backButton", () => {
  it("mendaftarkan listener sekali dan menjalankan handler teratas", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const popFirst = pushBackHandler(first);
    const popSecond = pushBackHandler(second);

    await waitFor(() => expect(tauri.hasListener()).toBe(true));
    expect(tauri.registrations()).toBe(1);

    tauri.press();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();

    popSecond();
    tauri.press();
    expect(first).toHaveBeenCalledTimes(1);

    popFirst();
    await waitFor(() => expect(tauri.hasListener()).toBe(false));
    expect(tauri.unregistrations()).toBe(1);
  });

  it("memakai handler terbaru tanpa mendaftar ulang listener", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ handler }: { handler: () => void }) => useBackButton(handler),
      { initialProps: { handler: first } },
    );

    await waitFor(() => expect(tauri.hasListener()).toBe(true));
    tauri.press();
    expect(first).toHaveBeenCalledTimes(1);

    rerender({ handler: second });
    tauri.press();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(tauri.registrations()).toBe(1);

    unmount();
    await waitFor(() => expect(tauri.hasListener()).toBe(false));
  });

  it("tidak menyentuh API Tauri saat berjalan di luar aplikasi", () => {
    setIsTauri(false);
    const handler = vi.fn();
    const pop = pushBackHandler(handler);

    expect(tauri.registrations()).toBe(0);
    tauri.press();
    expect(handler).not.toHaveBeenCalled();

    pop();
    expect(tauri.unregistrations()).toBe(0);
  });
});
