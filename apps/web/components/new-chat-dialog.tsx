"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DirectoryContact,
  DirectorySearchResponse,
  Source,
} from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { CloseIcon, SearchIcon } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { formatPhone, initials } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  DIRECTORY_DEBOUNCE_MS,
  NEW_CHAT_QUERY_MAX_LENGTH,
  RequestSequence,
  buildDirectStartPayload,
  directoryContactKey,
  directoryContactSubtitle,
  groupDirectoryContacts,
  isAbortedRequest,
  localUsernameForQuery,
  newChatErrorKey,
  normalizeNewChatQuery,
  querySmsE164,
  resolveContactAction,
  type DirectoryAction,
  type NewChatErrorKey,
} from "@/lib/new-chat";
import type { BetaChat } from "@/lib/beta";

interface NewChatDialogProps {
  open: boolean;
  onClose: () => void;
  onOpenChat: (chatId: string) => void;
  onChatStarted: (chat: BetaChat) => void;
}

const DIRECTORY_SOURCES: Source[] = [
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
  "snapchat",
  "sms",
];

const SOURCE_MONOGRAMS: Record<string, string> = {
  whatsapp: "WA",
  telegram: "TG",
  discord: "DC",
  slack: "SL",
  matrix: "MX",
  instagram: "IG",
  facebook: "FB",
  snapchat: "SC",
  sms: "SMS",
  local: "PP",
};

const ROW_CLASS =
  "flex min-h-16 w-full items-center gap-3 px-2 py-2.5 text-left transition-colors hover:bg-paper-raised active:opacity-70 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

function sourceMonogram(source: string): string {
  return SOURCE_MONOGRAMS[source] ?? "PP";
}

function sourceChipClass(active: boolean): string {
  return [
    "yord-chip min-h-11 shrink-0 px-3.5 text-meta transition-colors active:scale-[0.98]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
    "sm:min-h-8",
    active
      ? "yord-chip-active"
      : "border border-rule hover:border-edge hover:text-ink",
  ].join(" ");
}

function SourceGlyph({
  source,
  size = 44,
}: {
  source: string;
  size?: number;
}) {
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-control border border-rule bg-paper-raised font-display font-bold text-moss"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.28)),
        lineHeight: 1,
      }}
    >
      {sourceMonogram(source)}
    </span>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="px-2 py-7">
      <span
        aria-hidden="true"
        className="block h-0.5 w-[26px] rounded-full bg-signal"
      />
      <p className="mt-2.5 font-display text-[1.4375rem] leading-8 font-bold tracking-tight text-ink">
        {title}
      </p>
      <p className="mt-1 max-w-[330px] text-md leading-[1.45] text-moss">
        {body}
      </p>
    </div>
  );
}

function ContactAvatar({ contact }: { contact: DirectoryContact }) {
  const url =
    contact.avatar_url && /^https?:\/\//i.test(contact.avatar_url)
      ? contact.avatar_url
      : null;
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-11 w-11 shrink-0 rounded-full border border-rule bg-paper-raised object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-rule bg-wash text-xs font-semibold text-ink"
    >
      {initials(contact.title)}
    </span>
  );
}

export function NewChatDialog({
  open,
  onClose,
  onOpenChat,
  onChatStarted,
}: NewChatDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<Source | "all">("all");
  const [response, setResponse] = useState<DirectorySearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState<NewChatErrorKey | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{
    key: string;
    messageKey: NewChatErrorKey;
  } | null>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const [localName, setLocalName] = useState("");
  const [smsOpen, setSmsOpen] = useState(false);
  const [smsInput, setSmsInput] = useState("");
  const [smsFormError, setSmsFormError] = useState<NewChatErrorKey | null>(null);
  const sequenceRef = useRef(new RequestSequence());
  const abortRef = useRef<AbortController | null>(null);
  const retryNonce = useRef(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [reload, setReload] = useState(0);

  const trimmedQuery = normalizeNewChatQuery(query);
  const smsE164 = useMemo(() => querySmsE164(trimmedQuery), [trimmedQuery]);
  const localUsername = useMemo(
    () => localUsernameForQuery(trimmedQuery),
    [trimmedQuery],
  );
  const sections = useMemo(
    () => groupDirectoryContacts(response?.contacts ?? []),
    [response],
  );

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSourceFilter("all");
    setResponse(null);
    setErrorKey(null);
    setRowError(null);
    setBusyKey(null);
    setLocalOpen(false);
    setLocalName("");
    setSmsOpen(false);
    setSmsInput("");
    setSmsFormError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const sequence = sequenceRef.current;
    sequence.invalidate();
    abortRef.current?.abort();
    abortRef.current = null;
    setResponse(null);
    setErrorKey(null);
    setRowError(null);
    setLoading(true);
    retryNonce.current += 1;
    const token = sequence.next();
    const controller = new AbortController();
    abortRef.current = controller;
    const run = async () => {
      try {
        const result = await api.directorySearch(trimmedQuery, {
          signal: controller.signal,
          ...(sourceFilter !== "all" ? { source: sourceFilter } : {}),
        });
        if (!sequence.isCurrent(token)) return;
        setResponse(result);
      } catch (cause) {
        if (!sequence.isCurrent(token) || isAbortedRequest(cause)) return;
        setResponse(null);
        setErrorKey(newChatErrorKey(cause, { context: "directory" }));
      } finally {
        if (sequence.isCurrent(token)) setLoading(false);
      }
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (trimmedQuery === "") {
      void run();
    } else {
      timer = setTimeout(() => void run(), DIRECTORY_DEBOUNCE_MS);
    }
    return () => {
      if (timer !== null) clearTimeout(timer);
      sequence.invalidate();
      controller.abort();
    };
  }, [open, trimmedQuery, reload, sourceFilter]);

  useEffect(() => {
    if (!open) return;
    return () => {
      sequenceRef.current.invalidate();
      abortRef.current?.abort();
    };
  }, [open]);

  function begin(key: string): boolean {
    if (busyKey) return false;
    setBusyKey(key);
    setRowError(null);
    return true;
  }

  async function startDirectory(contact: DirectoryContact, key: string) {
    if (!begin(key)) return;
    const payload = buildDirectStartPayload(contact);
    if (!payload) {
      setRowError({ key, messageKey: "newChat.errUnsupportedSource" });
      setBusyKey(null);
      return;
    }
    try {
      const result = await api.startDirectChat(payload);
      onChatStarted(result.chat);
      onClose();
    } catch (cause) {
      setRowError({ key, messageKey: newChatErrorKey(cause) });
    } finally {
      setBusyKey(null);
    }
  }

  async function startSms(e164: string, key: string) {
    if (!begin(key)) return;
    try {
      const chat = await api.createSmsChat(e164);
      onChatStarted(chat as BetaChat);
      onClose();
    } catch (cause) {
      setRowError({ key, messageKey: newChatErrorKey(cause) });
    } finally {
      setBusyKey(null);
    }
  }

  async function startLocal(name: string, key: string) {
    if (!begin(key)) return;
    try {
      const chat = await api.openDirectChat(name);
      onChatStarted(chat as BetaChat);
      onClose();
    } catch (cause) {
      setRowError({ key, messageKey: newChatErrorKey(cause) });
    } finally {
      setBusyKey(null);
    }
  }

  const rowErrorText = (key: string) =>
    rowError?.key === key ? t(rowError.messageKey) : null;

  const actionLabel = (action: DirectoryAction) =>
    action === "open"
      ? t("newChat.actionOpen")
      : action === "create"
        ? t("newChat.actionCreate")
        : t("newChat.actionUnavailable");

  function DirectoryRow({
    contact,
    keyName,
    includeSource,
  }: {
    contact: DirectoryContact;
    keyName: string;
    includeSource: boolean;
  }) {
    const action = resolveContactAction(contact);
    const subtitle =
      directoryContactSubtitle(contact, formatPhone) ??
      SOURCE_LABELS[contact.source];
    const busy = busyKey === keyName;
    return (
      <li>
        <button
          type="button"
          disabled={busyKey !== null || action === "existing_only"}
          aria-busy={busy}
          onClick={() => {
            if (action === "open" && contact.chat_id) {
              onOpenChat(contact.chat_id);
              onClose();
            } else if (action === "create") {
              void startDirectory(contact, keyName);
            }
          }}
          className={ROW_CLASS}
        >
          <ContactAvatar contact={contact} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-md font-medium text-ink">
              {contact.title}
            </span>
            <span className="block truncate text-meta text-moss">
              {includeSource
                ? `${SOURCE_LABELS[contact.source]} · ${subtitle}`
                : subtitle}
            </span>
            {action === "existing_only" ? (
              <span className="mt-0.5 block text-micro leading-[1.35] text-moss">
                {t("newChat.existingOnly", {
                  source: SOURCE_LABELS[contact.source],
                })}
              </span>
            ) : null}
            {rowErrorText(keyName) ? (
              <span
                className="mt-0.5 block text-micro text-danger"
                role="alert"
              >
                {rowErrorText(keyName)}
              </span>
            ) : null}
          </span>
          <span
            className={`shrink-0 text-meta font-medium ${
              action === "existing_only" || busy ? "text-moss" : "text-signal"
            }`}
          >
            {busy ? t("newChat.searching") : actionLabel(action)}
          </span>
        </button>
      </li>
    );
  }

  const smsKey = smsE164 ? `sms:${smsE164}` : null;
  const localKey = localUsername ? `ppipac:${localUsername}` : null;
  const hasContent =
    sections.length > 0 || Boolean(smsE164) || Boolean(localUsername);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("newChat.title")}
      width="md"
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex min-h-12 items-center gap-2 rounded-[24px] border border-rule bg-paper-sunk pr-1 pl-3.5 transition-colors focus-within:border-signal">
            <SearchIcon className="h-[18px] w-[18px] shrink-0 text-moss" />
            <input
              ref={searchInputRef}
              autoFocus
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setRowError(null);
              }}
              placeholder={t("newChat.placeholder")}
              aria-label={t("newChat.placeholder")}
              maxLength={NEW_CHAT_QUERY_MAX_LENGTH}
              className="min-h-11 min-w-0 flex-1 border-0 bg-transparent py-2 text-md text-ink placeholder:text-moss focus-visible:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label={t("chat.clearSearch")}
                onClick={() => {
                  setQuery("");
                  setRowError(null);
                  searchInputRef.current?.focus();
                }}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-moss transition-colors hover:bg-paper-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
              >
                <CloseIcon className="h-[18px] w-[18px]" />
              </button>
            ) : null}
          </div>
          {loading ? (
            <div
              aria-hidden="true"
              className="h-0.5 overflow-hidden rounded-full bg-rule"
            >
              <div className="h-full w-[55%] rounded-full bg-signal" />
            </div>
          ) : null}
          <div
            role="group"
            aria-label={t("chat.filterBySource")}
            className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] sm:flex-wrap"
          >
            <button
              type="button"
              aria-pressed={sourceFilter === "all"}
              onClick={() => {
                setSourceFilter("all");
                setRowError(null);
              }}
              className={sourceChipClass(sourceFilter === "all")}
            >
              {t("chat.filterAll")}
            </button>
            {DIRECTORY_SOURCES.map((source) => (
              <button
                key={source}
                type="button"
                aria-pressed={sourceFilter === source}
                onClick={() => {
                  setSourceFilter(source);
                  setRowError(null);
                }}
                className={sourceChipClass(sourceFilter === source)}
              >
                {SOURCE_LABELS[source]}
              </button>
            ))}
          </div>
        </div>

        {loading && !response ? (
          <div
            className="space-y-1"
            role="status"
            aria-label={t("newChat.searching")}
            aria-busy="true"
          >
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="flex min-h-16 items-center gap-3 px-2 py-2.5"
              >
                <span className="skeleton h-11 w-11 shrink-0 rounded-full" />
                <span className="min-w-0 flex-1 space-y-2">
                  <span className="skeleton block h-3.5 w-2/5" />
                  <span className="skeleton block h-2.5 w-1/3" />
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {errorKey && !loading ? (
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p
              role="alert"
              className="yord-notice yord-notice-danger min-w-0 flex-1"
            >
              {t(errorKey)}
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setReload((value) => value + 1)}
            >
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : null}

        {response?.partial ? (
          <p className="yord-notice yord-notice-plain">
            {t("newChat.partial")}
          </p>
        ) : null}

        {response && trimmedQuery !== "" ? (
          <p className="px-0.5 text-meta font-medium text-moss">
            {t("newChat.resultsFor", { query: trimmedQuery })}
          </p>
        ) : null}

        {smsE164 && smsKey ? (
          <ul className="divide-y divide-rule">
            <li>
              <button
                type="button"
                disabled={busyKey !== null}
                aria-busy={busyKey === smsKey}
                onClick={() => void startSms(smsE164, smsKey)}
                className={ROW_CLASS}
              >
                <SourceGlyph source="sms" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-md font-medium text-ink">
                    {t("newChat.smsRowTitle", { phone: formatPhone(smsE164) })}
                  </span>
                  <span className="block truncate text-meta text-moss">
                    {t("newChat.smsRowSubtitle")}
                  </span>
                  {rowErrorText(smsKey) ? (
                    <span
                      className="mt-0.5 block text-micro text-danger"
                      role="alert"
                    >
                      {rowErrorText(smsKey)}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-meta font-medium text-signal">
                  {busyKey === smsKey
                    ? t("newChat.searching")
                    : t("newChat.actionCreate")}
                </span>
              </button>
            </li>
          </ul>
        ) : null}

        {response && trimmedQuery === "" ? (
          response.contacts.length > 0 ? (
            <section className="space-y-1">
              <p className="px-0.5 text-meta font-medium text-moss">
                {t("newChat.recent")}
              </p>
              <ul className="divide-y divide-rule">
                {response.contacts.map((contact, index) => (
                  <DirectoryRow
                    key={`recent:${directoryContactKey(contact)}:${index}`}
                    contact={contact}
                    keyName={`recent:${directoryContactKey(contact)}:${index}`}
                    includeSource
                  />
                ))}
              </ul>
            </section>
          ) : (
            <EmptyState
              title={t("newChat.emptyTitle")}
              body={t("newChat.emptyBody")}
            />
          )
        ) : null}

        {response && trimmedQuery !== ""
          ? sections.map((section) => (
              <section key={section.source} className="space-y-1">
                <p className="flex items-center gap-2 px-0.5 text-meta font-medium text-moss">
                  <SourceGlyph source={section.source} size={22} />
                  {SOURCE_LABELS[section.source]}
                </p>
                <ul className="divide-y divide-rule">
                  {section.contacts.map((contact, index) => {
                    const keyName = `${directoryContactKey(contact)}:${index}`;
                    return (
                      <DirectoryRow
                        key={keyName}
                        contact={contact}
                        keyName={keyName}
                        includeSource={false}
                      />
                    );
                  })}
                </ul>
              </section>
            ))
          : null}

        {localUsername && localKey && trimmedQuery !== "" ? (
          <section className="space-y-1">
            <p className="flex items-center gap-2 px-0.5 text-meta font-medium text-moss">
              <SourceGlyph source="local" size={22} />
              {SOURCE_LABELS.local}
            </p>
            <ul className="divide-y divide-rule">
              <li>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  aria-busy={busyKey === localKey}
                  onClick={() => void startLocal(localUsername, localKey)}
                  className={ROW_CLASS}
                >
                  <span
                    aria-hidden="true"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-rule bg-wash text-xs font-semibold text-ink"
                  >
                    {initials(localUsername)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-md font-medium text-ink">
                      {t("newChat.ppipacRowTitle", {
                        username: localUsername,
                      })}
                    </span>
                    <span className="block truncate text-meta text-moss">
                      {t("newChat.ppipacRowSubtitle")}
                    </span>
                    {rowErrorText(localKey) ? (
                      <span
                        className="mt-0.5 block text-micro text-danger"
                        role="alert"
                      >
                        {rowErrorText(localKey)}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-meta font-medium text-signal">
                    {busyKey === localKey
                      ? t("newChat.searching")
                      : t("newChat.actionCreate")}
                  </span>
                </button>
              </li>
            </ul>
          </section>
        ) : null}

        {response && trimmedQuery !== "" && !hasContent ? (
          <EmptyState
            title={t("newChat.noResultsTitle")}
            body={t("newChat.noResultsBody", { query: trimmedQuery })}
          />
        ) : null}

        <section className="space-y-1 border-t border-rule pt-3">
          <p className="px-0.5 text-meta font-medium text-moss">
            {t("newChat.quickActions")}
          </p>
          <div className="space-y-1">
            {smsOpen ? (
              <form
                className="flex items-center gap-2 px-2 py-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const phone = querySmsE164(smsInput);
                  if (!phone) {
                    setSmsFormError("newChat.errInvalid");
                    return;
                  }
                  setSmsFormError(null);
                  void startSms(phone, "sms-form");
                }}
              >
                <input
                  autoFocus
                  type="tel"
                  inputMode="tel"
                  value={smsInput}
                  onChange={(event) => {
                    setSmsInput(event.target.value);
                    setSmsFormError(null);
                    setRowError((current) =>
                      current?.key === "sms-form" ? null : current,
                    );
                  }}
                  placeholder="+420 777 123 456"
                  aria-label={t("newChat.smsQuickAction")}
                  maxLength={32}
                  className="yord-input min-h-11 w-auto min-w-0 flex-1"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!smsInput.trim() || busyKey !== null}
                >
                  {t("newChat.actionCreate")}
                </Button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setSmsOpen(true)}
                className={ROW_CLASS}
              >
                <SourceGlyph source="sms" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-md font-medium text-ink">
                    {t("newChat.smsQuickAction")}
                  </span>
                  <span className="block truncate text-meta text-moss">
                    {t("newChat.smsRowSubtitle")}
                  </span>
                </span>
                <span className="shrink-0 text-meta font-medium text-signal">
                  {t("newChat.actionOpen")}
                </span>
              </button>
            )}
            {smsFormError || rowErrorText("sms-form") ? (
              <p role="alert" className="px-2 text-micro text-danger">
                {t(smsFormError ?? rowError?.messageKey ?? "newChat.errGeneric")}
              </p>
            ) : null}
          </div>
          <div className="space-y-1">
            {localOpen ? (
              <form
                className="flex items-center gap-2 px-2 py-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = localName.trim().replace(/^@+/, "");
                  if (!name || busyKey) return;
                  void startLocal(name, `local-form:${name}`);
                }}
              >
                <input
                  autoFocus
                  value={localName}
                  onChange={(event) => setLocalName(event.target.value)}
                  placeholder={t("chat.directPlaceholder")}
                  aria-label={t("chat.directPlaceholder")}
                  maxLength={64}
                  className="yord-input min-h-11 w-auto min-w-0 flex-1"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={!localName.trim() || busyKey !== null}
                >
                  {t("chat.directStart")}
                </Button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setLocalOpen(true)}
                className={ROW_CLASS}
              >
                <SourceGlyph source="local" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-md font-medium text-ink">
                    {t("newChat.ppipacQuickAction")}
                  </span>
                  <span className="block truncate text-meta text-moss">
                    {t("newChat.ppipacRowSubtitle")}
                  </span>
                </span>
                <span className="shrink-0 text-meta font-medium text-signal">
                  {t("newChat.actionOpen")}
                </span>
              </button>
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
