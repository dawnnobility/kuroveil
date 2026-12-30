import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { REVEAL_VISIBLE_MS } from "../lib/constants";
import type { EntryMeta } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { EntryDetail } from "./EntryDetail";

const MASK = "•".repeat(12);
const ENTRY: EntryMeta = {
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
};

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
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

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

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
  mocks = installApiMock();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
  restoreDocumentVisibility();
});

async function clickAndFlush(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function dispatchVisibility(state: DocumentVisibilityState) {
  setDocumentVisibility(state);
  fireEvent(document, new Event("visibilitychange"));
  await act(async () => {});
}

describe("EntryDetail", () => {
  it("menampilkan label detail dalam bahasa Inggris", () => {
    usePrefs.setState({ language: "en" });
    render(
      <EntryDetail
        entry={ENTRY}
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Password" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("tombol-salin-password")).toHaveTextContent(
      "Copy",
    );
    expect(screen.getByTestId("tombol-ubah")).toHaveTextContent("Edit");
    expect(screen.getByTestId("tombol-hapus")).toHaveTextContent("Delete");
  });

  it("menampilkan judul, nama pengguna mono, kata sandi tersamar, dan tanpa nilai rahasia di DOM", () => {
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Bank" }),
    ).toBeInTheDocument();
    expect(screen.getByText("budi")).toHaveClass("font-mono");

    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });
    expect(within(passwordRegion).getByText(MASK)).toBeInTheDocument();
    expect(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    ).toBeInTheDocument();
    expect(
      within(passwordRegion).getByRole("button", { name: "Salin kata sandi" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Catatan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("output")).not.toBeInTheDocument();
  });

  it("merender tombol Ubah dan Hapus hanya bila prop tersedia", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const { rerender } = render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Ubah" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hapus" })).not.toBeInTheDocument();

    rerender(
      <EntryDetail
        entry={ENTRY}
        onClose={vi.fn()}
        onEdit={onEdit}
        onDelete={onDelete}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Ubah" }));
    expect(onEdit).toHaveBeenCalledWith(ENTRY);
    await user.click(screen.getByRole("button", { name: "Hapus" }));
    expect(onDelete).toHaveBeenCalledWith(ENTRY);
  });

  it("memfokuskan tombol Kembali saat mount, memanggil onClose, dan mengembalikan fokus saat unmount", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const trigger = document.createElement("button");
    trigger.textContent = "Kartu";
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(<EntryDetail entry={ENTRY} onClose={onClose} />);
    const back = screen.getByRole("button", { name: "Kembali" });
    expect(back).toHaveFocus();

    await user.click(back);
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("menampilkan kata sandi lewat api.reveal lalu menyamarkannya lagi setelah 30 detik", async () => {
    vi.useFakeTimers();
    mocks.reveal.mockResolvedValue("rahasia123");
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });

    await clickAndFlush(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );

    expect(mocks.reveal).toHaveBeenCalledWith("e1", "password");
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
    const output = screen.getByTestId("nilai-password");
    expect(output).toHaveTextContent("rahasia123");
    expect(output).toHaveClass("font-mono");
    expect(within(passwordRegion).queryByText(MASK)).not.toBeInTheDocument();
    expect(
      within(passwordRegion).getByRole("button", { name: "Sembunyikan" }),
    ).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVEAL_VISIBLE_MS - 1);
    });
    expect(screen.getByTestId("nilai-password")).toHaveTextContent("rahasia123");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(within(passwordRegion).getByText(MASK)).toBeInTheDocument();
    expect(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    ).toBeInTheDocument();
  });

  it("menyembunyikan kata sandi langsung lewat Sembunyikan dan membersihkan timer lama", async () => {
    vi.useFakeTimers();
    mocks.reveal
      .mockResolvedValueOnce("rahasia123")
      .mockResolvedValueOnce("rahasia456");
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });

    await clickAndFlush(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await clickAndFlush(
      within(passwordRegion).getByRole("button", { name: "Sembunyikan" }),
    );
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();

    await clickAndFlush(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    expect(screen.getByTestId("nilai-password")).toHaveTextContent("rahasia456");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(screen.getByTestId("nilai-password")).toHaveTextContent("rahasia456");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
  });

  it("memasang timer reveal terpisah untuk kata sandi dan catatan", async () => {
    vi.useFakeTimers();
    mocks.reveal.mockImplementation(async (_entryId, field) =>
      field === "password" ? "pw" : "notes",
    );
    render(
      <EntryDetail entry={{ ...ENTRY, hasNotes: true }} onClose={vi.fn()} />,
    );
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });
    const notesRegion = screen.getByRole("region", { name: "Catatan" });

    await clickAndFlush(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    expect(screen.getByTestId("nilai-password")).toHaveTextContent("pw");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await clickAndFlush(
      within(notesRegion).getByRole("button", { name: "Tampilkan" }),
    );
    expect(mocks.reveal).toHaveBeenLastCalledWith("e1", "notes");
    expect(screen.getByTestId("nilai-catatan")).toHaveTextContent("notes");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REVEAL_VISIBLE_MS - 10_000);
    });
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.getByTestId("nilai-catatan")).toHaveTextContent("notes");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.queryByTestId("nilai-catatan")).not.toBeInTheDocument();
  });

  it("menampilkan bagian Catatan hanya bila hasNotes dan reveal catatan memakai pola yang sama", async () => {
    mocks.reveal.mockResolvedValue("catatan rahasia");
    const entry: EntryMeta = { ...ENTRY, hasNotes: true };
    const user = userEvent.setup();
    render(<EntryDetail entry={entry} onClose={vi.fn()} />);

    const notesRegion = screen.getByRole("region", { name: "Catatan" });
    expect(within(notesRegion).getByText(MASK)).toBeInTheDocument();
    expect(
      within(notesRegion).getByRole("button", { name: "Salin Catatan" }),
    ).toBeInTheDocument();

    await user.click(
      within(notesRegion).getByRole("button", { name: "Tampilkan" }),
    );

    const output = await screen.findByTestId("nilai-catatan");
    expect(mocks.reveal).toHaveBeenCalledWith("e1", "notes");
    expect(output).toHaveTextContent("catatan rahasia");
    expect(output).toHaveClass("font-mono");

    await user.click(
      within(notesRegion).getByRole("button", { name: "Sembunyikan" }),
    );
    expect(screen.queryByTestId("nilai-catatan")).not.toBeInTheDocument();
    expect(within(notesRegion).getByText(MASK)).toBeInTheDocument();
  });

  it("membuka lembar verifikasi saat reveal butuh izin lalu mengulang aksi setelah sidik jari", async () => {
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi sidik jari diperlukan."),
      )
      .mockResolvedValueOnce("rahasia123");
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });

    await user.click(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.reveal).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("nilai-password")).toHaveTextContent(
        "rahasia123",
      ),
    );
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(mocks.reveal).toHaveBeenCalledTimes(2);
    expect(mocks.reveal).toHaveBeenLastCalledWith("e1", "password");
  });

  it("reveal catatan setelah verifikasi pertama tidak membuka lembar verifikasi lagi", async () => {
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi sidik jari diperlukan."),
      )
      .mockResolvedValueOnce("rahasia123")
      .mockResolvedValueOnce("catatan rahasia");
    const entry: EntryMeta = { ...ENTRY, hasNotes: true };
    const user = userEvent.setup();
    render(<EntryDetail entry={entry} onClose={vi.fn()} />);
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });
    const notesRegion = screen.getByRole("region", { name: "Catatan" });

    await user.click(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    await screen.findByTestId("lembar-verifikasi");
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));
    await waitFor(() =>
      expect(screen.getByTestId("nilai-password")).toHaveTextContent(
        "rahasia123",
      ),
    );
    expect(mocks.verifyBiometric).toHaveBeenCalledTimes(1);

    await user.click(
      within(notesRegion).getByRole("button", { name: "Tampilkan" }),
    );

    await waitFor(() =>
      expect(screen.getByTestId("nilai-catatan")).toHaveTextContent(
        "catatan rahasia",
      ),
    );
    expect(mocks.reveal).toHaveBeenLastCalledWith("e1", "notes");
    expect(mocks.verifyBiometric).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("menyalin kata sandi lewat api.copySecret tanpa reveal dan menampilkan toast", async () => {
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));

    await waitFor(() =>
      expect(mocks.copySecret).toHaveBeenCalledWith("e1", "password"),
    );
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Kata sandi disalin. Papan klip dikosongkan dalam 20 detik.",
      ),
    );
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);
    expect(mocks.reveal).not.toHaveBeenCalled();
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("meminta verifikasi saat copySecret butuh izin lalu mengulang dan menampilkan toast", async () => {
    mocks.copySecret.mockImplementationOnce(async () => {
      throw new ApiError(
        "VERIFICATION_REQUIRED",
        "Verifikasi sidik jari diperlukan.",
      );
    });
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);
    expect(mocks.copySecret).toHaveBeenCalledWith("e1", "password");
    expect(screen.getByTestId("tombol-gunakan-sidik-jari")).toHaveFocus();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1"),
    );
    await waitFor(() => expect(mocks.copySecret).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    expect(useVault.getState().toast?.message).toBe(
      "Kata sandi disalin. Papan klip dikosongkan dalam 20 detik.",
    );
  });

  it("mengulang copySecret setelah verifikasi kata sandi induk", async () => {
    mocks.copySecret.mockImplementationOnce(async () => {
      throw new ApiError(
        "VERIFICATION_REQUIRED",
        "Verifikasi sidik jari diperlukan.",
      );
    });
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    await screen.findByTestId("lembar-verifikasi");

    await user.click(screen.getByTestId("tombol-pakai-kata-sandi-induk"));
    const input = screen.getByTestId("input-verifikasi-kata-sandi");
    await user.type(input, "kata sandi panjang");
    await user.click(screen.getByTestId("tombol-verifikasi"));

    await waitFor(() =>
      expect(mocks.verifyMasterPassword).toHaveBeenCalledWith(
        "e1",
        "kata sandi panjang",
      ),
    );
    await waitFor(() => expect(mocks.copySecret).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    expect(useVault.getState().toast?.message).toBe(
      "Kata sandi disalin. Papan klip dikosongkan dalam 20 detik.",
    );
  });

  it("tidak menjalankan aksi salin tertunda setelah detail ditutup saat verifikasi menggantung", async () => {
    let resolveVerification!: () => void;
    mocks.verifyBiometric.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveVerification = resolve;
        }),
    );
    mocks.copySecret
      .mockRejectedValueOnce(
        new ApiError(
          "VERIFICATION_REQUIRED",
          "Verifikasi sidik jari diperlukan.",
        ),
      )
      .mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { unmount } = render(
      <EntryDetail entry={ENTRY} onClose={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    await screen.findByTestId("lembar-verifikasi");

    fireEvent.click(screen.getByTestId("tombol-gunakan-sidik-jari"));
    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1"),
    );

    unmount();

    await act(async () => {
      resolveVerification();
      await Promise.resolve();
    });

    expect(mocks.copySecret).toHaveBeenCalledTimes(1);
    expect(useVault.getState().toast).toBeNull();
  });

  it("membatasi tinggi detail dan menyediakan scroll untuk catatan panjang", async () => {
    const longNotes = "catatan ".repeat(1250);
    mocks.reveal.mockResolvedValue(longNotes);
    const user = userEvent.setup();
    render(
      <EntryDetail entry={{ ...ENTRY, hasNotes: true }} onClose={vi.fn()} />,
    );

    const detail = screen.getByTestId("detail-entri");
    expect(detail).toHaveClass("max-h-[calc(100dvh-2rem)]");
    expect(detail).toHaveClass("kv-panel", "kv-brackets");
    expect(detail).not.toHaveClass("overflow-y-auto");
    expect(
      screen.getByRole("button", { name: "Kembali" }),
    ).toBeInTheDocument();

    const notesRegion = screen.getByRole("region", { name: "Catatan" });
    const scroller = detail.querySelector(".overflow-y-auto");
    expect(scroller).not.toBeNull();
    expect(scroller).toHaveClass("min-h-0");
    expect(scroller).toContainElement(notesRegion);
    await user.click(
      within(notesRegion).getByRole("button", { name: "Tampilkan" }),
    );

    const output = await screen.findByTestId("nilai-catatan");
    expect(output.textContent).toBe(longNotes);
    expect(output.textContent).toHaveLength(10_000);
    expect(output).toHaveClass("whitespace-pre-wrap", "break-all");
  });

  it("membatalkan reveal yang sedang berjalan saat dokumen tersembunyi", async () => {
    let resolveReveal!: (value: string) => void;
    mocks.reveal.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveReveal = resolve;
        }),
    );
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));
    await waitFor(() =>
      expect(mocks.reveal).toHaveBeenCalledWith("e1", "password"),
    );

    await dispatchVisibility("hidden");

    await act(async () => {
      resolveReveal("rahasia123");
      await Promise.resolve();
    });

    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.getByText(MASK)).toBeInTheDocument();
  });

  it("menutup lembar verifikasi tanpa mengulang aksi saat Batal dan membatalkan aksi tertunda", async () => {
    mocks.copySecret.mockImplementationOnce(async () => {
      throw new ApiError(
        "VERIFICATION_REQUIRED",
        "Verifikasi sidik jari diperlukan.",
      );
    });
    mocks.reveal.mockResolvedValue("rahasia123");
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    await screen.findByTestId("lembar-verifikasi");
    await user.click(screen.getByRole("button", { name: "Batal" }));

    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
    expect(useVault.getState().toast).toBeNull();

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));

    await waitFor(() =>
      expect(screen.getByTestId("nilai-password")).toHaveTextContent(
        "rahasia123",
      ),
    );
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("tidak merender nilai rahasia saat lembar verifikasi terbuka", async () => {
    mocks.reveal.mockResolvedValue("rahasia123");
    mocks.copySecret.mockImplementationOnce(async () => {
      throw new ApiError(
        "VERIFICATION_REQUIRED",
        "Verifikasi sidik jari diperlukan.",
      );
    });
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));
    await waitFor(() =>
      expect(screen.getByTestId("nilai-password")).toHaveTextContent(
        "rahasia123",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    await screen.findByTestId("lembar-verifikasi");

    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.queryByText("rahasia123")).not.toBeInTheDocument();
    expect(screen.getByText(MASK)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Batal" }));
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.getByText(MASK)).toBeInTheDocument();
  });

  it("menyalin nama pengguna tanpa verifikasi dan menandai data-copied selama 1500 ms", async () => {
    vi.useFakeTimers();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Salin nama pengguna" });
    expect(button).toHaveAttribute("data-copied", "false");

    await clickAndFlush(button);

    expect(mocks.copyUsername).toHaveBeenCalledWith("e1");
    expect(useVault.getState().toast?.message).toBe("Nama pengguna disalin");
    expect(button).toHaveAttribute("data-copied", "true");
    expect(mocks.reveal).not.toHaveBeenCalled();
    expect(mocks.copySecret).not.toHaveBeenCalled();
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1499);
    });
    expect(button).toHaveAttribute("data-copied", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(button).toHaveAttribute("data-copied", "false");
  });

  it("mengunci brankas bila salin nama pengguna mendapat LOCKED", async () => {
    mocks.copyUsername.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin nama pengguna" }));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    expect(useVault.getState()).toMatchObject({
      phase: "locked",
      toast: null,
      error: null,
    });
  });

  it("menampilkan toast pesan bila salin nama pengguna gagal dengan galat lain", async () => {
    const pesan = "Gagal menulis ke papan klip.";
    mocks.copyUsername.mockRejectedValue(new ApiError("CLIPBOARD_FAILED", pesan));
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin nama pengguna" }));

    await waitFor(() => expect(useVault.getState().toast?.message).toBe(pesan));
    expect(useVault.getState().phase).toBe("unlocked");
  });

  it("mengunci brankas bila reveal mendapat LOCKED", async () => {
    mocks.reveal.mockRejectedValue(new ApiError("LOCKED", "Brankas terkunci."));
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("menampilkan toast pesan bila reveal gagal dengan INVALID_ENTRY", async () => {
    const pesan = "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
    mocks.reveal.mockRejectedValue(new ApiError("INVALID_ENTRY", pesan));
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));

    await waitFor(() => expect(useVault.getState().toast?.message).toBe(pesan));
    expect(useVault.getState().phase).toBe("unlocked");
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("menampilkan toast pesan bila salin kata sandi gagal dengan galat lain", async () => {
    const pesan = "Gagal menulis ke papan klip.";
    mocks.copySecret.mockRejectedValue(
      new ApiError("CLIPBOARD_FAILED", pesan),
    );
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));

    await waitFor(() => expect(useVault.getState().toast?.message).toBe(pesan));
    expect(useVault.getState().phase).toBe("unlocked");
  });

  it("menyembunyikan nilai yang tampil saat dokumen menjadi tersembunyi", async () => {
    mocks.reveal.mockImplementation(async (_entryId, field) =>
      field === "password" ? "rahasia123" : "catatan rahasia",
    );
    const entry: EntryMeta = { ...ENTRY, hasNotes: true };
    const user = userEvent.setup();
    render(<EntryDetail entry={entry} onClose={vi.fn()} />);
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });
    const notesRegion = screen.getByRole("region", { name: "Catatan" });

    await user.click(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    await user.click(
      within(notesRegion).getByRole("button", { name: "Tampilkan" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("nilai-password")).toHaveTextContent(
        "rahasia123",
      ),
    );
    await waitFor(() =>
      expect(screen.getByTestId("nilai-catatan")).toHaveTextContent(
        "catatan rahasia",
      ),
    );

    await dispatchVisibility("hidden");

    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nilai-catatan")).not.toBeInTheDocument();
    expect(within(passwordRegion).getByText(MASK)).toBeInTheDocument();
    expect(within(notesRegion).getByText(MASK)).toBeInTheDocument();
  });

  it("menutup lembar verifikasi dan membatalkan aksi tertunda saat dokumen tersembunyi", async () => {
    mocks.copySecret.mockImplementationOnce(async () => {
      throw new ApiError(
        "VERIFICATION_REQUIRED",
        "Verifikasi sidik jari diperlukan.",
      );
    });
    mocks.reveal.mockResolvedValue("rahasia123");
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    await screen.findByTestId("lembar-verifikasi");

    await dispatchVisibility("hidden");

    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);

    await dispatchVisibility("visible");
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));
    await waitFor(() =>
      expect(screen.getByTestId("nilai-password")).toHaveTextContent(
        "rahasia123",
      ),
    );
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("membersihkan nilai rahasia dan timer saat entry.id berganti", async () => {
    vi.useFakeTimers();
    mocks.reveal.mockResolvedValueOnce("rahasia123");
    const { rerender } = render(
      <EntryDetail entry={ENTRY} onClose={vi.fn()} />,
    );
    const firstRegion = screen.getByRole("region", { name: "Kata sandi" });

    await clickAndFlush(
      within(firstRegion).getByRole("button", { name: "Tampilkan" }),
    );
    expect(screen.getByTestId("nilai-password")).toHaveTextContent("rahasia123");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    const other: EntryMeta = {
      id: "e2",
      kind: "login",
      title: "Surel",
      username: "sari",
      hasNotes: false,
      url: "",
      favorite: false,
      hasTotp: false,
      tags: [],
      historyCount: 0,
      createdAt: Date.now(),
      updatedAt: null,
    };
    rerender(<EntryDetail entry={other} onClose={vi.fn()} />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Surel" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.getByText(MASK)).toBeInTheDocument();

    mocks.reveal.mockResolvedValueOnce("rahasia2");
    const secondRegion = screen.getByRole("region", { name: "Kata sandi" });
    await clickAndFlush(
      within(secondRegion).getByRole("button", { name: "Tampilkan" }),
    );
    expect(mocks.reveal).toHaveBeenLastCalledWith("e2", "password");
    expect(screen.getByTestId("nilai-password")).toHaveTextContent("rahasia2");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(screen.getByTestId("nilai-password")).toHaveTextContent("rahasia2");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
  });

  it("menutup lembar verifikasi dan membatalkan aksi tertunda saat entry.id berganti", async () => {
    mocks.copySecret.mockImplementationOnce(async () => {
      throw new ApiError(
        "VERIFICATION_REQUIRED",
        "Verifikasi sidik jari diperlukan.",
      );
    });
    const user = userEvent.setup();
    const { rerender } = render(
      <EntryDetail entry={ENTRY} onClose={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    await screen.findByTestId("lembar-verifikasi");

    rerender(
      <EntryDetail
        entry={{
          id: "e2",
          kind: "login",
          title: "Surel",
          username: "sari",
          hasNotes: false,
          url: "",
          favorite: false,
          hasTotp: false,
          tags: [],
          historyCount: 0,
          createdAt: Date.now(),
          updatedAt: null,
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
  });

  it("menutup detail dengan Escape saat lembar verifikasi tertutup dan tidak sibuk", () => {
    const onClose = vi.fn();
    render(<EntryDetail entry={ENTRY} onClose={onClose} />);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape saat lembar verifikasi terbuka hanya menutup lembar", async () => {
    mocks.copySecret.mockRejectedValueOnce(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi sidik jari diperlukan."),
    );
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<EntryDetail entry={ENTRY} onClose={onClose} />);

    await user.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() =>
      expect(
        screen.queryByTestId("lembar-verifikasi"),
      ).not.toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("detail-entri")).toBeInTheDocument();
  });

  it("Escape tidak menutup detail selama salin kata sandi berjalan lalu bisa setelah selesai", async () => {
    let resolveCopy!: () => void;
    mocks.copySecret.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve;
        }),
    );
    const onClose = vi.fn();
    render(<EntryDetail entry={ENTRY} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Salin kata sandi" }));
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      resolveCopy();
      await Promise.resolve();
    });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("menandai tombol salin kata sandi selama 1500 ms lalu mengembalikannya", async () => {
    vi.useFakeTimers();
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);
    const button = screen.getByTestId("tombol-salin-password");
    expect(button).toHaveAttribute("data-copied", "false");

    await clickAndFlush(button);

    expect(mocks.copySecret).toHaveBeenCalledWith("e1", "password");
    expect(button).toHaveAttribute("data-copied", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1499);
    });
    expect(button).toHaveAttribute("data-copied", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(button).toHaveAttribute("data-copied", "false");
  });

  it("mereset status salin kata sandi saat dokumen tersembunyi", async () => {
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);
    const button = screen.getByTestId("tombol-salin-password");

    fireEvent.click(button);
    await waitFor(() =>
      expect(button).toHaveAttribute("data-copied", "true"),
    );

    await dispatchVisibility("hidden");

    expect(button).toHaveAttribute("data-copied", "false");
  });

  it("hasil salin kata sandi basi setelah dokumen tersembunyi tidak menandai copied", async () => {
    let resolveCopy!: () => void;
    mocks.copySecret.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve;
        }),
    );
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);
    const button = screen.getByTestId("tombol-salin-password");

    fireEvent.click(button);
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);

    await dispatchVisibility("hidden");
    await act(async () => {
      resolveCopy();
      await Promise.resolve();
    });

    expect(button).toHaveAttribute("data-copied", "false");
    expect(useVault.getState().toast).toBeNull();
  });

  it("menampilkan URL, lencana favorit, dan menyalin URL tanpa verifikasi", async () => {
    vi.useFakeTimers();
    const entry: EntryMeta = {
      ...ENTRY,
      url: "https://bank.contoh.id/masuk",
      favorite: true,
    };
    render(<EntryDetail entry={entry} onClose={vi.fn()} />);

    expect(screen.getByTestId("lencana-favorit")).toHaveTextContent("Favorit");
    expect(screen.getByTestId("nilai-url")).toHaveTextContent(
      "https://bank.contoh.id/masuk",
    );
    const button = screen.getByTestId("tombol-salin-url-detail");
    expect(button).toHaveAttribute("aria-label", "Salin URL");
    expect(button).toHaveAttribute("data-copied", "false");

    await clickAndFlush(button);

    expect(mocks.copyUrl).toHaveBeenCalledWith("e1");
    expect(useVault.getState().toast?.message).toBe("URL disalin");
    expect(button).toHaveAttribute("data-copied", "true");
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1499);
    });
    expect(button).toHaveAttribute("data-copied", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(button).toHaveAttribute("data-copied", "false");
  });

  it("tidak menampilkan bagian URL dan lencana favorit bila entri tidak memilikinya", () => {
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    expect(screen.queryByTestId("nilai-url")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("tombol-salin-url-detail"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("lencana-favorit")).not.toBeInTheDocument();
  });

  it("mengunci brankas saat salin URL mendapat LOCKED dan menampilkan toast untuk galat lain", async () => {
    const entry: EntryMeta = { ...ENTRY, url: "https://bank.contoh.id" };
    mocks.copyUrl.mockRejectedValueOnce(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    const { unmount } = render(<EntryDetail entry={entry} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId("tombol-salin-url-detail"));

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    unmount();
    resetStore();

    mocks.copyUrl.mockRejectedValueOnce(
      new ApiError("CLIPBOARD_FAILED", "Gagal menulis ke papan klip."),
    );
    render(<EntryDetail entry={entry} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("tombol-salin-url-detail"));

    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Gagal menulis ke papan klip.",
      ),
    );
    expect(useVault.getState().phase).toBe("unlocked");
    expect(screen.getByTestId("tombol-salin-url-detail")).toHaveAttribute(
      "data-copied",
      "false",
    );
  });

  it("merender entri Kartu dengan pemegang, nomor, masa berlaku, dan kode keamanan", async () => {
    const cardEntry: EntryMeta = {
      ...ENTRY,
      id: "e-card",
      kind: "card",
      title: "Kartu Kredit",
      username: "",
      url: "",
    };
    mocks.reveal.mockImplementation(async (_entryId, field) => {
      switch (field) {
        case "cardHolder":
          return "Budi Santoso";
        case "cardNumber":
          return "4111111111111111";
        case "cardExpiry":
          return "12/29";
        case "cardSecurityCode":
          return "123";
        default:
          return "";
      }
    });
    const user = userEvent.setup();
    render(<EntryDetail entry={cardEntry} onClose={vi.fn()} />);

    expect(screen.getByTestId("lencana-jenis")).toHaveTextContent("Kartu");
    expect(
      screen.queryByRole("region", { name: "Nama pengguna" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Kata sandi" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("nilai-url")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("tombol-buka-situs"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Kode 2FA" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Riwayat kata sandi" }),
    ).not.toBeInTheDocument();

    const holder = screen.getByRole("region", {
      name: "Nama pemegang kartu",
    });
    expect(within(holder).getByText(MASK)).toBeInTheDocument();
    await user.click(
      within(holder).getByRole("button", { name: "Tampilkan" }),
    );
    expect(mocks.reveal).toHaveBeenCalledWith("e-card", "cardHolder");
    expect(
      await within(holder).findByTestId("nilai-card-holder"),
    ).toHaveTextContent("Budi Santoso");

    const number = screen.getByRole("region", { name: "Nomor kartu" });
    await user.click(
      within(number).getByRole("button", { name: "Tampilkan" }),
    );
    expect(mocks.reveal).toHaveBeenCalledWith("e-card", "cardNumber");
    expect(
      await within(number).findByTestId("nilai-card-number"),
    ).toHaveTextContent("4111 1111 1111 1111");

    const expiry = screen.getByRole("region", { name: "Masa berlaku" });
    await user.click(
      within(expiry).getByRole("button", { name: "Tampilkan" }),
    );
    expect(mocks.reveal).toHaveBeenCalledWith("e-card", "cardExpiry");
    expect(
      await within(expiry).findByTestId("nilai-card-expiry"),
    ).toHaveTextContent("12/29");

    const security = screen.getByRole("region", { name: "Kode keamanan" });
    await user.click(
      within(security).getByRole("button", { name: "Tampilkan" }),
    );
    expect(mocks.reveal).toHaveBeenCalledWith("e-card", "cardSecurityCode");
    expect(
      await within(security).findByTestId("nilai-card-security-code"),
    ).toHaveTextContent("123");

    await user.click(
      within(number).getByRole("button", { name: "Salin Nomor kartu" }),
    );
    await waitFor(() =>
      expect(mocks.copySecret).toHaveBeenCalledWith("e-card", "cardNumber"),
    );
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Rahasia disalin. Papan klip dikosongkan dalam 20 detik.",
      ),
    );
    expect(mocks.reveal).not.toHaveBeenCalledWith("e-card", "password");
    expect(mocks.verifyBiometric).not.toHaveBeenCalled();
  });

  it("meminta verifikasi saat salin nomor kartu butuh izin lalu mengulang", async () => {
    const cardEntry: EntryMeta = {
      ...ENTRY,
      id: "e-card",
      kind: "card",
      title: "Kartu Kredit",
      username: "",
      url: "",
    };
    mocks.copySecret
      .mockRejectedValueOnce(
        new ApiError(
          "VERIFICATION_REQUIRED",
          "Verifikasi sidik jari diperlukan.",
        ),
      )
      .mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    render(<EntryDetail entry={cardEntry} onClose={vi.fn()} />);

    const number = screen.getByRole("region", { name: "Nomor kartu" });
    await user.click(
      within(number).getByRole("button", { name: "Salin Nomor kartu" }),
    );

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.copySecret).toHaveBeenCalledTimes(1);
    expect(mocks.copySecret).toHaveBeenCalledWith("e-card", "cardNumber");

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e-card"),
    );
    await waitFor(() => expect(mocks.copySecret).toHaveBeenCalledTimes(2));
    expect(mocks.copySecret).toHaveBeenLastCalledWith("e-card", "cardNumber");
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Rahasia disalin. Papan klip dikosongkan dalam 20 detik.",
      ),
    );
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("menampilkan catatan pada entri Kartu bila hasNotes", () => {
    const cardEntry: EntryMeta = {
      ...ENTRY,
      id: "e-card",
      kind: "card",
      title: "Kartu Kredit",
      username: "",
      url: "",
      hasNotes: true,
    };
    render(<EntryDetail entry={cardEntry} onClose={vi.fn()} />);

    expect(
      screen.getByRole("region", { name: "Nama pemegang kartu" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Catatan" })).toBeInTheDocument();
  });

  it("merender entri Catatan hanya dengan bagian catatan dan pola reveal/salin", async () => {
    const noteEntry: EntryMeta = {
      ...ENTRY,
      id: "e-note",
      kind: "note",
      title: "Catatan Pribadi",
      username: "",
      url: "",
      hasNotes: true,
    };
    mocks.reveal.mockResolvedValue("isi catatan rahasia");
    const user = userEvent.setup();
    render(<EntryDetail entry={noteEntry} onClose={vi.fn()} />);

    expect(screen.getByTestId("lencana-jenis")).toHaveTextContent("Catatan");
    expect(screen.queryByRole("region", { name: "Kata sandi" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Nama pengguna" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("nilai-url")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Kode 2FA" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Riwayat kata sandi" }),
    ).not.toBeInTheDocument();

    const notes = screen.getByRole("region", { name: "Catatan" });
    await user.click(within(notes).getByRole("button", { name: "Tampilkan" }));
    expect(mocks.reveal).toHaveBeenCalledWith("e-note", "notes");
    expect(await within(notes).findByTestId("nilai-catatan")).toHaveTextContent(
      "isi catatan rahasia",
    );

    await user.click(
      within(notes).getByRole("button", { name: "Salin Catatan" }),
    );
    await waitFor(() =>
      expect(mocks.copySecret).toHaveBeenCalledWith("e-note", "notes"),
    );
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Rahasia disalin. Papan klip dikosongkan dalam 20 detik.",
      ),
    );
  });

  it("menampilkan tombol Buka situs hanya untuk Login ber-URL dan memanggil api.openSite", async () => {
    const user = userEvent.setup();
    const entry: EntryMeta = { ...ENTRY, url: "https://bank.contoh.id" };
    const { rerender } = render(
      <EntryDetail entry={entry} onClose={vi.fn()} />,
    );

    const openButton = screen.getByTestId("tombol-buka-situs");
    expect(openButton).toHaveTextContent("Buka situs");
    await user.click(openButton);

    await waitFor(() => expect(mocks.openSite).toHaveBeenCalledWith("e1"));
    expect(useVault.getState().toast).toBeNull();

    rerender(
      <EntryDetail
        entry={{ ...ENTRY, url: "" }}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("tombol-buka-situs"),
    ).not.toBeInTheDocument();

    rerender(
      <EntryDetail
        entry={{
          ...ENTRY,
          id: "e-card",
          kind: "card",
          title: "Kartu",
          username: "",
        }}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("tombol-buka-situs"),
    ).not.toBeInTheDocument();
  });

  it("menampilkan toast bila buka situs gagal dan mengunci brankas saat LOCKED", async () => {
    const entry: EntryMeta = { ...ENTRY, url: "https://bank.contoh.id" };
    const user = userEvent.setup();

    mocks.openSite.mockRejectedValueOnce(
      new ApiError("SITE_OPEN_FAILED", "pesan dari Rust"),
    );
    const first = render(<EntryDetail entry={entry} onClose={vi.fn()} />);
    await user.click(screen.getByTestId("tombol-buka-situs"));
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Tidak bisa membuka situs.",
      ),
    );
    first.unmount();
    resetStore();

    mocks.openSite.mockRejectedValueOnce(
      new ApiError("INVALID_ENTRY", "URL tidak valid."),
    );
    const second = render(<EntryDetail entry={entry} onClose={vi.fn()} />);
    await user.click(screen.getByTestId("tombol-buka-situs"));
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe("URL tidak valid."),
    );
    second.unmount();
    resetStore();

    mocks.openSite.mockRejectedValueOnce(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<EntryDetail entry={entry} onClose={vi.fn()} />);
    await user.click(screen.getByTestId("tombol-buka-situs"));
    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
  });

  it("memuat riwayat kata sandi setelah verifikasi dan menampilkan terbaru dulu dengan locale aktif", async () => {
    const tsNew = Date.UTC(2026, 11, 28, 10, 0);
    const tsOld = Date.UTC(2026, 10, 1, 8, 0);
    mocks.entryHistory
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce([
        { password: "sandi-lama", replacedAt: tsOld },
        { password: "sandi-baru", replacedAt: tsNew },
      ]);
    const user = userEvent.setup();
    render(
      <EntryDetail
        entry={{ ...ENTRY, historyCount: 2 }}
        onClose={vi.fn()}
      />,
    );

    const section = screen.getByRole("region", {
      name: "Riwayat kata sandi",
    });
    await user.click(
      within(section).getByRole("button", { name: "Tampilkan riwayat" }),
    );

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.entryHistory).toHaveBeenCalledTimes(1);
    expect(mocks.entryHistory).toHaveBeenCalledWith("e1");
    expect(within(section).queryByText("sandi-baru")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1"),
    );
    await waitFor(() => expect(mocks.entryHistory).toHaveBeenCalledTimes(2));
    expect(mocks.entryHistory).toHaveBeenLastCalledWith("e1");

    const items = await within(section).findAllByTestId("item-riwayat");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("sandi-baru");
    expect(items[1]).toHaveTextContent("sandi-lama");
    expect(within(items[0]).getByText("sandi-baru")).toHaveClass("font-mono");
    expect(
      within(section).queryByRole("button", { name: /Salin/i }),
    ).not.toBeInTheDocument();

    const format = (locale: string) =>
      new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(new Date(tsNew));
    expect(items[0]).toHaveTextContent(format("id-ID"));

    act(() => {
      usePrefs.setState({ language: "en" });
    });
    expect(
      await within(section).findByText(format("en-US")),
    ).toBeInTheDocument();
  });

  it("tidak menampilkan bagian riwayat saat historyCount 0", () => {
    render(<EntryDetail entry={ENTRY} onClose={vi.fn()} />);

    expect(
      screen.queryByRole("region", { name: "Riwayat kata sandi" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Tampilkan riwayat" }),
    ).not.toBeInTheDocument();
  });

  it("menampilkan toast bila memuat riwayat gagal dengan galat lain dan mengunci saat LOCKED", async () => {
    const user = userEvent.setup();
    mocks.entryHistory.mockRejectedValueOnce(
      new ApiError("STORAGE_FAILED", "Gagal membaca riwayat."),
    );
    const first = render(
      <EntryDetail
        entry={{ ...ENTRY, historyCount: 1 }}
        onClose={vi.fn()}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Tampilkan riwayat" }),
    );
    await waitFor(() =>
      expect(useVault.getState().toast?.message).toBe(
        "Gagal membaca riwayat.",
      ),
    );
    first.unmount();
    resetStore();

    mocks.entryHistory.mockRejectedValueOnce(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(
      <EntryDetail
        entry={{ ...ENTRY, historyCount: 1 }}
        onClose={vi.fn()}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Tampilkan riwayat" }),
    );
    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
  });

  it("menyembunyikan semua field dan menutup riwayat saat dokumen tersembunyi", async () => {
    mocks.reveal.mockImplementation(async (_entryId, field) =>
      field === "password" ? "rahasia123" : "catatan rahasia",
    );
    mocks.entryHistory.mockResolvedValue([
      { password: "sandi-lama", replacedAt: 1_700_000_000_000 },
    ]);
    const user = userEvent.setup();
    const entry: EntryMeta = { ...ENTRY, hasNotes: true, historyCount: 1 };
    render(<EntryDetail entry={entry} onClose={vi.fn()} />);
    const passwordRegion = screen.getByRole("region", { name: "Kata sandi" });
    const notesRegion = screen.getByRole("region", { name: "Catatan" });
    const historyRegion = screen.getByRole("region", {
      name: "Riwayat kata sandi",
    });

    await user.click(
      within(passwordRegion).getByRole("button", { name: "Tampilkan" }),
    );
    await user.click(
      within(notesRegion).getByRole("button", { name: "Tampilkan" }),
    );
    await user.click(
      within(historyRegion).getByRole("button", {
        name: "Tampilkan riwayat",
      }),
    );
    expect(
      await screen.findByTestId("nilai-password"),
    ).toHaveTextContent("rahasia123");
    expect(
      await screen.findByTestId("nilai-catatan"),
    ).toHaveTextContent("catatan rahasia");
    expect(
      await screen.findByTestId("daftar-riwayat"),
    ).toBeInTheDocument();

    await dispatchVisibility("hidden");

    expect(screen.queryByTestId("nilai-password")).not.toBeInTheDocument();
    expect(screen.queryByTestId("nilai-catatan")).not.toBeInTheDocument();
    expect(screen.queryByTestId("daftar-riwayat")).not.toBeInTheDocument();
    expect(screen.queryByText("sandi-lama")).not.toBeInTheDocument();
    expect(within(passwordRegion).getByText(MASK)).toBeInTheDocument();
    expect(within(notesRegion).getByText(MASK)).toBeInTheDocument();
  });

  it("menghapus riwayat yang sudah tampil saat entry.id berganti", async () => {
    mocks.entryHistory.mockResolvedValue([
      { password: "sandi-lama", replacedAt: 1_700_000_000_000 },
    ]);
    const user = userEvent.setup();
    const { rerender } = render(
      <EntryDetail
        entry={{ ...ENTRY, historyCount: 1 }}
        onClose={vi.fn()}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Tampilkan riwayat" }),
    );
    expect(
      await screen.findByTestId("daftar-riwayat"),
    ).toBeInTheDocument();

    rerender(
      <EntryDetail
        entry={{
          ...ENTRY,
          id: "e2",
          title: "Surel",
          username: "sari",
          historyCount: 1,
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("daftar-riwayat")).not.toBeInTheDocument();
    expect(screen.queryByText("sandi-lama")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tampilkan riwayat" }),
    ).toBeInTheDocument();
  });

  it("menghitung timer 30 detik per field kartu dan menyembunyikannya setelah habis", async () => {
    vi.useFakeTimers();
    mocks.reveal.mockImplementation(async (_entryId, field) =>
      field === "cardNumber" ? "4111111111111111" : "12/29",
    );
    const cardEntry: EntryMeta = {
      ...ENTRY,
      id: "e-card",
      kind: "card",
      title: "Kartu Kredit",
      username: "",
      url: "",
    };
    render(<EntryDetail entry={cardEntry} onClose={vi.fn()} />);
    const number = screen.getByRole("region", { name: "Nomor kartu" });
    const expiry = screen.getByRole("region", { name: "Masa berlaku" });

    await clickAndFlush(
      within(number).getByRole("button", { name: "Tampilkan" }),
    );
    expect(screen.getByTestId("nilai-card-number")).toHaveTextContent(
      "4111 1111 1111 1111",
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await clickAndFlush(
      within(expiry).getByRole("button", { name: "Tampilkan" }),
    );
    expect(screen.getByTestId("nilai-card-expiry")).toHaveTextContent("12/29");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(screen.queryByTestId("nilai-card-number")).not.toBeInTheDocument();
    expect(screen.getByTestId("nilai-card-expiry")).toHaveTextContent("12/29");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.queryByTestId("nilai-card-expiry")).not.toBeInTheDocument();
    expect(within(number).getByText(MASK)).toBeInTheDocument();
    expect(within(expiry).getByText(MASK)).toBeInTheDocument();
  });
});
