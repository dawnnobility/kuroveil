import { normalizeError, type ApiError } from "./api";

export type AttemptResult<T> =
  | { ok: true; value: T }
  | { ok: false; verificationRequired: true }
  | { ok: false; verificationRequired: false; error: ApiError };

export async function attemptSecretAction<T>(
  action: () => Promise<T>,
): Promise<AttemptResult<T>> {
  try {
    const value = await action();
    return { ok: true, value };
  } catch (err) {
    const normalized = normalizeError(err);
    if (normalized.code === "VERIFICATION_REQUIRED") {
      return { ok: false, verificationRequired: true };
    }
    return { ok: false, verificationRequired: false, error: normalized };
  }
}
