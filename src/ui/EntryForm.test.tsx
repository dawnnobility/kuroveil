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
import type { EntryMeta } from "../lib/types";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { buildEntryInput, EntryForm } from "./EntryForm";

const META: EntryMeta = {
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

const TITLE_ERROR =
  "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const USERNAME_ERROR =
  "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
const PASSWORD_ERROR =
  "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
const NOTES_ERROR =
  "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";
const URL_ERROR = "URL maks. 2048 karakter tanpa karakter kontrol.";
const CARD_HOLDER_ERROR =
  "Nama pemegang kartu wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const CARD_NUMBER_ERROR = "Nomor kartu harus 12–19 digit angka.";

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
    biometricAvailable: true,
    error: null,
    entries: [],
    allEntries: [],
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

async function dispatchVisibility(state: DocumentVisibilityState) {
  setDocumentVisibility(state);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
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

function fillValid() {
  fireEvent.change(screen.getByTestId("input-judul"), {
    target: { value: "  Bank  " },
  });
  fireEvent.change(screen.getByTestId("input-username"), {
    target: { value: " budi " },
  });
  fireEvent.change(screen.getByTestId("input-password"), {
    target: { value: "rahasia" },
  });
}

describe("EntryForm mode tambah", () => {
  it("menampilkan formulir, validasi, dan kekuatan sandi dalam bahasa Inggris", async () => {
    usePrefs.setState({ language: "en" });
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Add entry" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-simpan"));
    expect(document.getElementById("galat-judul")).toHaveTextContent(
      "Title is required (1–120 characters) with no control characters.",
    );
    expect(document.getElementById("galat-password")).toHaveTextContent(
      "Password is required (1–512 characters) with no control characters.",
    );

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "abc" },
    });
    expect(screen.getByTestId("kekuatan-sandi")).toHaveTextContent(
      "Strength: Weak",
    );
  });

  it("siap langsung, memfokuskan Judul, dan tidak memotong panjang dengan maxLength", () => {
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Judul")).toHaveFocus();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    for (const id of [
      "input-judul",
      "input-username",
      "input-password",
      "input-notes",
    ]) {
      expect(screen.getByTestId(id)).not.toHaveAttribute("maxlength");
    }
    expect(mocks.reveal).not.toHaveBeenCalled();
  });

  it("simpan tanpa judul menampilkan galat judul, aria-invalid, aria-describedby, fokus ke Judul, dan tidak memanggil saveEntry", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-simpan"));

    const judul = screen.getByTestId("input-judul");
    const galat = document.getElementById("galat-judul");
    expect(galat).toHaveAttribute("role", "alert");
    expect(galat).toHaveTextContent(TITLE_ERROR);
    expect(judul).toHaveAttribute("aria-invalid", "true");
    expect(judul).toHaveAttribute("aria-describedby", "galat-judul");
    expect(judul).toHaveFocus();
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });

  it("menampilkan semua galat field dan memfokuskan field pertama yang salah", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-username"), {
      target: { value: "u".repeat(201) },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "catatan\u0007" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(screen.getByTestId("input-judul")).toHaveAttribute(
      "aria-describedby",
      "galat-judul",
    );
    expect(document.getElementById("galat-username")).toHaveTextContent(
      USERNAME_ERROR,
    );
    expect(document.getElementById("galat-password")).toHaveTextContent(
      PASSWORD_ERROR,
    );
    expect(document.getElementById("galat-notes")).toHaveTextContent(
      NOTES_ERROR,
    );
    expect(screen.getByTestId("input-username")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("input-password")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("input-notes")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("input-username")).toHaveAttribute(
      "aria-describedby",
      "galat-username",
    );
    expect(screen.getByTestId("input-password")).toHaveAttribute(
      "aria-describedby",
      "galat-password",
    );
    expect(screen.getByTestId("input-notes")).toHaveAttribute(
      "aria-describedby",
      "galat-notes",
    );
    expect(screen.getByTestId("input-judul")).toHaveFocus();
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });

  it("memfokuskan field pertama yang salah selain judul", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(screen.getByTestId("input-password")).toHaveFocus();
    expect(screen.queryByRole("alert")).toHaveTextContent(PASSWORD_ERROR);
  });

  it("menyimpan input valid dengan judul dan nama pengguna di-trim lalu memanggil onSaved", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue(META);
    const onSaved = vi.fn();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "login",
        tags: [],
        card: null,
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(META));
  });

  it("tombol Generator membuka panel dan Pakai mengisi input kata sandi", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    const tombol = screen.getByRole("button", { name: "Generator" });
    expect(tombol).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("hasil-generator")).not.toBeInTheDocument();

    await user.click(tombol);
    expect(tombol).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Pakai" }));
    expect(screen.getByTestId("input-password")).toHaveValue(
      "Aa1!Aa1!Aa1!Aa1!Aa1!",
    );
  });

  it("Tampilkan dan Sembunyikan mengganti tipe input kata sandi", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    const input = screen.getByTestId("input-password");
    expect(input).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));
    expect(input).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: "Sembunyikan" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("API saveEntry menolak dengan galat lain menampilkan alert", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockRejectedValue(
      new ApiError("STORAGE_FAILED", "Gagal menyimpan ke berkas."),
    );
    const onSaved = vi.fn();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal menyimpan ke berkas.",
    );
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("VERIFICATION_REQUIRED saat simpan menampilkan VerifySheet lalu mengulang simpan", async () => {
    const user = userEvent.setup();
    mocks.saveEntry
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce(META);
    const onSaved = vi.fn();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.saveEntry).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() => expect(mocks.verifyBiometric).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(META));
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("tombol Tutup, Batal, dan Escape menutup form saat tidak sibuk", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { rerender } = render(
      <EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />,
    );

    const closeButton = screen.getByTestId("tombol-tutup-entri");
    expect(closeButton).toHaveAccessibleName("Tutup");
    await user.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Batal" }));
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(<EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("Escape tidak menutup form saat VerifySheet terbuka", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.saveEntry.mockRejectedValue(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    render(<EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("tidak memanggil onSaved bila komponen dilepas saat saveEntry masih berjalan", async () => {
    const user = userEvent.setup();
    let selesai!: (meta: EntryMeta) => void;
    mocks.saveEntry.mockImplementation(
      () =>
        new Promise<EntryMeta>((resolve) => {
          selesai = resolve;
        }),
    );
    const onSaved = vi.fn();
    const { unmount } = render(
      <EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />,
    );

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => {
      selesai(META);
      await Promise.resolve();
    });
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("mengembalikan fokus ke pemicu saat unmount", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Tambah entri";
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(
      <EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(screen.getByTestId("input-judul")).toHaveFocus();

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
  it("Escape tidak menutup form saat menyimpan", async () => {
    const user = userEvent.setup();
    let selesai!: (meta: EntryMeta) => void;
    mocks.saveEntry.mockImplementation(
      () =>
        new Promise<EntryMeta>((resolve) => {
          selesai = resolve;
        }),
    );
    const onClose = vi.fn();
    render(<EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      selesai(META);
      await Promise.resolve();
    });
  });
});

describe("EntryForm mode ubah", () => {
  it("memuat kata sandi lewat reveal, status tampil selama memuat, lalu fokus ke Simpan entri", async () => {
    const user = userEvent.setup();
    let selesai!: (value: string) => void;
    mocks.reveal.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          selesai = resolve;
        }),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent("Memuat entri…");
    expect(mocks.reveal).toHaveBeenCalledWith("e1", "password");

    await act(async () => {
      selesai("rahasia");
    });

    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("input-judul")).toHaveValue("Bank");
    expect(screen.getByTestId("input-username")).toHaveValue("budi");
    expect(screen.getByTestId("input-password")).toHaveValue("rahasia");
    expect(screen.getByTestId("input-notes")).toHaveValue("");
    expect(mocks.reveal).toHaveBeenCalledTimes(1);
    expect(mocks.reveal).not.toHaveBeenCalledWith("e1", "notes");
    expect(screen.getByTestId("tombol-simpan")).toHaveFocus();

    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        kind: "login",
        tags: [],
        card: null,
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
  });

  it("memuat catatan hanya bila hasNotes dan mengirim id entri saat simpan", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(field === "password" ? "rahasia" : "catatan lama"),
    );
    mocks.saveEntry.mockResolvedValue({ ...entry, title: "Bank Baru" });
    const onSaved = vi.fn();
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={onSaved} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan lama"),
    );
    expect(mocks.reveal).toHaveBeenNthCalledWith(1, "e1", "password");
    expect(mocks.reveal).toHaveBeenNthCalledWith(2, "e1", "notes");
    expect(screen.getByTestId("input-password")).toHaveValue("rahasia");

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank Baru" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        kind: "login",
        tags: [],
        card: null,
        title: "Bank Baru",
        username: "budi",
        password: "rahasia",
        notes: "catatan lama",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({ ...entry, title: "Bank Baru" }),
    );
  });

  it("VERIFICATION_REQUIRED saat reveal menampilkan VerifySheet lalu mengulang reveal", async () => {
    const user = userEvent.setup();
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce("rahasia");
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(mocks.reveal).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("VERIFICATION_REQUIRED saat reveal catatan mengulang reveal catatan saja", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal.mockImplementation((_id, field) => {
      if (field === "password") return Promise.resolve("rahasia");
      return mocks.reveal.mock.calls.length >= 3
        ? Promise.resolve("catatan")
        : Promise.reject(
            new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
          );
    });
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan"),
    );
    expect(mocks.reveal).toHaveBeenNthCalledWith(1, "e1", "password");
    expect(mocks.reveal).toHaveBeenNthCalledWith(2, "e1", "notes");
    expect(mocks.reveal).toHaveBeenNthCalledWith(3, "e1", "notes");
  });

  it("galat reveal non-verifikasi tampil sebagai alert dan status berhenti", async () => {
    mocks.reveal.mockRejectedValue(
      new ApiError("STORAGE_FAILED", "Gagal membaca entri."),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca entri.",
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("VERIFICATION_REQUIRED saat saveEntry mengulang dengan id entri", async () => {
    const user = userEvent.setup();
    mocks.reveal.mockResolvedValue("rahasia");
    mocks.saveEntry
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce(META);
    const onSaved = vi.fn();
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={onSaved} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    await user.click(screen.getByTestId("tombol-simpan"));
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();

    const sheet = screen.getByTestId("lembar-verifikasi");
    await user.click(
      within(sheet).getByTestId("tombol-gunakan-sidik-jari"),
    );

    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(META));
    expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1");
  });

  it("gagal reveal catatan menampilkan alert dan memblokir simpan sampai Coba lagi berhasil", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal
      .mockResolvedValueOnce("rahasia")
      .mockRejectedValueOnce(
        new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
      )
      .mockResolvedValueOnce("catatan asli");
    const onSaved = vi.fn();
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={onSaved} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    expect(screen.getByTestId("input-password")).toHaveValue("rahasia");
    const simpan = screen.getByTestId("tombol-simpan");
    expect(simpan).toBeDisabled();
    fireEvent.submit(screen.getByTestId("formulir-entri").querySelector("form")!);
    expect(mocks.saveEntry).not.toHaveBeenCalled();
    expect(mocks.reveal).toHaveBeenNthCalledWith(1, "e1", "password");
    expect(mocks.reveal).toHaveBeenNthCalledWith(2, "e1", "notes");

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan asli"),
    );
    expect(mocks.reveal).toHaveBeenNthCalledWith(3, "e1", "notes");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();

    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        kind: "login",
        tags: [],
        card: null,
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "catatan asli",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
  });

  it("gagal reveal password saat muat awal menampilkan alert dan Coba lagi memuat ulang", async () => {
    const user = userEvent.setup();
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("STORAGE_FAILED", "Gagal membaca entri."),
      )
      .mockResolvedValueOnce("rahasia");
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca entri.",
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });

  it("Batal VerifySheet saat reveal password menghentikan status, menampilkan alert, dan Coba lagi memuat ulang", async () => {
    const user = userEvent.setup();
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce("rahasia");
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    const sheet = await screen.findByTestId("lembar-verifikasi");
    expect(screen.getByRole("status", { hidden: true })).toHaveTextContent(
      "Memuat entri…",
    );

    await user.click(within(sheet).getByRole("button", { name: "Batal" }));

    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Verifikasi dibatalkan. Kata sandi entri belum dimuat.",
    );
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(mocks.reveal).toHaveBeenLastCalledWith("e1", "password");
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });

  it("Batal VerifySheet saat reveal catatan menampilkan alert dan Coba lagi memuat catatan", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal
      .mockResolvedValueOnce("rahasia")
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce("catatan asli");
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    const sheet = await screen.findByTestId("lembar-verifikasi");
    await user.click(within(sheet).getByRole("button", { name: "Batal" }));

    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Verifikasi dibatalkan. Catatan entri belum dimuat.",
    );
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan asli"),
    );
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });
});

describe("EntryForm aksesibilitas modal", () => {
  it("menonaktifkan form dengan inert dan aria-hidden selama VerifySheet terbuka", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.reveal.mockRejectedValueOnce(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    render(<EntryForm entry={META} onClose={onClose} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    const form = screen.getByTestId("formulir-entri");
    const scrim = form.closest("[aria-hidden]");
    expect(scrim).not.toBeNull();
    expect(scrim).toHaveAttribute("inert");
    expect(scrim).toHaveAttribute("aria-hidden", "true");
    expect(form).not.toHaveAttribute("aria-modal");

    const tombolBatalForm = within(form).getByRole("button", {
      name: "Batal",
      hidden: true,
    });
    fireEvent.click(tombolBatalForm);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("lembar-verifikasi")).toBeInTheDocument();

    const sheet = screen.getByTestId("lembar-verifikasi");
    await user.click(within(sheet).getByRole("button", { name: "Batal" }));

    await waitFor(() =>
      expect(
        screen.queryByTestId("lembar-verifikasi"),
      ).not.toBeInTheDocument(),
    );
    expect(form).toHaveAttribute("aria-modal", "true");
    const scrimAfter = form.parentElement?.parentElement;
    expect(scrimAfter).not.toHaveAttribute("inert");
    expect(scrimAfter).not.toHaveAttribute("aria-hidden");

    await user.click(within(form).getByRole("button", { name: "Batal" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("EntryForm saat dokumen tersembunyi", () => {
  it("mode ubah mengosongkan rahasia, memblokir simpan, dan Coba lagi memuat ulang", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(field === "password" ? "rahasia" : "catatan lama"),
    );
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan lama"),
    );
    await user.click(screen.getByRole("button", { name: "Tampilkan" }));
    expect(screen.getByTestId("input-password")).toHaveAttribute("type", "text");

    await dispatchVisibility("hidden");

    expect(screen.getByTestId("input-password")).toHaveValue("");
    expect(screen.getByTestId("input-notes")).toHaveValue("");
    expect(screen.getByTestId("input-password")).toHaveAttribute("type", "password");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.",
    );
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await dispatchVisibility("visible");
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(field === "password" ? "rahasia baru" : "catatan baru"),
    );
    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia baru"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan baru"),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });

  it("mode tambah mengosongkan kata sandi dan catatan lalu form bisa dipakai lagi", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank" },
    });
    fireEvent.change(screen.getByTestId("input-username"), {
      target: { value: "budi" },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "catatan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan" }));

    await dispatchVisibility("hidden");

    expect(screen.getByTestId("input-password")).toHaveValue("");
    expect(screen.getByTestId("input-notes")).toHaveValue("");
    expect(screen.getByTestId("input-password")).toHaveAttribute("type", "password");
    expect(screen.getByTestId("input-judul")).toHaveValue("Bank");
    expect(screen.getByTestId("input-username")).toHaveValue("budi");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await dispatchVisibility("visible");
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "baru" },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "catatan baru" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "login",
        tags: [],
        card: null,
        title: "Bank",
        username: "budi",
        password: "baru",
        notes: "catatan baru",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
  });

  it("mengabaikan hasil reveal yang selesai setelah dokumen tersembunyi", async () => {
    let resolveReveal!: (value: string) => void;
    mocks.reveal.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveReveal = resolve;
        }),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);
    await waitFor(() =>
      expect(mocks.reveal).toHaveBeenCalledWith("e1", "password"),
    );

    await dispatchVisibility("hidden");
    await act(async () => {
      resolveReveal("rahasia");
      await Promise.resolve();
    });

    expect(screen.getByTestId("input-password")).toHaveValue("");
    expect(screen.queryByText("rahasia")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.",
    );
  });

  it("menutup VerifySheet dan membatalkan aksi tertunda saat dokumen tersembunyi", async () => {
    mocks.reveal.mockRejectedValue(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.reveal).toHaveBeenCalledTimes(1);

    await dispatchVisibility("hidden");

    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(mocks.reveal).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.",
    );
    expect(screen.queryByText(/Verifikasi dibatalkan/)).not.toBeInTheDocument();
  });
});

describe("EntryForm fokus dan percobaan ulang", () => {
  it("memfokuskan tombol Coba lagi password saat reveal password gagal", async () => {
    mocks.reveal.mockRejectedValue(
      new ApiError("STORAGE_FAILED", "Gagal membaca entri."),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca entri.",
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Coba lagi" })).toHaveFocus(),
    );
  });

  it("memfokuskan tombol Coba lagi catatan saat reveal catatan gagal", async () => {
    const entry = { ...META, hasNotes: true };
    mocks.reveal
      .mockResolvedValueOnce("rahasia")
      .mockRejectedValueOnce(
        new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
      );
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Coba lagi" })).toHaveFocus(),
    );
  });

  it("klik ganda Coba lagi catatan saat reveal berjalan hanya memanggil API sekali", async () => {
    const entry = { ...META, hasNotes: true };
    let notesCalls = 0;
    let resolveNotes!: (value: string) => void;
    mocks.reveal.mockImplementation((_id, field) => {
      if (field === "password") return Promise.resolve("rahasia");
      notesCalls += 1;
      if (notesCalls === 1) {
        return Promise.reject(
          new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
        );
      }
      return new Promise<string>((resolve) => {
        resolveNotes = resolve;
      });
    });
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    expect(mocks.reveal).toHaveBeenCalledTimes(2);
    const tombol = screen.getByRole("button", { name: "Coba lagi" });

    fireEvent.click(tombol);
    fireEvent.click(tombol);

    expect(mocks.reveal).toHaveBeenCalledTimes(3);
    await act(async () => {
      resolveNotes("catatan asli");
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan asli"),
    );
    expect(mocks.reveal).toHaveBeenCalledTimes(3);
  });

  it("hasil percobaan catatan lama yang selesai belakangan tidak menimpa hasil baru", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    let notesCalls = 0;
    let resolveOldNotes!: (value: string) => void;
    let resolveNewNotes!: (value: string) => void;
    mocks.reveal.mockImplementation((_id, field) => {
      if (field === "password") return Promise.resolve("rahasia");
      notesCalls += 1;
      if (notesCalls === 1) {
        return Promise.reject(
          new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
        );
      }
      if (notesCalls === 2) {
        return new Promise<string>((resolve) => {
          resolveOldNotes = resolve;
        });
      }
      return new Promise<string>((resolve) => {
        resolveNewNotes = resolve;
      });
    });
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(mocks.reveal).toHaveBeenCalledTimes(3);

    await dispatchVisibility("hidden");
    await dispatchVisibility("visible");
    await user.click(screen.getByRole("button", { name: "Coba lagi" }));
    await waitFor(() => expect(mocks.reveal).toHaveBeenCalledTimes(5));

    await act(async () => {
      resolveNewNotes("catatan baru");
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan baru"),
    );

    await act(async () => {
      resolveOldNotes("catatan lama");
      await Promise.resolve();
    });
    expect(screen.getByTestId("input-notes")).toHaveValue("catatan baru");
  });

  it("mempertahankan U+FEFF di judul dan nama pengguna saat menyimpan", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue(META);
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "  \uFEFFBank\uFEFF  " },
    });
    fireEvent.change(screen.getByTestId("input-username"), {
      target: { value: " \uFEFFbudi\uFEFF " },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "login",
        tags: [],
        card: null,
        title: "\uFEFFBank\uFEFF",
        username: "\uFEFFbudi\uFEFF",
        password: "rahasia",
        notes: "",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("EntryForm URL, favorit, dan kekuatan sandi", () => {
  it("menyimpan URL yang di-trim dan status favorit", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue(META);
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fillValid();
    fireEvent.change(screen.getByTestId("input-url"), {
      target: { value: "  https://bank.contoh.id/masuk  " },
    });
    await user.click(screen.getByTestId("input-favorit"));
    expect(screen.getByTestId("input-favorit")).toBeChecked();
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "login",
        tags: [],
        card: null,
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
        url: "https://bank.contoh.id/masuk",
        favorite: true,
        totp: { action: "keep" },
      }),
    );
  });

  it("URL berkarakter kontrol menampilkan galat URL, aria-invalid, dan fokus ke URL", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fillValid();
    fireEvent.change(screen.getByTestId("input-url"), {
      target: { value: "https://contoh.id/\u0007" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    const url = screen.getByTestId("input-url");
    expect(url).toHaveFocus();
    expect(url).toHaveAttribute("aria-invalid", "true");
    expect(url).toHaveAccessibleDescription(URL_ERROR);
    expect(screen.getByRole("alert")).toHaveTextContent(URL_ERROR);
    expect(mocks.saveEntry).not.toHaveBeenCalled();

    fireEvent.change(url, { target: { value: "https://contoh.id" } });
    expect(url).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("meter kekuatan sandi mengikuti isi sandi dan diumumkan lewat aria-live", () => {
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByTestId("kekuatan-sandi")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    expect(screen.getByTestId("kekuatan-sandi")).toHaveAttribute(
      "data-score",
      "1",
    );
    expect(screen.getByTestId("kekuatan-sandi")).toHaveTextContent(
      "Kekuatan: Lemah",
    );
    expect(screen.getByText("Lemah").closest("[aria-live]")).toHaveAttribute(
      "aria-live",
      "polite",
    );

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "Rahasia1234!" },
    });
    expect(screen.getByTestId("kekuatan-sandi")).toHaveAttribute(
      "data-score",
      "3",
    );
    expect(screen.getByTestId("kekuatan-sandi")).toHaveTextContent(
      "Kekuatan: Kuat",
    );

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "" },
    });
    expect(screen.queryByTestId("kekuatan-sandi")).not.toBeInTheDocument();
  });

  it("mode ubah memuat URL dan favorit dari entri lalu menyimpan perubahannya", async () => {
    const user = userEvent.setup();
    const entry: EntryMeta = {
      ...META,
      url: "https://bank.contoh.id",
      favorite: true,
    };
    mocks.reveal.mockImplementation(async (_entryId, field) =>
      field === "password" ? "rahasia" : "",
    );
    mocks.saveEntry.mockResolvedValue(entry);
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(screen.getByTestId("input-url")).toHaveValue(
      "https://bank.contoh.id",
    );
    expect(screen.getByTestId("input-favorit")).toBeChecked();

    fireEvent.change(screen.getByTestId("input-url"), {
      target: { value: "https://bank.contoh.id/baru" },
    });
    await user.click(screen.getByTestId("input-favorit"));
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        kind: "login",
        tags: [],
        card: null,
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
        url: "https://bank.contoh.id/baru",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
  });
});

describe("buildEntryInput", () => {
  const base = {
    entry: null,
    kind: "login" as const,
    title: "  Bank  ",
    username: "  budi  ",
    password: "rahasia",
    notes: "catatan",
    url: "  https://contoh.id  ",
    favorite: true,
    totp: { action: "keep" } as const,
    tags: [" Kerja ", "kerja", "rumah"],
    card: { holder: "x", number: "1", expiry: "y", securityCode: "1" },
  };

  it("login membentuk input bersih dengan card null", () => {
    expect(buildEntryInput(base)).toEqual({
      id: null,
      kind: "login",
      title: "Bank",
      username: "budi",
      password: "rahasia",
      notes: "catatan",
      url: "https://contoh.id",
      favorite: true,
      totp: { action: "keep" },
      tags: ["Kerja", "rumah"],
      card: null,
    });
  });

  it("kartu mengosongkan field login dan menormalkan nomor", () => {
    expect(
      buildEntryInput({
        ...base,
        entry: { id: "e2" },
        kind: "card",
        totp: { action: "remove" },
        card: {
          holder: "  Budi  ",
          number: "4111 1111-1111 1111",
          expiry: " 01/30 ",
          securityCode: " 123 ",
        },
      }),
    ).toEqual({
      id: "e2",
      kind: "card",
      title: "Bank",
      username: "",
      password: "",
      notes: "catatan",
      url: "",
      favorite: true,
      totp: { action: "remove" },
      tags: ["Kerja", "rumah"],
      card: {
        holder: "Budi",
        number: "4111111111111111",
        expiry: "01/30",
        securityCode: "123",
      },
    });
  });

  it("catatan mengosongkan field login, totp, dan card", () => {
    expect(
      buildEntryInput({
        ...base,
        kind: "note",
        totp: { action: "remove" },
      }),
    ).toEqual({
      id: null,
      kind: "note",
      title: "Bank",
      username: "",
      password: "",
      notes: "catatan",
      url: "",
      favorite: true,
      totp: { action: "remove" },
      tags: ["Kerja", "rumah"],
      card: null,
    });
  });
});

describe("EntryForm jenis entri", () => {
  it("mode tambah menampilkan pemilih jenis dan menyimpan kartu", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue({
      ...META,
      id: "e2",
      kind: "card",
      title: "Kartu BCA",
    });
    const onSaved = vi.fn();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />);

    expect(screen.getByTestId("tombol-jenis-login")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("tombol-jenis-card")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.queryByTestId("input-card-holder")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-jenis-card"));
    expect(screen.getByTestId("tombol-jenis-card")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByTestId("input-username")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-password")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-url")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-totp-aktif")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Kartu BCA" },
    });
    fireEvent.change(screen.getByTestId("input-card-holder"), {
      target: { value: " Budi Santoso " },
    });
    fireEvent.change(screen.getByTestId("input-card-number"), {
      target: { value: "4111 1111-1111 1111" },
    });
    fireEvent.change(screen.getByTestId("input-card-expiry"), {
      target: { value: "01/30" },
    });
    fireEvent.change(screen.getByTestId("input-card-security"), {
      target: { value: "123" },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "catatan kartu" },
    });
    fireEvent.change(screen.getByTestId("input-tag"), {
      target: { value: "Kartu" },
    });
    await user.click(screen.getByTestId("tombol-tambah-tag"));
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "card",
        title: "Kartu BCA",
        username: "",
        password: "",
        notes: "catatan kartu",
        url: "",
        favorite: false,
        totp: { action: "remove" },
        tags: ["Kartu"],
        card: {
          holder: "Budi Santoso",
          number: "4111111111111111",
          expiry: "01/30",
          securityCode: "123",
        },
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("pilih Catatan hanya menampilkan catatan, tag, dan favorit lalu menyimpan", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue({
      ...META,
      id: "e3",
      kind: "note",
      title: "Catatan",
    });
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-jenis-note"));
    expect(screen.getByTestId("input-notes")).toBeInTheDocument();
    expect(screen.getByTestId("input-tag")).toBeInTheDocument();
    expect(screen.getByTestId("input-favorit")).toBeInTheDocument();
    expect(screen.queryByTestId("input-username")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-password")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-url")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-card-holder")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-totp-aktif")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Catatan" },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "  baris rahasia \n" },
    });
    fireEvent.change(screen.getByTestId("input-tag"), {
      target: { value: "Pribadi" },
    });
    fireEvent.keyDown(screen.getByTestId("input-tag"), { key: "Enter" });
    await user.click(screen.getByTestId("input-favorit"));
    expect(mocks.saveEntry).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        kind: "note",
        title: "Catatan",
        username: "",
        password: "",
        notes: "  baris rahasia \n",
        url: "",
        favorite: true,
        totp: { action: "remove" },
        tags: ["Pribadi"],
        card: null,
      }),
    );
  });

  it("validasi kartu menampilkan pesan galat dan memfokuskan field pertama", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-jenis-card"));
    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Kartu" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    const holder = screen.getByTestId("input-card-holder");
    expect(mocks.saveEntry).not.toHaveBeenCalled();
    expect(holder).toHaveAttribute("aria-invalid", "true");
    expect(holder).toHaveAttribute("aria-describedby", "galat-card-holder");
    expect(screen.getByText(CARD_HOLDER_ERROR)).toBeInTheDocument();
    expect(holder).toHaveFocus();
    expect(screen.getByText(CARD_NUMBER_ERROR)).toBeInTheDocument();
  });

  it("validasi catatan wajib berisi dan memfokuskan catatan", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-jenis-note"));
    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Catatan" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(mocks.saveEntry).not.toHaveBeenCalled();
    expect(
      screen.getByText("Catatan wajib diisi untuk entri catatan."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("input-notes")).toHaveFocus();
  });

  it("jenis entri tidak bisa diubah saat mengubah entri", async () => {
    mocks.reveal.mockResolvedValue("rahasia");
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("jenis-entri-tetap")).toHaveTextContent(
      "Login",
    );
    expect(screen.queryByTestId("tombol-jenis-login")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tombol-jenis-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tombol-jenis-note")).not.toBeInTheDocument();
  });
});

describe("EntryForm tag", () => {
  it("menambah lewat tombol dan Enter, menolak duplikat case-insensitive, menghapus chip", async () => {
    const user = userEvent.setup();
    useVault.setState({
      allEntries: [
        { ...META, id: "a", tags: ["Kerja", "Bank"] },
        { ...META, id: "b", tags: ["rumah", "kerja"] },
      ],
    });
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(screen.getByTestId("saran-tag-Bank")).toBeInTheDocument();
    expect(screen.getByTestId("saran-tag-Kerja")).toBeInTheDocument();
    expect(screen.getByTestId("saran-tag-rumah")).toBeInTheDocument();

    await user.click(screen.getByTestId("saran-tag-Kerja"));
    expect(screen.getByTestId("chip-tag-Kerja")).toBeInTheDocument();
    expect(screen.queryByTestId("saran-tag-Kerja")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-tag"), {
      target: { value: "  Hobi  " },
    });
    await user.click(screen.getByTestId("tombol-tambah-tag"));
    expect(screen.getByTestId("chip-tag-Hobi")).toHaveTextContent("Hobi");

    fireEvent.change(screen.getByTestId("input-tag"), {
      target: { value: "hobi" },
    });
    fireEvent.keyDown(screen.getByTestId("input-tag"), { key: "Enter" });
    expect(
      screen.getAllByTestId(/^chip-tag-/).map((chip) => chip.dataset.testid),
    ).toEqual(["chip-tag-Kerja", "chip-tag-Hobi"]);
    expect(mocks.saveEntry).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("hapus-tag-Hobi"));
    expect(screen.queryByTestId("chip-tag-Hobi")).not.toBeInTheDocument();
  });

  it("maksimal 10 tag dan tag invalid ditolak", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-tag"), {
      target: { value: "a".repeat(25) },
    });
    await user.click(screen.getByTestId("tombol-tambah-tag"));
    expect(screen.queryByTestId(/^chip-tag-/)).not.toBeInTheDocument();
    expect(screen.getByTestId("input-tag")).toHaveAttribute(
      "aria-describedby",
      "galat-tags",
    );
    expect(
      screen.getByText(
        "Tag maks. 10 buah; tiap tag 1–24 karakter tanpa karakter kontrol.",
      ),
    ).toBeInTheDocument();

    for (let index = 1; index <= 10; index += 1) {
      fireEvent.change(screen.getByTestId("input-tag"), {
        target: { value: `tag-${index}` },
      });
      await user.click(screen.getByTestId("tombol-tambah-tag"));
    }
    expect(screen.getAllByTestId(/^chip-tag-/)).toHaveLength(10);

    fireEvent.change(screen.getByTestId("input-tag"), {
      target: { value: "tag-11" },
    });
    await user.click(screen.getByTestId("tombol-tambah-tag"));
    expect(screen.queryByTestId("chip-tag-tag-11")).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^chip-tag-/)).toHaveLength(10);
    expect(screen.getByText("Maksimal 10 tag.")).toBeInTheDocument();
  });
});

describe("EntryForm tautan otpauth", () => {
  const LINK =
    "otpauth://totp/Bank:budi?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8&period=30";

  it("blur tautan otpauth mengisi rahasia, algoritma, dan digit lalu menyimpan", async () => {
    const user = userEvent.setup();
    mocks.parseOtpauth.mockResolvedValue({
      secret: "JBSWY3DPEHPK3PXP",
      algorithm: "SHA256",
      digits: 8,
      period: 30,
    });
    mocks.saveEntry.mockResolvedValue(META);
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("input-totp-aktif"));
    const secret = screen.getByTestId("input-totp-rahasia");
    fireEvent.change(secret, { target: { value: LINK } });
    fireEvent.blur(secret);

    await waitFor(() => expect(mocks.parseOtpauth).toHaveBeenCalledWith(LINK));
    await waitFor(() => expect(secret).toHaveValue("JBSWY3DPEHPK3PXP"));
    expect(screen.getByTestId("input-totp-algoritma")).toHaveValue("SHA256");
    expect(screen.getByTestId("input-totp-digit")).toHaveValue("8");

    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "login",
          totp: {
            action: "set",
            value: {
              secret: "JBSWY3DPEHPK3PXP",
              algorithm: "SHA256",
              digits: 8,
              period: 30,
            },
          },
        }),
      ),
    );
  });

  it("tautan otpauth invalid menampilkan pesan dan tidak memanggil saveEntry", async () => {
    const user = userEvent.setup();
    mocks.parseOtpauth.mockRejectedValue(
      new ApiError("INVALID_ENTRY", "Tautan otpauth:// tidak valid."),
    );
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("input-totp-aktif"));
    const secret = screen.getByTestId("input-totp-rahasia");
    fireEvent.change(secret, { target: { value: "otpauth://salah" } });
    fireEvent.blur(secret);

    expect(
      await screen.findByText("Tautan otpauth:// tidak valid."),
    ).toBeInTheDocument();
    expect(secret).toHaveAttribute("aria-invalid", "true");

    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() =>
      expect(mocks.parseOtpauth).toHaveBeenCalledTimes(2),
    );
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });

  it("parse otpauth saat menyimpan dipakai untuk nilai totp", async () => {
    const user = userEvent.setup();
    mocks.parseOtpauth.mockResolvedValue({
      secret: "JBSWY3DPEHPK3PXP",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
    });
    mocks.saveEntry.mockResolvedValue(META);
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("input-totp-aktif"));
    fireEvent.change(screen.getByTestId("input-totp-rahasia"), {
      target: { value: `  ${LINK}  ` },
    });
    fireEvent.submit(screen.getByTestId("tombol-simpan").closest("form")!);

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          totp: {
            action: "set",
            value: {
              secret: "JBSWY3DPEHPK3PXP",
              algorithm: "SHA1",
              digits: 6,
              period: 30,
            },
          },
        }),
      ),
    );
  });
});

describe("EntryForm validasi rahasia 2FA", () => {
  it("menolak rahasia 2FA bukan Base32 secara inline, menandai input, fokus, dan tidak menyimpan", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("input-totp-aktif"));
    const secret = screen.getByTestId("input-totp-rahasia");
    fireEvent.change(secret, { target: { value: "bukan base32!" } });
    await user.click(screen.getByTestId("tombol-simpan"));

    const inline = await screen.findByText(
      "Rahasia 2FA harus Base32 yang valid sepanjang 10–80 byte setelah didekode.",
    );
    expect(inline.closest("p")).toHaveAttribute("id", "galat-totp");
    expect(secret).toHaveAttribute("aria-invalid", "true");
    expect(secret).toHaveAttribute("aria-describedby", "galat-totp");
    expect(secret).toHaveFocus();
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });

  it("menampilkan galat server 2FA inline di field rahasia, bukan banner umum", async () => {
    const user = userEvent.setup();
    const pesan =
      "Rahasia 2FA harus Base32 yang valid sepanjang 10–80 byte setelah didekode.";
    mocks.saveEntry.mockRejectedValue(new ApiError("INVALID_ENTRY", pesan));
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("input-totp-aktif"));
    const secret = screen.getByTestId("input-totp-rahasia");
    fireEvent.change(secret, { target: { value: "JBSWY3DPEHPK3PXP" } });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(1));
    const inline = await screen.findByText(pesan);
    expect(inline.closest("p")).toHaveAttribute("id", "galat-totp");
    expect(secret).toHaveAttribute("aria-invalid", "true");
    expect(secret).toHaveAttribute("aria-describedby", "galat-totp");
    expect(secret).toHaveFocus();
    expect(screen.getAllByText(pesan)).toHaveLength(1);
  });
});

describe("EntryForm mode ubah kartu dan catatan", () => {
  it("entri kartu memuat empat field kartu lalu catatan dan menyimpan", async () => {
    const user = userEvent.setup();
    const cardEntry: EntryMeta = {
      ...META,
      id: "e2",
      kind: "card",
      title: "Kartu BCA",
      username: "",
      url: "",
      tags: ["bank"],
      hasNotes: true,
    };
    const values: Record<string, string> = {
      cardHolder: "Budi Santoso",
      cardNumber: "4111111111111111",
      cardExpiry: "01/30",
      cardSecurityCode: "123",
      notes: "catatan kartu",
    };
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(values[field]),
    );
    mocks.saveEntry.mockResolvedValue({ ...cardEntry, title: "Kartu Baru" });
    render(<EntryForm entry={cardEntry} onClose={vi.fn()} onSaved={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-card-holder")).toHaveValue(
        "Budi Santoso",
      ),
    );
    expect(screen.getByTestId("input-card-number")).toHaveValue(
      "4111111111111111",
    );
    expect(screen.getByTestId("input-card-expiry")).toHaveValue("01/30");
    expect(screen.getByTestId("input-card-security")).toHaveValue("123");
    expect(screen.getByTestId("input-notes")).toHaveValue("catatan kartu");
    expect(mocks.reveal.mock.calls).toEqual([
      ["e2", "cardHolder"],
      ["e2", "cardNumber"],
      ["e2", "cardExpiry"],
      ["e2", "cardSecurityCode"],
      ["e2", "notes"],
    ]);
    expect(screen.getByTestId("jenis-entri-tetap")).toHaveTextContent("Kartu");
    expect(screen.getByTestId("chip-tag-bank")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Kartu Baru" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e2",
        kind: "card",
        title: "Kartu Baru",
        username: "",
        password: "",
        notes: "catatan kartu",
        url: "",
        favorite: false,
        totp: { action: "remove" },
        tags: ["bank"],
        card: {
          holder: "Budi Santoso",
          number: "4111111111111111",
          expiry: "01/30",
          securityCode: "123",
        },
      }),
    );
  });

  it("VERIFICATION_REQUIRED saat kartu memunculkan VerifySheet lalu melanjutkan urutan", async () => {
    const user = userEvent.setup();
    const cardEntry: EntryMeta = {
      ...META,
      id: "e2",
      kind: "card",
      username: "",
      hasNotes: true,
    };
    const values: Record<string, string> = {
      cardHolder: "Budi",
      cardNumber: "4111111111111111",
      cardExpiry: "01/30",
      cardSecurityCode: "123",
      notes: "catatan",
    };
    let attempts = 0;
    mocks.reveal.mockImplementation((_id, field) => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(
          new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
        );
      }
      return Promise.resolve(values[field]);
    });
    render(<EntryForm entry={cardEntry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(screen.getByTestId("input-card-holder")).toHaveValue("Budi"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan"),
    );
    expect(screen.getByTestId("input-card-number")).toHaveValue(
      "4111111111111111",
    );
    expect(screen.getByTestId("input-card-expiry")).toHaveValue("01/30");
    expect(screen.getByTestId("input-card-security")).toHaveValue("123");
  });

  it("entri catatan memuat catatan lewat reveal", async () => {
    const noteEntry: EntryMeta = {
      ...META,
      id: "e3",
      kind: "note",
      title: "Catatan",
      username: "",
      hasNotes: true,
    };
    mocks.reveal.mockResolvedValue("isi catatan");
    render(<EntryForm entry={noteEntry} onClose={vi.fn()} onSaved={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("isi catatan"),
    );
    expect(mocks.reveal).toHaveBeenCalledWith("e3", "notes");
    expect(screen.queryByTestId("input-password")).not.toBeInTheDocument();
  });

  it("LOCKED saat memuat kartu memanggil handleLocked", async () => {
    const cardEntry: EntryMeta = {
      ...META,
      id: "e2",
      kind: "card",
      username: "",
      hasNotes: false,
    };
    mocks.reveal.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<EntryForm entry={cardEntry} onClose={vi.fn()} onSaved={vi.fn()} />);

    await waitFor(() =>
      expect(useVault.getState().phase).toBe("locked"),
    );
  });
});
