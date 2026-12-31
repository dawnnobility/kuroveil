import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { SyncJoinForm } from "./SyncJoinForm";

afterEach(() => {
  cleanup();
  usePrefs.setState(defaultPrefs());
});

describe("SyncJoinForm", () => {
  it("menolak kode kosong atau hanya spasi sebelum memanggil onJoin", async () => {
    const onJoin = vi.fn();
    const user = userEvent.setup();
    render(
      <SyncJoinForm busy={false} error={null} onJoin={onJoin} onCancel={vi.fn()} />,
    );

    await user.click(screen.getByTestId("tombol-gabung-kode"));
    expect(onJoin).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Kode Penghubung wajib diisi.",
    );

    fireEvent.change(screen.getByTestId("input-kode-penghubung"), {
      target: { value: "   \n\t " },
    });
    await user.click(screen.getByTestId("tombol-gabung-kode"));
    expect(onJoin).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Kode Penghubung wajib diisi.",
    );
  });

  it("membersihkan spasi dan baris baru lalu memanggil onJoin serta mengosongkan input", async () => {
    const onJoin = vi.fn();
    const user = userEvent.setup();
    render(
      <SyncJoinForm busy={false} error={null} onJoin={onJoin} onCancel={vi.fn()} />,
    );

    const input = screen.getByTestId("input-kode-penghubung");
    fireEvent.change(input, {
      target: { value: "  KV1.abc123\n.def456  " },
    });
    await user.click(screen.getByTestId("tombol-gabung-kode"));

    expect(onJoin).toHaveBeenCalledTimes(1);
    expect(onJoin).toHaveBeenCalledWith("KV1.abc123.def456");
    expect(input).toHaveValue("");
  });

  it("menampilkan galat SYNC_CODE_INVALID sebagai pesan bahasa Indonesia yang diterjemahkan", () => {
    const { rerender } = render(
      <SyncJoinForm
        busy={false}
        error="SYNC_CODE_INVALID"
        onJoin={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Kode Penghubung tidak valid.",
    );

    usePrefs.setState({ language: "en" });
    rerender(
      <SyncJoinForm
        busy={false}
        error="SYNC_CODE_INVALID"
        onJoin={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Connect Code is not valid.",
    );
  });

  it("meneruskan pesan galat yang sudah diterjemahkan dan memanggil onCancel", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(
      <SyncJoinForm
        busy={false}
        error="Kode Penghubung sudah tidak berlaku di cloud."
        onJoin={vi.fn()}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Kode Penghubung sudah tidak berlaku di cloud.",
    );

    await user.click(screen.getByTestId("tombol-batal-kode"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("menonaktifkan input dan tombol saat sibuk", () => {
    render(
      <SyncJoinForm busy error={null} onJoin={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(screen.getByTestId("input-kode-penghubung")).toBeDisabled();
    expect(screen.getByTestId("tombol-gabung-kode")).toBeDisabled();
    expect(screen.getByTestId("tombol-batal-kode")).toBeDisabled();
  });
});
