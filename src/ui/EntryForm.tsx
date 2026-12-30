import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Check,
  CircleAlert,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Link2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  SquarePen,
  Star,
  StickyNote,
  Tag,
  UserRound,
  Wand2,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { api, normalizeError, type ApiError } from "../lib/api";
import { useBackButton } from "../lib/backButton";
import {
  DEFAULT_TOTP_ALGORITHM,
  DEFAULT_TOTP_DIGITS,
  TAG_MAX_CHARS,
  TAG_MAX_COUNT,
  TOTP_ALGORITHMS,
  TOTP_DIGITS,
  TOTP_PERIOD_SECONDS,
} from "../lib/constants";
import { translate } from "../lib/i18n";
import {
  passwordStrength,
  type StrengthScore,
} from "../lib/passwordStrength";
import { attemptSecretAction } from "../lib/secretAction";
import { uniqueTags } from "../lib/tags";
import type {
  CardFields,
  EntryInput,
  EntryKind,
  EntryMeta,
  TotpAlgorithm,
  TotpChange,
  TotpDigits,
  TotpInput,
} from "../lib/types";
import { useI18n } from "../lib/useI18n";
import {
  cleanTags,
  digitsOnly,
  isValidTotpSecret,
  trimWhitespace,
  validateEntryInput,
  type EntryFieldErrors,
} from "../lib/validation";
import { useMotionReduced } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { GeneratorPanel } from "./GeneratorPanel";
import { VerifySheet } from "./VerifySheet";

const SHEET_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const PASSWORD_LOAD_CANCELLED =
  "Verifikasi dibatalkan. Kata sandi entri belum dimuat.";
const NOTES_LOAD_CANCELLED =
  "Verifikasi dibatalkan. Catatan entri belum dimuat.";
const HIDDEN_LOAD_CANCELLED =
  "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.";
const CONTROL_CHAR = /[\u0000-\u001F\u007F-\u009F]/;
const ENTRY_KINDS: EntryKind[] = ["login", "card", "note"];

type FieldName = keyof EntryFieldErrors;

const FIELD_ORDER: FieldName[] = [
  "title",
  "username",
  "password",
  "url",
  "cardHolder",
  "cardNumber",
  "cardExpiry",
  "cardSecurityCode",
  "notes",
  "tags",
];

const ERROR_IDS: Record<FieldName, string> = {
  title: "galat-judul",
  username: "galat-username",
  password: "galat-password",
  url: "galat-url",
  cardHolder: "galat-card-holder",
  cardNumber: "galat-card-number",
  cardExpiry: "galat-card-expiry",
  cardSecurityCode: "galat-card-security",
  notes: "galat-notes",
  tags: "galat-tags",
};

function emptyCard(): CardFields {
  return { holder: "", number: "", expiry: "", securityCode: "" };
}

const STRENGTH_BAR: Record<StrengthScore, string> = {
  0: "bg-kv-steel",
  1: "bg-kv-alert",
  2: "bg-kv-fog",
  3: "bg-kv-amber",
  4: "bg-kv-amber",
};

export interface EntryFormProps {
  entry: EntryMeta | null;
  onClose(): void;
  onSaved(meta: EntryMeta): void;
}

export interface BuildEntryInputParams {
  entry: Pick<EntryMeta, "id"> | null;
  kind: EntryKind;
  title: string;
  username: string;
  password: string;
  notes: string;
  url: string;
  favorite: boolean;
  totp: TotpChange;
  tags: readonly string[];
  card: CardFields;
}

export function buildEntryInput(values: BuildEntryInputParams): EntryInput {
  const base = {
    id: values.entry?.id ?? null,
    title: trimWhitespace(values.title),
    favorite: values.favorite,
    notes: values.notes,
    tags: cleanTags(values.tags),
  };
  if (values.kind === "card") {
    return {
      ...base,
      kind: "card",
      username: "",
      password: "",
      url: "",
      totp: { action: "remove" },
      card: {
        holder: trimWhitespace(values.card.holder),
        number: digitsOnly(values.card.number),
        expiry: trimWhitespace(values.card.expiry),
        securityCode: trimWhitespace(values.card.securityCode),
      },
    };
  }
  if (values.kind === "note") {
    return {
      ...base,
      kind: "note",
      username: "",
      password: "",
      url: "",
      totp: { action: "remove" },
      card: null,
    };
  }
  return {
    ...base,
    kind: "login",
    username: trimWhitespace(values.username),
    password: values.password,
    url: trimWhitespace(values.url),
    totp: values.totp,
    card: null,
  };
}

type TotpChoice = "keep" | "remove" | "set";

const TOTP_CHOICES: TotpChoice[] = ["keep", "set", "remove"];

export function EntryForm({ entry, onClose, onSaved }: EntryFormProps) {
  const { language, t } = useI18n();
  const reducedMotion = useMotionReduced();
  const handleLocked = useVault((state) => state.handleLocked);
  const allEntries = useVault((state) => state.allEntries);

  const [kind, setKind] = useState<EntryKind>(entry?.kind ?? "login");
  const [title, setTitle] = useState(entry ? entry.title : "");
  const [username, setUsername] = useState(entry ? entry.username : "");
  const [password, setPassword] = useState("");
  const [url, setUrl] = useState(entry ? entry.url : "");
  const [favorite, setFavorite] = useState(entry ? entry.favorite : false);
  const [notes, setNotes] = useState("");
  const [card, setCard] = useState<CardFields>(emptyCard);
  const [tags, setTags] = useState<string[]>(() =>
    entry ? [...entry.tags] : [],
  );
  const [tagInput, setTagInput] = useState("");
  const [tagError, setTagError] = useState<string | null>(null);
  const [totpChoice, setTotpChoice] = useState<TotpChoice>("keep");
  const [totpSecret, setTotpSecret] = useState("");
  const [totpAlgorithm, setTotpAlgorithm] = useState<TotpAlgorithm>(
    DEFAULT_TOTP_ALGORITHM,
  );
  const [totpDigits, setTotpDigits] = useState<TotpDigits>(DEFAULT_TOTP_DIGITS);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [loading, setLoading] = useState(entry !== null);
  const [passwordLoadError, setPasswordLoadError] = useState<string | null>(
    null,
  );
  const [notesLoadError, setNotesLoadError] = useState<string | null>(null);
  const [notesLoading, setNotesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<EntryFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);

  const titleFieldId = useId();
  const usernameFieldId = useId();
  const passwordFieldId = useId();
  const urlFieldId = useId();
  const notesFieldId = useId();
  const cardHolderId = useId();
  const cardNumberId = useId();
  const cardExpiryId = useId();
  const cardSecurityId = useId();
  const tagInputId = useId();
  const totpSecretId = useId();
  const totpAlgorithmId = useId();
  const totpDigitsId = useId();
  const dialogTitleId = useId();
  const totpErrorId = "galat-totp";

  const titleRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const cardHolderRef = useRef<HTMLInputElement>(null);
  const cardNumberRef = useRef<HTMLInputElement>(null);
  const cardExpiryRef = useRef<HTMLInputElement>(null);
  const cardSecurityRef = useRef<HTMLInputElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const totpSecretRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const submitErrorRef = useRef<HTMLParagraphElement>(null);
  const retryPasswordRef = useRef<HTMLButtonElement>(null);
  const retryNotesRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const pendingCancelRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const notesLoadingRef = useRef(false);
  const generationRef = useRef(0);

  useBackButton(() => {
    if (verifyOpen || saving || loading || notesLoading) return;
    onClose();
  });

  function isCurrent(generation: number) {
    return mountedRef.current && generationRef.current === generation;
  }

  useEffect(() => {
    mountedRef.current = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      previousFocusRef.current = active;
    }
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      pendingActionRef.current = null;
      pendingCancelRef.current = null;
      const previous = previousFocusRef.current;
      if (previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  useEffect(() => {
    if (entry === null) {
      titleRef.current?.focus();
    }
  }, [entry]);

  useEffect(() => {
    if (submitError === null) return;
    submitErrorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [submitError]);

  useEffect(() => {
    if (loading || document.visibilityState === "hidden") return;
    if (passwordLoadError !== null) {
      retryPasswordRef.current?.focus();
      return;
    }
    if (notesLoadError !== null) {
      retryNotesRef.current?.focus();
      return;
    }
    if (entry !== null) {
      saveRef.current?.focus();
    }
  }, [entry, loading, passwordLoadError, notesLoadError]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (verifyOpen || saving || loading || notesLoading) return;
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [verifyOpen, saving, loading, notesLoading, onClose]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState !== "hidden") return;
      generationRef.current += 1;
      pendingActionRef.current = null;
      pendingCancelRef.current = null;
      setVerifyOpen(false);
      savingRef.current = false;
      setSaving(false);
      setLoading(false);
      notesLoadingRef.current = false;
      setNotesLoading(false);
      setPassword("");
      setNotes("");
      setCard(emptyCard());
      setTotpChoice("keep");
      setTotpSecret("");
      setTotpAlgorithm(DEFAULT_TOTP_ALGORITHM);
      setTotpDigits(DEFAULT_TOTP_DIGITS);
      setTotpError(null);
      setShowPassword(false);
      setGeneratorOpen(false);
      setSubmitError(null);
      if (entry !== null) {
        setPasswordLoadError(HIDDEN_LOAD_CANCELLED);
        setNotesLoadError(null);
      } else {
        setPasswordLoadError(null);
        setNotesLoadError(null);
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [entry]);

  function handleLockedOrAlert(error: ApiError, onOther: (message: string) => void) {
    if (error.code === "LOCKED") {
      handleLocked();
      return;
    }
    onOther(error.message);
  }

  function requestVerify(action: () => void, onCancel?: () => void) {
    pendingActionRef.current = action;
    pendingCancelRef.current = onCancel ?? null;
    setVerifyOpen(true);
  }

  function handleVerifyClose() {
    const onCancel = pendingCancelRef.current;
    pendingActionRef.current = null;
    pendingCancelRef.current = null;
    setVerifyOpen(false);
    if (onCancel) {
      onCancel();
    }
  }

  function handleVerified() {
    if (!mountedRef.current) return;
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    pendingCancelRef.current = null;
    setVerifyOpen(false);
    if (action) {
      action();
    }
  }

  function handleClose() {
    if (verifyOpen || saving) return;
    onClose();
  }

  async function loadNotes(current: EntryMeta, generation: number) {
    notesLoadingRef.current = true;
    setNotesLoading(true);
    const result = await attemptSecretAction(() =>
      api.reveal(current.id, "notes"),
    );
    if (!isCurrent(generation)) return;
    if (result.ok) {
      notesLoadingRef.current = false;
      setNotes(result.value);
      setNotesLoadError(null);
      setNotesLoading(false);
      setLoading(false);
      return;
    }
    if (result.verificationRequired) {
      requestVerify(
        () => {
          if (isCurrent(generation)) {
            void loadNotes(current, generation);
          }
        },
        () => {
          if (!isCurrent(generation)) return;
          notesLoadingRef.current = false;
          setNotesLoading(false);
          setLoading(false);
          setNotesLoadError(NOTES_LOAD_CANCELLED);
        },
      );
      return;
    }
    notesLoadingRef.current = false;
    handleLockedOrAlert(result.error, (message) => {
      setNotesLoading(false);
      setLoading(false);
      setNotesLoadError(message);
    });
  }

  async function loadPassword(current: EntryMeta, generation: number) {
    const result = await attemptSecretAction(() =>
      api.reveal(current.id, "password"),
    );
    if (!isCurrent(generation)) return;
    if (result.ok) {
      setPassword(result.value);
      setPasswordLoadError(null);
      if (current.hasNotes) {
        await loadNotes(current, generation);
      } else {
        setLoading(false);
      }
      return;
    }
    if (result.verificationRequired) {
      requestVerify(
        () => {
          if (isCurrent(generation)) {
            void loadPassword(current, generation);
          }
        },
        () => {
          if (!isCurrent(generation)) return;
          setLoading(false);
          setPasswordLoadError(PASSWORD_LOAD_CANCELLED);
        },
      );
      return;
    }
    handleLockedOrAlert(result.error, (message) => {
      setLoading(false);
      setPasswordLoadError(message);
    });
  }

  async function loadCard(current: EntryMeta, generation: number) {
    const steps: {
      field: "cardHolder" | "cardNumber" | "cardExpiry" | "cardSecurityCode";
      key: keyof CardFields;
    }[] = [
      { field: "cardHolder", key: "holder" },
      { field: "cardNumber", key: "number" },
      { field: "cardExpiry", key: "expiry" },
      { field: "cardSecurityCode", key: "securityCode" },
    ];
    for (const step of steps) {
      const result = await attemptSecretAction(() =>
        api.reveal(current.id, step.field),
      );
      if (!isCurrent(generation)) return;
      if (result.ok) {
        const value = result.value;
        setCard((prev) => ({ ...prev, [step.key]: value }));
        continue;
      }
      if (result.verificationRequired) {
        requestVerify(
          () => {
            if (isCurrent(generation)) {
              void loadCard(current, generation);
            }
          },
          () => {
            if (!isCurrent(generation)) return;
            setLoading(false);
            setPasswordLoadError(PASSWORD_LOAD_CANCELLED);
          },
        );
        return;
      }
      handleLockedOrAlert(result.error, (message) => {
        setLoading(false);
        setPasswordLoadError(message);
      });
      return;
    }
    setPasswordLoadError(null);
    if (current.hasNotes) {
      await loadNotes(current, generation);
    } else {
      setLoading(false);
    }
  }

  async function loadNote(current: EntryMeta, generation: number) {
    const result = await attemptSecretAction(() =>
      api.reveal(current.id, "notes"),
    );
    if (!isCurrent(generation)) return;
    if (result.ok) {
      setNotes(result.value);
      setNotesLoadError(null);
      setLoading(false);
      return;
    }
    if (result.verificationRequired) {
      requestVerify(
        () => {
          if (isCurrent(generation)) {
            void loadNote(current, generation);
          }
        },
        () => {
          if (!isCurrent(generation)) return;
          setLoading(false);
          setPasswordLoadError(NOTES_LOAD_CANCELLED);
        },
      );
      return;
    }
    handleLockedOrAlert(result.error, (message) => {
      setLoading(false);
      setPasswordLoadError(message);
    });
  }

  function retryPasswordLoad() {
    if (entry === null || loading) return;
    generationRef.current += 1;
    const generation = generationRef.current;
    setPasswordLoadError(null);
    setNotesLoadError(null);
    notesLoadingRef.current = false;
    setNotesLoading(false);
    setLoading(true);
    if (entry.kind === "card") {
      void loadCard(entry, generation);
    } else if (entry.kind === "note") {
      void loadNote(entry, generation);
    } else {
      void loadPassword(entry, generation);
    }
  }

  function retryNotesLoad() {
    if (entry === null || notesLoadingRef.current) return;
    generationRef.current += 1;
    const generation = generationRef.current;
    setNotesLoadError(null);
    void loadNotes(entry, generation);
  }

  useEffect(() => {
    if (entry === null) return;
    generationRef.current += 1;
    const generation = generationRef.current;
    setKind(entry.kind);
    setTitle(entry.title);
    setUsername(entry.username);
    setUrl(entry.url);
    setFavorite(entry.favorite);
    setPassword("");
    setNotes("");
    setCard(emptyCard());
    setTags([...entry.tags]);
    setTagInput("");
    setTagError(null);
    setTotpChoice("keep");
    setTotpSecret("");
    setTotpAlgorithm(DEFAULT_TOTP_ALGORITHM);
    setTotpDigits(DEFAULT_TOTP_DIGITS);
    setTotpError(null);
    setPasswordLoadError(null);
    setNotesLoadError(null);
    setNotesLoading(false);
    setLoading(true);
    if (entry.kind === "card") {
      void loadCard(entry, generation);
    } else if (entry.kind === "note") {
      void loadNote(entry, generation);
    } else {
      void loadPassword(entry, generation);
    }
    // Muat saat entri berubah; percobaan ulang memakai aksi tertunda atau tombol Coba lagi.
  }, [entry]);

  function focusField(field: FieldName) {
    if (field === "title") titleRef.current?.focus();
    else if (field === "username") usernameRef.current?.focus();
    else if (field === "password") passwordRef.current?.focus();
    else if (field === "url") urlRef.current?.focus();
    else if (field === "cardHolder") cardHolderRef.current?.focus();
    else if (field === "cardNumber") cardNumberRef.current?.focus();
    else if (field === "cardExpiry") cardExpiryRef.current?.focus();
    else if (field === "cardSecurityCode") cardSecurityRef.current?.focus();
    else if (field === "tags") tagInputRef.current?.focus();
    else notesRef.current?.focus();
  }

  function clearFieldError(field: FieldName) {
    setErrors((prev) => {
      if (prev[field] === undefined) return prev;
      return { ...prev, [field]: undefined };
    });
  }

  async function parseOtpauthValue(raw: string): Promise<TotpInput | null> {
    try {
      const parsed = await api.parseOtpauth(raw);
      if (!mountedRef.current) return null;
      setTotpSecret(parsed.secret);
      setTotpAlgorithm(parsed.algorithm);
      setTotpDigits(parsed.digits);
      setTotpError(null);
      return parsed;
    } catch (err) {
      if (!mountedRef.current) return null;
      const normalized = normalizeError(err);
      if (normalized.code === "LOCKED") {
        handleLocked();
        return null;
      }
      setTotpError(normalized.message);
      return null;
    }
  }

  async function handleTotpBlur() {
    if (kind !== "login" || totpChoice !== "set") return;
    const raw = trimWhitespace(totpSecret);
    if (!raw.toLowerCase().startsWith("otpauth://")) return;
    await parseOtpauthValue(raw);
  }

  function selectKind(next: EntryKind) {
    if (entry !== null || next === kind) return;
    setKind(next);
    setErrors({});
    setSubmitError(null);
    setTotpError(null);
    setTagError(null);
    setGeneratorOpen(false);
  }

  function addTag(raw: string) {
    const tag = trimWhitespace(raw);
    if (tag === "") {
      setTagInput("");
      return;
    }
    const length = [...tag].length;
    if (length > TAG_MAX_CHARS || CONTROL_CHAR.test(tag)) {
      setTagError(t.errors.tag);
      return;
    }
    const key = tag.toLowerCase();
    if (tags.some((existing) => existing.toLowerCase() === key)) {
      setTagInput("");
      return;
    }
    if (tags.length >= TAG_MAX_COUNT) {
      setTagError(t.tags.limit(TAG_MAX_COUNT));
      return;
    }
    setTags((prev) => [...prev, tag]);
    setTagInput("");
    setTagError(null);
    clearFieldError("tags");
  }

  function removeTag(tag: string) {
    const key = tag.toLowerCase();
    setTags((prev) =>
      prev.filter((item) => item.toLowerCase() !== key),
    );
    setTagError(null);
    clearFieldError("tags");
  }

  function updateCardField(field: keyof CardFields, value: string) {
    setCard((prev) => ({ ...prev, [field]: value }));
    const errorField: Record<keyof CardFields, FieldName> = {
      holder: "cardHolder",
      number: "cardNumber",
      expiry: "cardExpiry",
      securityCode: "cardSecurityCode",
    };
    clearFieldError(errorField[field]);
  }

  async function runSave(input: EntryInput, generation: number) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSubmitError(null);
    const result = await attemptSecretAction(() => api.saveEntry(input));
    if (!isCurrent(generation)) {
      savingRef.current = false;
      return;
    }
    if (result.ok) {
      savingRef.current = false;
      setSaving(false);
      onSaved(result.value);
      return;
    }
    savingRef.current = false;
    setSaving(false);
    if (result.verificationRequired) {
      requestVerify(() => {
        if (isCurrent(generation)) {
          void runSave(input, generation);
        }
      });
      return;
    }
    if (result.error.code === "LOCKED") {
      handleLocked();
      return;
    }
    if (
      result.error.code === "INVALID_ENTRY" &&
      result.error.message.includes("2FA") &&
      kind === "login" &&
      totpChoice === "set"
    ) {
      setTotpError(result.error.message);
      totpSecretRef.current?.focus();
      return;
    }
    setSubmitError(result.error.message);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      savingRef.current ||
      loading ||
      notesLoading ||
      passwordLoadError !== null ||
      notesLoadError !== null
    ) {
      return;
    }
    setSubmitError(null);
    const nextErrors = validateEntryInput(
      { kind, title, username, password, notes, url, tags, card },
      language,
    );
    setErrors(nextErrors);
    const firstInvalid = FIELD_ORDER.find((field) => nextErrors[field]);
    if (firstInvalid) {
      focusField(firstInvalid);
      return;
    }
    let totp: TotpChange =
      totpChoice === "remove"
        ? { action: "remove" }
        : { action: "keep" };
    if (kind === "login" && totpChoice === "set") {
      let secret = trimWhitespace(totpSecret);
      let algorithm = totpAlgorithm;
      let digits = totpDigits;
      if (secret.toLowerCase().startsWith("otpauth://")) {
        const parsed = await parseOtpauthValue(secret);
        if (parsed === null) return;
        secret = parsed.secret;
        algorithm = parsed.algorithm;
        digits = parsed.digits;
      }
      if (secret === "") {
        setTotpError(t.errors.totpSecretRequired);
        totpSecretRef.current?.focus();
        return;
      }
      if (!isValidTotpSecret(secret)) {
        setTotpError(t.errors.totpSecretInvalid);
        totpSecretRef.current?.focus();
        return;
      }
      setTotpError(null);
      totp = {
        action: "set",
        value: { secret, algorithm, digits, period: TOTP_PERIOD_SECONDS },
      };
    } else {
      setTotpError(null);
    }
    const input = buildEntryInput({
      entry,
      kind,
      title,
      username,
      password,
      notes,
      url,
      favorite,
      totp,
      tags,
      card,
    });
    await runSave(input, generationRef.current);
  }

  function errorId(field: FieldName) {
    return errors[field] ? ERROR_IDS[field] : undefined;
  }

  function invalid(field: FieldName) {
    return errors[field] ? "true" : undefined;
  }

  const initial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 };
  const animate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 };
  const transition = reducedMotion
    ? { duration: 0.26 }
    : { duration: 0.26, ease: SHEET_EASE };

  const strength =
    password === "" ? null : passwordStrength(password, language);

  const fieldError = (field: FieldName) =>
    errors[field] ? (
      <p
        role="alert"
        id={ERROR_IDS[field]}
        className="flex items-start gap-2 text-sm text-kv-alert"
      >
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{errors[field]}</span>
      </p>
    ) : null;

  const tagSuggestions = uniqueTags(allEntries).filter(
    (tag) =>
      !tags.some((existing) => existing.toLowerCase() === tag.toLowerCase()),
  );
  const tagErrorText = errors.tags ?? tagError;
  const tagDescribedBy = tagErrorText ? ERROR_IDS.tags : undefined;

  return (
    <>
      <div
        inert={verifyOpen}
        aria-hidden={verifyOpen ? true : undefined}
        className="kv-scrim fixed inset-0 z-40 flex items-end justify-center overflow-y-auto px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-center sm:p-6"
      >
        <motion.div
          initial={initial}
          animate={animate}
          transition={transition}
          className="w-full max-w-[460px]"
        >
          <section
            role="dialog"
            aria-modal={verifyOpen ? undefined : "true"}
            aria-labelledby={dialogTitleId}
            data-testid="formulir-entri"
            className="kv-panel kv-brackets relative flex max-h-[calc(100dvh-2rem)] flex-col"
          >
            <span className="kv-keyline" />
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="kv-icon-badge" aria-hidden="true">
                  <SquarePen className="size-5" strokeWidth={1.75} />
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="kv-eyebrow">
                    {entry ? t.entryForm.eyebrowEdit : t.entryForm.eyebrowNew}
                  </p>
                  <h2
                    id={dialogTitleId}
                    className="font-display text-2xl leading-tight text-kv-aluminium"
                  >
                    {entry ? t.entryForm.titleEdit : t.entryForm.titleNew}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                data-testid="tombol-tutup-entri"
                aria-label={t.common.close}
                onClick={handleClose}
                disabled={saving}
                className="kv-icon-btn"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </div>

            {loading ? (
              <div className="flex flex-col gap-3">
                <p
                  role="status"
                  className="flex items-center gap-2.5 rounded-[4px] border border-kv-line bg-kv-obsidian px-4 py-3 text-sm text-kv-fog"
                >
                  <LoaderCircle
                    aria-hidden="true"
                    className="kv-spin size-4 shrink-0 text-kv-amber"
                  />
                  {t.entryForm.loading}
                </p>
                <button
                  type="button"
                  onClick={handleClose}
                  className="kv-btn kv-btn-quiet w-full px-4"
                >
                  {t.common.cancel}
                </button>
              </div>
            ) : (
              <form
                onSubmit={(event) => void handleSubmit(event)}
                noValidate
                className="flex flex-col gap-4"
              >
                {submitError && (
                  <p
                    ref={submitErrorRef}
                    role="alert"
                    className="flex items-start gap-2 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2 text-sm text-kv-alert"
                  >
                    <CircleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                    <span>{translate(submitError, language)}</span>
                  </p>
                )}

                {passwordLoadError && (
                  <div className="flex flex-col items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2.5">
                    <p
                      role="alert"
                      className="flex items-start gap-2 text-sm text-kv-alert"
                    >
                      <CircleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                      />
                      <span>{translate(passwordLoadError, language)}</span>
                    </p>
                    <button
                      ref={retryPasswordRef}
                      type="button"
                      onClick={retryPasswordLoad}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <RefreshCw aria-hidden="true" className="size-4" />
                      {t.common.retry}
                    </button>
                  </div>
                )}

                {notesLoadError && (
                  <div className="flex flex-col items-start gap-2.5 rounded-[4px] border border-kv-alert/50 bg-kv-obsidian px-3 py-2.5">
                    <p
                      role="alert"
                      className="flex items-start gap-2 text-sm text-kv-alert"
                    >
                      <CircleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                      />
                      <span>{translate(notesLoadError, language)}</span>
                    </p>
                    <button
                      ref={retryNotesRef}
                      type="button"
                      onClick={retryNotesLoad}
                      disabled={notesLoading}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <RefreshCw aria-hidden="true" className="size-4" />
                      {t.common.retry}
                    </button>
                  </div>
                )}

                {entry === null ? (
                  <fieldset className="flex min-w-0 flex-col gap-2">
                    <legend className="kv-label">
                      {t.entryForm.kindLegend}
                    </legend>
                    <div className="grid grid-cols-3 gap-2">
                      {ENTRY_KINDS.map((option) => {
                        const selected = kind === option;
                        return (
                          <button
                            key={option}
                            type="button"
                            data-testid={`tombol-jenis-${option}`}
                            aria-pressed={selected}
                            onClick={() => selectKind(option)}
                            className={`kv-btn min-h-11 min-w-0 flex-col gap-0.5 px-1.5 py-1.5 min-[375px]:flex-row min-[375px]:gap-2 min-[375px]:px-2 min-[375px]:py-2 ${
                              selected ? "kv-btn-secondary" : "kv-btn-quiet"
                            }`}
                          >
                            {option === "card" ? (
                              <CreditCard
                                aria-hidden="true"
                                className="size-4 shrink-0"
                              />
                            ) : option === "note" ? (
                              <StickyNote
                                aria-hidden="true"
                                className="size-4 shrink-0"
                              />
                            ) : (
                              <KeyRound
                                aria-hidden="true"
                                className="size-4 shrink-0"
                              />
                            )}
                            <span className="truncate">{t.kinds[option]}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-2 text-sm">
                    <span className="text-kv-fog">
                      {t.entryForm.kindLegend}
                    </span>
                    <span
                      data-testid="jenis-entri-tetap"
                      className="font-medium text-kv-aluminium"
                    >
                      {t.kinds[kind]}
                    </span>
                    <span className="w-full text-xs text-kv-fog">
                      {t.entryForm.kindLocked}
                    </span>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={titleFieldId} className="kv-label">
                    {t.entryForm.title}
                  </label>
                  <div className="relative">
                    <FileText
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={titleRef}
                      id={titleFieldId}
                      data-testid="input-judul"
                      type="text"
                      value={title}
                      onChange={(event) => {
                        setTitle(event.target.value);
                        clearFieldError("title");
                      }}
                      aria-invalid={invalid("title")}
                      aria-describedby={errorId("title")}
                      autoComplete="off"
                      className="kv-input kv-input-icon"
                    />
                  </div>
                  {fieldError("title")}
                </div>

                {kind === "login" && (
                  <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={usernameFieldId} className="kv-label">
                    {t.entryForm.username}
                  </label>
                  <div className="relative">
                    <UserRound
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={usernameRef}
                      id={usernameFieldId}
                      data-testid="input-username"
                      type="text"
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        clearFieldError("username");
                      }}
                      aria-invalid={invalid("username")}
                      aria-describedby={errorId("username")}
                      autoComplete="off"
                      className="kv-input kv-input-icon"
                    />
                  </div>
                  {fieldError("username")}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={passwordFieldId} className="kv-label">
                    {t.entryForm.password}
                  </label>
                  <div className="relative">
                    <KeyRound
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={passwordRef}
                      id={passwordFieldId}
                      data-testid="input-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        clearFieldError("password");
                      }}
                      aria-invalid={invalid("password")}
                      aria-describedby={errorId("password")}
                      autoComplete="off"
                      className="kv-input kv-input-icon font-mono"
                    />
                  </div>
                  {strength && (
                    <div
                      data-testid="kekuatan-sandi"
                      data-score={strength.score}
                      className="flex items-center gap-2.5 pt-0.5"
                    >
                      <span
                        aria-hidden="true"
                        className="flex flex-1 items-center gap-1"
                      >
                        {[1, 2, 3, 4].map((step) => (
                          <span
                            key={step}
                            className={`h-1 flex-1 rounded-full transition-colors duration-200 ${
                              step <= strength.score
                                ? STRENGTH_BAR[strength.score]
                                : "bg-kv-steel"
                            }`}
                          />
                        ))}
                      </span>
                      <span
                        aria-live="polite"
                        className="font-mono text-xs text-kv-fog"
                      >
                        {t.entryForm.strengthPrefix}
                        <span className="text-kv-aluminium">
                          {strength.label}
                        </span>
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      {showPassword ? (
                        <EyeOff aria-hidden="true" className="size-4" />
                      ) : (
                        <Eye aria-hidden="true" className="size-4" />
                      )}
                      {showPassword ? t.common.hide : t.common.show}
                    </button>
                    <button
                      type="button"
                      aria-expanded={generatorOpen}
                      onClick={() => setGeneratorOpen((prev) => !prev)}
                      className="kv-btn kv-btn-secondary min-h-11 px-3"
                    >
                      <Wand2 aria-hidden="true" className="size-4" />
                      {t.entryForm.generator}
                    </button>
                  </div>
                  {fieldError("password")}
                  {generatorOpen && (
                    <GeneratorPanel
                      onUse={(value) => {
                        setPassword(value);
                        clearFieldError("password");
                      }}
                    />
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={urlFieldId} className="kv-label">
                    URL{" "}
                    <span className="font-normal text-kv-fog">
                      {t.entryForm.optional}
                    </span>
                  </label>
                  <div className="relative">
                    <Link2
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-kv-fog"
                    />
                    <input
                      ref={urlRef}
                      id={urlFieldId}
                      data-testid="input-url"
                      type="url"
                      inputMode="url"
                      value={url}
                      onChange={(event) => {
                        setUrl(event.target.value);
                        clearFieldError("url");
                      }}
                      placeholder={t.entryForm.urlPlaceholder}
                      aria-invalid={invalid("url")}
                      aria-describedby={errorId("url")}
                      autoComplete="url"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      className="kv-input kv-input-icon font-mono"
                    />
                  </div>
                  {fieldError("url")}
                </div>
                  </>
                )}

                {kind === "card" && (
                  <fieldset className="flex min-w-0 flex-col gap-2.5 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-3">
                    <legend className="kv-label px-1.5">
                      {t.entryForm.cardLegend}
                    </legend>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={cardHolderId} className="kv-label">
                        {t.entryForm.cardHolder}
                      </label>
                      <input
                        ref={cardHolderRef}
                        id={cardHolderId}
                        data-testid="input-card-holder"
                        type="text"
                        value={card.holder}
                        onChange={(event) =>
                          updateCardField("holder", event.target.value)
                        }
                        aria-invalid={invalid("cardHolder")}
                        aria-describedby={errorId("cardHolder")}
                        autoComplete="off"
                        className="kv-input"
                      />
                      {fieldError("cardHolder")}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={cardNumberId} className="kv-label">
                        {t.entryForm.cardNumber}
                      </label>
                      <input
                        ref={cardNumberRef}
                        id={cardNumberId}
                        data-testid="input-card-number"
                        type="text"
                        inputMode="numeric"
                        value={card.number}
                        onChange={(event) =>
                          updateCardField("number", event.target.value)
                        }
                        aria-invalid={invalid("cardNumber")}
                        aria-describedby={errorId("cardNumber")}
                        autoComplete="off"
                        className="kv-input font-mono"
                      />
                      {fieldError("cardNumber")}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={cardExpiryId} className="kv-label">
                          {t.entryForm.cardExpiry}
                        </label>
                        <input
                          ref={cardExpiryRef}
                          id={cardExpiryId}
                          data-testid="input-card-expiry"
                          type="text"
                          inputMode="numeric"
                          value={card.expiry}
                          onChange={(event) =>
                            updateCardField("expiry", event.target.value)
                          }
                          placeholder={t.entryForm.cardExpiryPlaceholder}
                          aria-invalid={invalid("cardExpiry")}
                          aria-describedby={errorId("cardExpiry")}
                          autoComplete="off"
                          className="kv-input font-mono"
                        />
                        {fieldError("cardExpiry")}
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={cardSecurityId} className="kv-label">
                          {t.entryForm.cardSecurityCode}
                        </label>
                        <input
                          ref={cardSecurityRef}
                          id={cardSecurityId}
                          data-testid="input-card-security"
                          type="text"
                          inputMode="numeric"
                          value={card.securityCode}
                          onChange={(event) =>
                            updateCardField(
                              "securityCode",
                              event.target.value,
                            )
                          }
                          aria-invalid={invalid("cardSecurityCode")}
                          aria-describedby={errorId("cardSecurityCode")}
                          autoComplete="off"
                          className="kv-input font-mono"
                        />
                        {fieldError("cardSecurityCode")}
                      </div>
                    </div>
                  </fieldset>
                )}

                {kind === "login" && (
                <fieldset className="flex min-w-0 flex-col gap-2.5 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-3">
                  <legend className="kv-label px-1.5">
                    {t.entryForm.totpLegend}
                  </legend>
                  {entry?.hasTotp ? (
                    <>
                      <p className="text-sm leading-relaxed text-kv-fog">
                        {t.entryForm.totpExisting}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {TOTP_CHOICES.map((choice) => {
                          const selected = totpChoice === choice;
                          const label =
                            choice === "keep"
                              ? t.entryForm.totpKeep
                              : choice === "set"
                                ? t.entryForm.totpReplace
                                : t.entryForm.totpRemove;
                          return (
                            <label
                              key={choice}
                              data-selected={selected}
                              className="kv-option min-w-0 gap-2 px-2.5 py-2"
                            >
                              <input
                                type="radio"
                                name="totp-pilihan"
                                value={choice}
                                checked={selected}
                                onChange={() => {
                                  setTotpChoice(choice);
                                  setTotpError(null);
                                }}
                                data-testid={`pilih-totp-${choice}`}
                                className="sr-only"
                              />
                              <span className="min-w-0 flex-1 text-sm font-medium">
                                {label}
                              </span>
                              <span className="kv-radio-dot" aria-hidden="true" />
                            </label>
                          );
                        })}
                      </div>
                      {totpChoice === "remove" && (
                        <p className="text-sm text-kv-alert">
                          {t.entryForm.totpRemoveHint}
                        </p>
                      )}
                    </>
                  ) : (
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-kv-aluminium">
                      <input
                        type="checkbox"
                        data-testid="input-totp-aktif"
                        checked={totpChoice === "set"}
                        onChange={(event) => {
                          setTotpChoice(event.target.checked ? "set" : "keep");
                          setTotpError(null);
                        }}
                        className="size-4 shrink-0 accent-kv-amber"
                      />
                      <ShieldCheck
                        aria-hidden="true"
                        strokeWidth={1.75}
                        className={`size-4 shrink-0 ${
                          totpChoice === "set" ? "text-kv-amber" : "text-kv-fog"
                        }`}
                      />
                      <span className="min-w-0 flex-1">
                        {t.entryForm.totpEnable}
                      </span>
                    </label>
                  )}
                  {totpChoice === "set" && (
                    <div className="flex flex-col gap-3">
                      <p className="text-xs text-kv-fog">
                        {t.entryForm.totpIntro}
                      </p>
                      <p className="text-xs text-kv-fog">
                        {t.entryForm.otpauthHint}
                      </p>
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={totpSecretId} className="kv-label">
                          {t.entryForm.totpSecret}
                        </label>
                        <input
                          ref={totpSecretRef}
                          id={totpSecretId}
                          data-testid="input-totp-rahasia"
                          type="text"
                          value={totpSecret}
                          onChange={(event) => {
                            setTotpSecret(event.target.value);
                            setTotpError(null);
                          }}
                          onBlur={() => {
                            void handleTotpBlur();
                          }}
                          placeholder={t.entryForm.totpSecretPlaceholder}
                          aria-invalid={totpError ? "true" : undefined}
                          aria-describedby={totpError ? totpErrorId : undefined}
                          autoComplete="off"
                          autoCapitalize="characters"
                          autoCorrect="off"
                          spellCheck={false}
                          className="kv-input font-mono"
                        />
                        {totpError && (
                          <p
                            role="alert"
                            id={totpErrorId}
                            className="flex items-start gap-2 text-sm text-kv-alert"
                          >
                            <CircleAlert
                              aria-hidden="true"
                              className="mt-0.5 size-4 shrink-0"
                            />
                            <span>{translate(totpError, language)}</span>
                          </p>
                        )}
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor={totpAlgorithmId} className="kv-label">
                            {t.entryForm.totpAlgorithm}
                          </label>
                          <select
                            id={totpAlgorithmId}
                            data-testid="input-totp-algoritma"
                            value={totpAlgorithm}
                            onChange={(event) =>
                              setTotpAlgorithm(
                                event.target.value as TotpAlgorithm,
                              )
                            }
                            className="kv-input font-mono"
                          >
                            {TOTP_ALGORITHMS.map((algorithm) => (
                              <option key={algorithm} value={algorithm}>
                                {algorithm}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor={totpDigitsId} className="kv-label">
                            {t.entryForm.totpDigits}
                          </label>
                          <select
                            id={totpDigitsId}
                            data-testid="input-totp-digit"
                            value={totpDigits}
                            onChange={(event) =>
                              setTotpDigits(
                                Number(event.target.value) === 8 ? 8 : 6,
                              )
                            }
                            className="kv-input font-mono"
                          >
                            {TOTP_DIGITS.map((digits) => (
                              <option key={digits} value={digits}>
                                {digits}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <p className="text-xs text-kv-fog">
                        {t.entryForm.totpPeriod}:{" "}
                        <span className="text-kv-aluminium">
                          {t.entryForm.totpPeriodValue}
                        </span>
                      </p>
                    </div>
                  )}
                </fieldset>
                )}

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={notesFieldId} className="kv-label">
                    {t.entryForm.notes}
                  </label>
                  <div className="relative">
                    <StickyNote
                      aria-hidden="true"
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-3 top-3 size-4 text-kv-fog"
                    />
                    <textarea
                      ref={notesRef}
                      id={notesFieldId}
                      data-testid="input-notes"
                      rows={5}
                      value={notes}
                      onChange={(event) => {
                        setNotes(event.target.value);
                        clearFieldError("notes");
                      }}
                      aria-invalid={invalid("notes")}
                      aria-describedby={errorId("notes")}
                      className="kv-input kv-input-icon font-mono"
                    />
                  </div>
                  {fieldError("notes")}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={tagInputId} className="kv-label">
                    {t.tags.label}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      ref={tagInputRef}
                      id={tagInputId}
                      data-testid="input-tag"
                      type="text"
                      value={tagInput}
                      onChange={(event) => {
                        setTagInput(event.target.value);
                        setTagError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addTag(tagInput);
                        }
                      }}
                      placeholder={t.tags.placeholder}
                      aria-invalid={tagErrorText ? "true" : undefined}
                      aria-describedby={tagDescribedBy}
                      autoComplete="off"
                      className="kv-input min-w-0 flex-1"
                    />
                    <button
                      type="button"
                      data-testid="tombol-tambah-tag"
                      onClick={() => addTag(tagInput)}
                      className="kv-btn kv-btn-secondary min-h-11 shrink-0 px-3"
                    >
                      <Tag aria-hidden="true" className="size-4" />
                      {t.tags.add}
                    </button>
                  </div>
                  {tags.length > 0 && (
                    <ul
                      className="flex flex-wrap gap-2"
                      aria-label={t.tags.label}
                    >
                      {tags.map((tag) => (
                        <li
                          key={tag}
                          data-testid={`chip-tag-${tag}`}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-kv-steel bg-kv-obsidian/70 pr-1 pl-3 text-sm text-kv-aluminium"
                        >
                          <span>{tag}</span>
                          <button
                            type="button"
                            data-testid={`hapus-tag-${tag}`}
                            aria-label={t.tags.removeAria(tag)}
                            onClick={() => removeTag(tag)}
                            className="inline-flex size-11 items-center justify-center rounded-full text-kv-fog transition-colors hover:text-kv-alert"
                          >
                            <X aria-hidden="true" className="size-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {tagSuggestions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-kv-fog">
                        {t.tags.suggestions}:
                      </span>
                      {tagSuggestions.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          data-testid={`saran-tag-${tag}`}
                          onClick={() => addTag(tag)}
                          className="inline-flex min-h-11 items-center rounded-full border border-kv-steel px-3 text-sm text-kv-fog transition-colors hover:border-kv-amber/60 hover:text-kv-aluminium"
                        >
                          + {tag}
                        </button>
                      ))}
                    </div>
                  )}
                  {errors.tags ? (
                    fieldError("tags")
                  ) : tagError ? (
                    <p
                      role="alert"
                      id={ERROR_IDS.tags}
                      className="flex items-start gap-2 text-sm text-kv-alert"
                    >
                      <CircleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                      />
                      <span>{tagError}</span>
                    </p>
                  ) : null}
                </div>

                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[4px] border border-kv-steel bg-kv-obsidian/60 px-3 py-2 text-sm text-kv-aluminium transition-colors has-[:checked]:border-kv-amber/70 has-[:checked]:bg-kv-amber/10">
                  <input
                    type="checkbox"
                    data-testid="input-favorit"
                    checked={favorite}
                    onChange={(event) => setFavorite(event.target.checked)}
                    className="size-4 shrink-0 accent-kv-amber"
                  />
                  <Star
                    aria-hidden="true"
                    strokeWidth={1.75}
                    className={`size-4 shrink-0 ${
                      favorite ? "fill-current text-kv-amber" : "text-kv-fog"
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    {t.entryForm.favorite}
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-2 border-t border-kv-line pt-4">
                  <button
                    ref={saveRef}
                    type="submit"
                    data-testid="tombol-simpan"
                    disabled={
                      saving ||
                      notesLoading ||
                      passwordLoadError !== null ||
                      notesLoadError !== null
                    }
                    className="kv-btn kv-btn-primary min-h-11 flex-1 px-4 sm:flex-none"
                  >
                    {saving ? (
                      <LoaderCircle
                        aria-hidden="true"
                        className="kv-spin size-4"
                      />
                    ) : (
                      <Check aria-hidden="true" className="size-4" />
                    )}
                    {t.entryForm.save}
                  </button>
                  <button
                    type="button"
                    onClick={handleClose}
                    disabled={saving}
                    className="kv-btn kv-btn-quiet min-h-11 px-4"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              </form>
            )}
            </div>
          </section>
        </motion.div>
      </div>

      {verifyOpen && (
        <VerifySheet
          entryId={entry?.id ?? ""}
          onClose={handleVerifyClose}
          onVerified={handleVerified}
        />
      )}
    </>
  );
}
