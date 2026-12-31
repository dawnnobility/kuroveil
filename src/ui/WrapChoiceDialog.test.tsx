import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { WrapChoiceDialog } from "./WrapChoiceDialog";

afterEach(() => {
  cleanup();
  usePrefs.setState(defaultPrefs());
});

describe("WrapChoiceDialog", () => {
  it("menjelaskan isi sudah digabung dan memilih pembungkus lokal atau cloud", async () => {
    const onChoose = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(
      <WrapChoiceDialog
        localWrapHash="hash-lokal-123456"
        cloudWrapHash="hash-cloud-654321"
        busy={false}
        onChoose={onChoose}
        onCancel={onCancel}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Pilih kata sandi induk" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/sudah digabung/i)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Pakai kata sandi induk di perangkat ini",
      }),
    );
    expect(onChoose).toHaveBeenLastCalledWith("local");

    await user.click(
      screen.getByRole("button", {
        name: "Gunakan kata sandi induk dari cloud",
      }),
    );
    expect(onChoose).toHaveBeenLastCalledWith("cloud");

    await user.click(screen.getByRole("button", { name: "Batal" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("menonaktifkan pilihan saat sibuk dan menutup lewat Escape", async () => {
    const onChoose = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <WrapChoiceDialog busy={false} onChoose={onChoose} onCancel={onCancel} />,
    );

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <WrapChoiceDialog busy onChoose={onChoose} onCancel={onCancel} />,
    );
    expect(
      screen.getByRole("button", {
        name: "Pakai kata sandi induk di perangkat ini",
      }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", {
        name: "Gunakan kata sandi induk dari cloud",
      }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Batal" })).toBeDisabled();

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("memakai teks bahasa Inggris saat bahasa Inggris dipilih", () => {
    usePrefs.setState({ language: "en" });
    render(
      <WrapChoiceDialog busy={false} onChoose={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(
      screen.getByRole("heading", { name: "Choose master password" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Use master password on this device",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Use master password from cloud",
      }),
    ).toBeInTheDocument();
  });
});
