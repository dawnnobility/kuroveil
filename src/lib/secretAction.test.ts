import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import {
  attemptSecretAction,
  type AttemptResult,
} from "./secretAction";

function expectFailure<T>(result: AttemptResult<T>): ApiError {
  if (result.ok) {
    throw new Error("aksi seharusnya gagal");
  }
  if (result.verificationRequired) {
    throw new Error("verifikasi tidak diharapkan pada kasus ini");
  }
  return result.error;
}

describe("attemptSecretAction", () => {
  it("mengembalikan ok dengan nilai saat aksi sukses", async () => {
    const action = vi.fn(async () => "rahasia");
    const result = await attemptSecretAction(action);

    expect(result).toEqual({ ok: true, value: "rahasia" });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("mengembalikan verificationRequired untuk ApiError VERIFICATION_REQUIRED", async () => {
    const action = vi.fn(async () => {
      throw new ApiError(
        "VERIFICATION_REQUIRED",
        "Verifikasi sidik jari diperlukan.",
      );
    });

    const result = await attemptSecretAction(action);

    expect(result).toEqual({ ok: false, verificationRequired: true });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("menormalkan objek galat non-Error berkode VERIFICATION_REQUIRED", async () => {
    const result = await attemptSecretAction(async () => {
      throw {
        code: "VERIFICATION_REQUIRED",
        message: "Verifikasi sidik jari diperlukan.",
      };
    });

    expect(result).toEqual({ ok: false, verificationRequired: true });
  });

  it("mengembalikan ApiError ternormalisasi untuk ApiError lain", async () => {
    const result = await attemptSecretAction(async () => {
      throw new ApiError("INVALID_ENTRY", "Judul wajib diisi.");
    });

    const error = expectFailure(result);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("INVALID_ENTRY");
    expect(error.message).toBe("Judul wajib diisi.");
  });

  it("menormalkan objek galat biasa dengan kode dikenal", async () => {
    const result = await attemptSecretAction(async () => {
      throw { code: "LOCKED", message: "Brankas terkunci." };
    });

    const error = expectFailure(result);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("LOCKED");
    expect(error.message).toBe("Brankas terkunci.");
  });

  it("menormalkan Error biasa menjadi kode UNKNOWN dengan pesannya", async () => {
    const result = await attemptSecretAction(async () => {
      throw new Error("jaringan putus");
    });

    const error = expectFailure(result);
    expect(error.code).toBe("UNKNOWN");
    expect(error.message).toBe("jaringan putus");
  });

  it("menormalkan nilai tak dikenal menjadi pesan generik", async () => {
    const result = await attemptSecretAction(async () => {
      throw 42;
    });

    const error = expectFailure(result);
    expect(error.code).toBe("UNKNOWN");
    expect(error.message).toBe("Terjadi kesalahan internal.");
  });
});
