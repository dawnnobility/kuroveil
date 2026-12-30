import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import type { EntryMeta } from "../lib/types";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { ConfirmDialog } from "./ConfirmDialog";
import { VaultScreen } from "./VaultScreen";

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

const ENTRI: EntryMeta[] = [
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
];

const isTauriDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "isTauri",
);

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    capabilities: {
      biometric: true,
      autofill: true,
      nativeLanguage: true,
      sync: false,
    },
    biometricUnlock: false,
    error: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

let mocks: ApiMock;

beforeEach(() => {
  tauri.reset();
  Object.defineProperty(globalThis, "isTauri", {
    configurable: true,
    value: true,
  });
  resetStore();
  mocks = installApiMock();
});

afterEach(async () => {
  cleanup();
  await waitFor(() => expect(tauri.hasListener()).toBe(false));
  vi.restoreAllMocks();
  resetStore();
  if (isTauriDescriptor) {
    Object.defineProperty(globalThis, "isTauri", isTauriDescriptor);
  } else {
    delete (globalThis as { isTauri?: boolean }).isTauri;
  }
});

describe("tombol back Android", () => {
  it("menutup detail entri dan mendaftar ulang saat detail dibuka lagi", async () => {
    mocks.listEntries.mockResolvedValue(ENTRI);
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");
    expect(tauri.registrations()).toBe(0);

    const kartu = screen.getAllByTestId("kartu-entri")[0];
    const tombolBuka = within(kartu).getAllByRole("button")[0];
    await user.click(tombolBuka);
    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();
    await waitFor(() => expect(tauri.hasListener()).toBe(true));
    expect(tauri.registrations()).toBe(1);

    act(() => tauri.press());
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
    expect(screen.getByTestId("daftar-entri")).toBeInTheDocument();
    expect(tombolBuka).toHaveFocus();
    await waitFor(() => expect(tauri.hasListener()).toBe(false));
    expect(tauri.unregistrations()).toBe(1);

    await user.click(tombolBuka);
    await waitFor(() => expect(tauri.hasListener()).toBe(true));
    expect(tauri.registrations()).toBe(2);

    act(() => tauri.press());
    expect(screen.queryByTestId("detail-entri")).not.toBeInTheDocument();
    await waitFor(() => expect(tauri.hasListener()).toBe(false));
  });

  it("menutup lembar verifikasi lebih dulu dan menahan back saat verifikasi berjalan", async () => {
    mocks.listEntries.mockResolvedValue(ENTRI);
    mocks.reveal.mockRejectedValue(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    mocks.verifyBiometric.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByText("Bank");

    const kartu = screen.getAllByTestId("kartu-entri")[0];
    await user.click(within(kartu).getAllByRole("button")[0]);
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });
    await user.click(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    await waitFor(() => expect(tauri.hasListener()).toBe(true));

    act(() => tauri.press());
    expect(
      screen.queryByTestId("lembar-verifikasi"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();

    await user.click(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));
    act(() => tauri.press());
    expect(screen.getByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();
  });

  it("menutup panel pengaturan lewat tombol back", async () => {
    mocks.listEntries.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByTestId("daftar-kosong");

    await user.click(screen.getByTestId("tombol-pengaturan"));
    expect(screen.getByTestId("panel-pengaturan")).toBeInTheDocument();
    await waitFor(() => expect(tauri.hasListener()).toBe(true));

    act(() => tauri.press());
    expect(screen.queryByTestId("panel-pengaturan")).not.toBeInTheDocument();
    await waitFor(() => expect(tauri.hasListener()).toBe(false));
  });

  it("menutup formulir entri lewat tombol back", async () => {
    mocks.listEntries.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<VaultScreen />);
    await screen.findByTestId("daftar-kosong");

    await user.click(screen.getByTestId("tombol-tambah"));
    expect(screen.getByTestId("formulir-entri")).toBeInTheDocument();
    await waitFor(() => expect(tauri.hasListener()).toBe(true));

    act(() => tauri.press());
    expect(screen.queryByTestId("formulir-entri")).not.toBeInTheDocument();
    await waitFor(() => expect(tauri.hasListener()).toBe(false));
  });

  it("mengabaikan back saat dialog konfirmasi sibuk", async () => {
    const onCancel = vi.fn();
    const props = {
      title: "Hapus entri?",
      message: "Entri akan dihapus.",
      confirmLabel: "Hapus",
      onConfirm: vi.fn(),
      onCancel,
    };
    const { rerender, unmount } = render(<ConfirmDialog {...props} busy />);
    await waitFor(() => expect(tauri.hasListener()).toBe(true));

    act(() => tauri.press());
    expect(onCancel).not.toHaveBeenCalled();

    rerender(<ConfirmDialog {...props} busy={false} />);
    act(() => tauri.press());
    expect(onCancel).toHaveBeenCalledTimes(1);

    unmount();
    await waitFor(() => expect(tauri.hasListener()).toBe(false));
  });
});
