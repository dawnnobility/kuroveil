import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { ApiError } from "./lib/api";
import { CLIPBOARD_CLEAR_FAILED_EVENT } from "./lib/appClipboard";
import { SESSION_POLL_MS, TOUCH_THROTTLE_MS } from "./lib/constants";
import { getMessages } from "./lib/i18n";
import { TAKEOVER_TIMEOUT_MS } from "./lib/tabLock";
import { defaultPrefs, usePrefs } from "./store/usePrefs";
import { useVault } from "./store/useVault";
import { installApiMock } from "./test/api.mock";
import { SPLASH_FADE_MS, SPLASH_HOLD_MS } from "./ui/LaunchSplash";

const visibilityDescriptor = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState",
);

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

function restoreDocumentVisibility() {
  if (visibilityDescriptor) {
    Object.defineProperty(document, "visibilityState", visibilityDescriptor);
  } else {
    delete (
      document as unknown as { visibilityState?: DocumentVisibilityState }
    ).visibilityState;
  }
}

function resetStore() {
  useVault.setState({
    phase: "loading",
    capabilities: {
      biometric: false,
      autofill: false,
      nativeLanguage: false,
      sync: false,
    },
    biometricUnlock: false,
    error: null,
    entries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

const locksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");

function restoreNavigatorLocks() {
  if (locksDescriptor) {
    Object.defineProperty(navigator, "locks", locksDescriptor);
  } else {
    delete (navigator as unknown as { locks?: LockManager }).locks;
  }
}

type LockRequestCallback = (lock: Lock | null) => unknown;

interface LockRequestOptions {
  mode?: "exclusive" | "shared";
  ifAvailable?: boolean;
}

function installFakeLocks(
  options: { heldByOther?: boolean; autoGrantTakeover?: boolean } = {},
) {
  let held = options.heldByOther === true;
  const pendingGrants: Array<() => void> = [];
  const request = vi.fn(
    (
      name: string,
      optionsOrCallback: LockRequestOptions | LockRequestCallback,
      maybeCallback?: LockRequestCallback,
    ): Promise<unknown> => {
      const lockOptions =
        typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
      const callback = (
        typeof optionsOrCallback === "function"
          ? optionsOrCallback
          : maybeCallback
      ) as LockRequestCallback;
      const lock = { name, mode: "exclusive" } as unknown as Lock;
      if (held) {
        if (lockOptions.ifAvailable) {
          return Promise.resolve(callback(null));
        }
        if (options.autoGrantTakeover !== false) {
          return Promise.resolve(callback(lock));
        }
        return new Promise<unknown>((resolve) => {
          pendingGrants.push(() => resolve(callback(lock)));
        });
      }
      held = true;
      return Promise.resolve(callback(lock));
    },
  );
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request },
  });
  return {
    request,
    grantPending() {
      const grant = pendingGrants.shift();
      grant?.();
    },
  };
}

const WEB_CAPABILITIES = {
  biometric: false,
  autofill: false,
  nativeLanguage: false,
  sync: false,
};

interface FakeChannelHandle {
  closed: boolean;
  dispatch(data: unknown): void;
}

function installFakeBroadcastChannels(): FakeChannelHandle[] {
  const channels: FakeChannelHandle[] = [];
  class FakeChannel {
    closed = false;
    onmessage: ((event: MessageEvent) => void) | null = null;
    private listeners = new Set<(event: MessageEvent) => void>();

    constructor(readonly name: string) {
      channels.push(this);
    }

    postMessage(): void {}

    addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
    ): void {
      if (type !== "message") return;
      if (typeof listener === "function") {
        this.listeners.add(listener as (event: MessageEvent) => void);
      }
    }

    removeEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
    ): void {
      if (type !== "message") return;
      if (typeof listener === "function") {
        this.listeners.delete(listener as (event: MessageEvent) => void);
      }
    }

    close(): void {
      this.closed = true;
    }

    dispatch(data: unknown): void {
      const event = { data } as MessageEvent;
      for (const listener of [...this.listeners]) listener(event);
      this.onmessage?.(event);
    }
  }
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  return channels;
}

function enableWebPlatform() {
  vi.stubGlobal("__KUROVEIL_WEB__", true);
  vi.stubGlobal("BroadcastChannel", undefined);
}

beforeEach(() => {
  usePrefs.setState(defaultPrefs());
  localStorage.clear();
  resetStore();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  restoreDocumentVisibility();
  restoreNavigatorLocks();
  usePrefs.setState(defaultPrefs());
  localStorage.clear();
  resetStore();
});

describe("App", () => {
  it("menampilkan layar buat saat status firstRun", async () => {
    installApiMock({
      status: async () => ({
        hasVault: false,
        unlocked: false,
        biometricUnlock: false,
      }),
    });

    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Buat kata sandi induk",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("layar-buat")).toBeInTheDocument();
  });

  it("menampilkan layar kunci saat status locked", async () => {
    installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
    });

    render(<App />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(screen.getByTestId("tombol-buka-sidik-jari")).toBeInTheDocument();
  });

  it("mengunci brankas saat polling sesi mengembalikan locked", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "Brankas" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
      window.dispatchEvent(new Event("pointerdown"));
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    expect(mocks.touchSession).not.toHaveBeenCalled();
  });

  it.each([
    {
      nama: "layar buat",
      status: { hasVault: false, unlocked: false, biometricUnlock: false },
      layar: "layar-buat",
    },
    {
      nama: "layar kunci",
      status: { hasVault: true, unlocked: false, biometricUnlock: false },
      layar: "layar-kunci",
    },
    {
      nama: "brankas",
      status: { hasVault: true, unlocked: true, biometricUnlock: false },
      layar: "layar-brankas",
    },
  ])(
    "tombol Pengaturan membuka dan menutup panel di $nama",
    async ({ status, layar }) => {
      const user = userEvent.setup();
      installApiMock({
        status: async () => status,
        touchSession: async () => status,
      });

      render(<App />);
      await screen.findByTestId(layar);

      const tombol = screen.getByTestId("tombol-pengaturan");
      expect(tombol).toHaveAttribute("aria-haspopup", "dialog");
      expect(tombol).toHaveAttribute("aria-expanded", "false");

      await user.click(tombol);
      expect(screen.getByTestId("panel-pengaturan")).toBeInTheDocument();
      expect(tombol).toHaveAttribute("aria-expanded", "true");

      await user.click(screen.getByTestId("tombol-selesai-pengaturan"));
      await waitFor(() =>
        expect(
          screen.queryByTestId("panel-pengaturan"),
        ).not.toBeInTheDocument(),
      );
      expect(tombol).toHaveAttribute("aria-expanded", "false");
    },
  );

  it("melepas splash setelah brankas siap", async () => {
    vi.useFakeTimers();
    installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      }),
    });

    render(<App />);
    expect(screen.getByTestId("splash-layar")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(screen.getByTestId("splash-layar")).toHaveAttribute(
      "data-leaving",
      "false",
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SPLASH_HOLD_MS);
    });
    expect(screen.getByTestId("splash-layar")).toHaveAttribute(
      "data-leaving",
      "true",
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SPLASH_FADE_MS);
    });
    expect(screen.queryByTestId("splash-layar")).not.toBeInTheDocument();
  });

  it("menampilkan daftar brankas setelah unlock", async () => {
    installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      listEntries: async () => [
        {
          id: "e1",
          kind: "login",
          title: "Bank",
          username: "budi",
          hasNotes: false,
          url: "",
          favorite: false,
          hasTotp: false,
          tags: [],
          historyCount: 0,
          createdAt: Date.now(),
          updatedAt: null,
        },
      ],
    });

    render(<App />);

    expect(await screen.findByTestId("daftar-entri")).toBeInTheDocument();
    expect(await screen.findByText("Bank")).toBeInTheDocument();
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();
    expect(screen.getByRole("main")).toContainElement(
      screen.getByTestId("layar-brankas"),
    );
  });

  it("kembali ke layar kunci dan menghapus toast saat polling sesi mengembalikan locked", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      useVault.getState().showToast("Nama pengguna disalin");
    });
    expect(screen.getByTestId("toast")).toHaveTextContent(
      "Nama pengguna disalin",
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();
    expect(useVault.getState().toast).toBeNull();
  });

  it("menampilkan toast peringatan saat papan klip gagal dibersihkan dan mengikuti bahasa", async () => {
    installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });

    render(<App />);
    await screen.findByTestId("layar-brankas");

    await act(async () => {
      window.dispatchEvent(new Event(CLIPBOARD_CLEAR_FAILED_EVENT));
    });
    expect(screen.getByTestId("toast")).toHaveTextContent(
      "Papan klip tidak bisa dibersihkan otomatis. Hapus salinan rahasia secara manual.",
    );

    await act(async () => {
      usePrefs.setState({ language: "en" });
    });
    await act(async () => {
      window.dispatchEvent(new Event(CLIPBOARD_CLEAR_FAILED_EVENT));
    });
    expect(screen.getByTestId("toast")).toHaveTextContent(
      "Clipboard couldn't be cleared automatically. Remove the copied secret manually.",
    );
  });

  it("melepas listener papan klip saat unmount", async () => {
    installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });

    const { unmount } = render(<App />);
    await screen.findByTestId("layar-brankas");
    unmount();

    await act(async () => {
      window.dispatchEvent(new Event(CLIPBOARD_CLEAR_FAILED_EVENT));
    });
    expect(useVault.getState().toast).toBeNull();
  });

  it("memeriksa sesi saat dokumen kembali terlihat", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });
    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByRole("heading", { level: 1, name: "Brankas" }),
    ).toBeInTheDocument();

    await act(async () => {
      setDocumentVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.checkSession).not.toHaveBeenCalled();

    await act(async () => {
      setDocumentVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
  });

  it("memperbarui ketersediaan sidik jari saat dokumen kembali terlihat", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
      biometricAvailable: async () => false,
    });
    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      screen.getByRole("heading", { level: 1, name: "Buka brankas" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("tombol-buka-sidik-jari"),
    ).not.toBeInTheDocument();

    mocks.biometricAvailable.mockResolvedValue(true);
    await act(async () => {
      setDocumentVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId("tombol-buka-sidik-jari")).toBeInTheDocument();
  });

  it("menampilkan banner galat sesi lalu menghapusnya setelah poll sukses", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });
    mocks.checkSession
      .mockRejectedValueOnce(
        new ApiError("INTERNAL", "Gagal memeriksa sesi."),
      )
      .mockResolvedValue({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      });
    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    const banner = screen.getByRole("alert");
    expect(banner).toHaveAttribute("data-testid", "galat-sesi");
    expect(banner).toHaveTextContent("Gagal memeriksa sesi.");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("galat-sesi")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("kembali ke layar kunci tanpa banner galat saat poll ditolak LOCKED", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });
    mocks.checkSession.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_POLL_MS);
    });

    expect(mocks.checkSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(screen.queryByTestId("galat-sesi")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("mengirim touch dengan throttle saat ada aktivitas", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      touchSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    expect(mocks.touchSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("keydown"));
    });
    expect(mocks.touchSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOUCH_THROTTLE_MS);
    });
    await act(async () => {
      window.dispatchEvent(new Event("keydown"));
    });
    expect(mocks.touchSession).toHaveBeenCalledTimes(2);
  });

  it("mengirim bahasa native saat mount dan saat bahasa berubah", async () => {
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      }),
    });
    render(<App />);

    expect(await screen.findByTestId("layar-kunci")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.setNativeLanguage).toHaveBeenCalledWith("id"),
    );
    expect(mocks.setNativeLanguage).toHaveBeenCalledTimes(1);

    await act(async () => {
      usePrefs.getState().setLanguage("en");
    });

    await waitFor(() =>
      expect(mocks.setNativeLanguage).toHaveBeenCalledWith("en"),
    );
    expect(mocks.setNativeLanguage).toHaveBeenCalledTimes(2);
    expect(usePrefs.getState().language).toBe("en");
  });

  it("penolakan dan lemparan sinkron setNativeLanguage tidak mengubah layar atau bahasa", async () => {
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      }),
      setNativeLanguage: () => {
        throw new Error("kanal native belum siap");
      },
    });
    mocks.setNativeLanguage.mockRejectedValueOnce(new Error("ditolak"));
    render(<App />);

    expect(await screen.findByTestId("layar-kunci")).toBeInTheDocument();
    await waitFor(() => expect(mocks.setNativeLanguage).toHaveBeenCalledTimes(1));
    expect(usePrefs.getState().language).toBe("id");

    await act(async () => {
      usePrefs.getState().setLanguage("en");
    });

    await waitFor(() => expect(mocks.setNativeLanguage).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(usePrefs.getState().language).toBe("en");
  });

  it("memanggil lifecycle saat tersembunyi dan terkunci kembali saat terlihat", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      checkSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      lifecycle: async (hidden) =>
        hidden
          ? null
          : { hasVault: true, unlocked: false, biometricUnlock: false },
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      setDocumentVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.lifecycle).toHaveBeenCalledWith(true);
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      setDocumentVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.lifecycle).toHaveBeenCalledWith(false);
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
  });

  it("melewati pembaruan biometrik dan bahasa native saat kapabilitas mati", async () => {
    vi.useFakeTimers();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: true,
      }),
      capabilities: async () => ({
        biometric: false,
        autofill: false,
        nativeLanguage: false,
        sync: false,
      }),
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(mocks.setNativeLanguage).not.toHaveBeenCalled();
    expect(mocks.biometricAvailable).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId("tombol-buka-sidik-jari"),
    ).not.toBeInTheDocument();

    await act(async () => {
      usePrefs.getState().setLanguage("en");
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      setDocumentVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mocks.setNativeLanguage).not.toHaveBeenCalled();
    expect(mocks.biometricAvailable).not.toHaveBeenCalled();
    expect(mocks.lifecycle).toHaveBeenCalledWith(false);
  });

  it("web memblokir tab kedua tanpa bootstrap lalu mengambil alih setelah tab lama dilepas", async () => {
    enableWebPlatform();
    const locks = installFakeLocks({ heldByOther: true });
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      }),
      capabilities: async () => WEB_CAPABILITIES,
    });

    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Kuroveil sudah terbuka di tab lain",
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("layar-tab-terblokir")).toBeInTheDocument();
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.capabilities).not.toHaveBeenCalled();
    expect(locks.request).toHaveBeenCalledTimes(1);

    await userEvent
      .setup()
      .click(
        screen.getByRole("button", { name: "Ambil alih di tab ini" }),
      );

    expect(await screen.findByTestId("layar-kunci")).toBeInTheDocument();
    expect(mocks.status).toHaveBeenCalledTimes(1);
    expect(locks.request).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByTestId("layar-tab-terblokir"),
    ).not.toBeInTheDocument();
  });

  it("web menampilkan layar diambil alih saat tab lain meminta takeover", async () => {
    vi.stubGlobal("__KUROVEIL_WEB__", true);
    const channels = installFakeBroadcastChannels();
    installFakeLocks();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      capabilities: async () => WEB_CAPABILITIES,
    });

    render(<App />);
    expect(await screen.findByTestId("layar-brankas")).toBeInTheDocument();
    expect(channels).toHaveLength(1);

    await act(async () => {
      channels[0].dispatch({ type: "takeover-request", from: "tab-lain" });
    });

    expect(mocks.lock).toHaveBeenCalledTimes(1);
    const layar = await screen.findByTestId("layar-tab-terblokir");
    expect(layar).toHaveAttribute("data-state", "superseded");
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Tab ini diambil alih tab lain",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Muat ulang halaman" }),
    ).toHaveAttribute("data-testid", "tombol-muat-ulang");
    expect(screen.queryByTestId("layar-kunci")).not.toBeInTheDocument();
    expect(screen.queryByTestId("layar-brankas")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-buka")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tombol-buka")).not.toBeInTheDocument();
  });

  it("web tanpa Web Locks menampilkan layar tidak didukung tanpa bootstrap", async () => {
    enableWebPlatform();
    restoreNavigatorLocks();
    const messages = getMessages("id");
    const mocks = installApiMock();

    render(<App />);

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: messages.tabBlocked.unsupported,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(messages.tabBlocked.unsupportedBody)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: messages.tabBlocked.takeover }),
    ).not.toBeInTheDocument();
    expect(mocks.status).not.toHaveBeenCalled();
  });

  it("web menampilkan timeout lalu membersihkan galat dan sibuk saat takeover berikutnya berhasil", async () => {
    vi.useFakeTimers();
    enableWebPlatform();
    const locks = installFakeLocks({
      heldByOther: true,
      autoGrantTakeover: false,
    });
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      }),
      capabilities: async () => WEB_CAPABILITIES,
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const button = screen.getByTestId("tombol-ambil-alih");
    expect(button).toBeEnabled();

    await act(async () => {
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(button).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TAKEOVER_TIMEOUT_MS - 1);
    });
    expect(button).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(button).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Tab lain tidak merespons. Tutup tab lain lalu coba lagi.",
    );
    expect(mocks.status).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(button).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      locks.grantPending();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
    expect(mocks.status).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("web memakai lifecycle sebagai satu-satunya RPC status saat terlihat tanpa checkSession", async () => {
    vi.useFakeTimers();
    enableWebPlatform();
    installFakeLocks();
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      capabilities: async () => WEB_CAPABILITIES,
      checkSession: async () => ({
        hasVault: true,
        unlocked: true,
        biometricUnlock: false,
      }),
      lifecycle: async (hidden) =>
        hidden
          ? null
          : { hasVault: true, unlocked: false, biometricUnlock: false },
    });

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("layar-brankas")).toBeInTheDocument();

    await act(async () => {
      setDocumentVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.lifecycle).toHaveBeenCalledWith(true);

    await act(async () => {
      setDocumentVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.lifecycle).toHaveBeenCalledWith(false);
    expect(mocks.lifecycle).toHaveBeenCalledTimes(2);
    expect(mocks.checkSession).not.toHaveBeenCalled();
    expect(screen.getByTestId("layar-kunci")).toBeInTheDocument();
  });

  it("build Tauri tidak menyentuh Web Locks dan langsung menampilkan layar kunci", async () => {
    vi.stubGlobal("__KUROVEIL_WEB__", false);
    const locks = installFakeLocks({ heldByOther: true });
    const mocks = installApiMock({
      status: async () => ({
        hasVault: true,
        unlocked: false,
        biometricUnlock: false,
      }),
    });

    render(<App />);

    expect(await screen.findByTestId("layar-kunci")).toBeInTheDocument();
    expect(locks.request).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId("layar-tab-terblokir"),
    ).not.toBeInTheDocument();
    expect(mocks.status).toHaveBeenCalledTimes(1);
  });
});
