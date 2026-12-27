"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DirectoryContact,
  DirectorySearchResponse,
} from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { CheckIcon, SearchIcon } from "@/components/ui/icons";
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
        className="h-10 w-10 shrink-0 rounded-full border border-rule bg-paper-sunk object-cover"
      />
    );
  }
  const key =
    contact.remote_id ?? contact.user_id ?? contact.username ?? contact.title;
  const hue = [...key].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360;
  return (
    <span
      aria-hidden="true"
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-semibold text-paper"
      style={{ backgroundColor: `hsl(${hue} 32% 36%)` }}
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
  }, [open, trimmedQuery, reload]);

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
      directoryContactSubtitle(contact, formatPhone) ?? SOURCE_LABELS[contact.source];
    return (
      <li>
        <button
          type="button"
          disabled={busyKey !== null || action === "existing_only"}
          onClick={() => {
            if (action === "open" && contact.chat_id) {
              onOpenChat(contact.chat_id);
              onClose();
            } else if (action === "create") {
              void startDirectory(contact, keyName);
            }
          }}
          className="flex min-h-14 w-full items-center gap-3 px-1 py-2 text-left hover:bg-paper-sunk disabled:cursor-not-allowed disabled:opacity-60"
        >
          <ContactAvatar contact={contact} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-ink">
              {contact.title}
            </span>
            <span className="block truncate text-2xs text-moss">
              {includeSource
                ? `${SOURCE_LABELS[contact.source]} · ${subtitle}`
                : subtitle}
            </span>
            {action === "existing_only" ? (
              <span className="mt-0.5 block text-2xs text-moss">
                {t("newChat.existingOnly", {
                  source: SOURCE_LABELS[contact.source],
                })}
              </span>
            ) : null}
            {rowErrorText(keyName) ? (
              <span className="mt-0.5 block text-2xs text-danger" role="alert">
                {rowErrorText(keyName)}
              </span>
            ) : null}
          </span>
          <span className="shrink-0 text-2xs font-medium text-moss">
            {busyKey === keyName ? t("newChat.searching") : actionLabel(action)}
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
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-moss" />
          <input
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
            className="block w-full rounded-control border border-rule bg-paper py-2 pr-2.5 pl-8 text-sm text-ink placeholder:text-moss/80 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          />
        </div>

        {loading && !response ? (
          <div className="space-y-2" aria-label={t("newChat.searching")}>
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-3 py-2">
                <span className="skeleton h-10 w-10 rounded-full" />
                <span className="flex-1 space-y-2">
                  <span className="skeleton block h-3 w-2/5" />
                  <span className="skeleton block h-2.5 w-1/3" />
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {errorKey && !loading ? (
          <div className="rounded-control border border-danger/40 px-3 py-2 text-xs text-danger">
            <p>{t(errorKey)}</p>
            <Button
              variant="quiet"
              size="sm"
              className="mt-1 -ml-2"
              onClick={() => setReload((value) => value + 1)}
            >
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : null}

        {response?.partial ? (
          <p className="rounded-control border border-rule bg-paper px-3 py-2 text-2xs text-moss">
            {t("newChat.partial")}
          </p>
        ) : null}

        {response && trimmedQuery !== "" ? (
          <p className="text-2xs font-semibold tracking-wide text-moss uppercase">
            {t("newChat.resultsFor", { query: trimmedQuery })}
          </p>
        ) : null}

        {smsE164 && smsKey ? (
          <ul className="border-t border-rule">
            <li>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void startSms(smsE164, smsKey)}
                className="flex min-h-14 w-full items-center gap-3 px-1 py-2 text-left hover:bg-paper-sunk disabled:opacity-60"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-rule text-2xs font-semibold text-moss">
                  SMS
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">
                    {t("newChat.smsRowTitle", { phone: formatPhone(smsE164) })}
                  </span>
                  <span className="block text-2xs text-moss">
                    {t("newChat.smsRowSubtitle")}
                  </span>
                  {rowErrorText(smsKey) ? (
                    <span className="mt-0.5 block text-2xs text-danger" role="alert">
                      {rowErrorText(smsKey)}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-2xs font-medium text-moss">
                  {t("newChat.actionCreate")}
                </span>
              </button>
            </li>
          </ul>
        ) : null}

        {response && trimmedQuery === "" ? (
          response.contacts.length > 0 ? (
            <section>
              <p className="pb-1 text-2xs font-semibold tracking-wide text-moss uppercase">
                {t("newChat.recent")}
              </p>
              <ul className="border-t border-rule">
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
            <div className="py-4 text-center">
              <p className="text-sm font-medium text-ink">
                {t("newChat.emptyTitle")}
              </p>
              <p className="mt-1 text-xs leading-5 text-moss">
                {t("newChat.emptyBody")}
              </p>
            </div>
          )
        ) : null}

        {response && trimmedQuery !== ""
          ? sections.map((section) => (
              <section key={section.source}>
                <p className="flex items-center gap-2 pb-1 text-2xs font-semibold tracking-wide text-moss uppercase">
                  {SOURCE_LABELS[section.source]}
                </p>
                <ul className="border-t border-rule">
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
          <section>
            <p className="pb-1 text-2xs font-semibold tracking-wide text-moss uppercase">
              {SOURCE_LABELS.local}
            </p>
            <ul className="border-t border-rule">
              <li>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void startLocal(localUsername, localKey)}
                  className="flex min-h-14 w-full items-center gap-3 px-1 py-2 text-left hover:bg-paper-sunk disabled:opacity-60"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-rule text-xs font-semibold text-moss">
                    {initials(localUsername)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">
                      {t("newChat.ppipacRowTitle", { username: localUsername })}
                    </span>
                    <span className="block text-2xs text-moss">
                      {t("newChat.ppipacRowSubtitle")}
                    </span>
                    {rowErrorText(localKey) ? (
                      <span className="mt-0.5 block text-2xs text-danger" role="alert">
                        {rowErrorText(localKey)}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-2xs font-medium text-moss">
                    {t("newChat.actionCreate")}
                  </span>
                </button>
              </li>
            </ul>
          </section>
        ) : null}

        {response && trimmedQuery !== "" && !hasContent ? (
          <div className="py-4 text-center">
            <p className="text-sm font-medium text-ink">
              {t("newChat.noResultsTitle")}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              {t("newChat.noResultsBody", { query: trimmedQuery })}
            </p>
          </div>
        ) : null}

        <section className="border-t border-rule pt-3">
          <p className="pb-1 text-2xs font-semibold tracking-wide text-moss uppercase">
            {t("newChat.quickActions")}
          </p>
          <div className="mb-1">
            {smsOpen ? (
              <form
                className="flex items-center gap-2"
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
                  className="block min-w-0 flex-1 rounded-control border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink placeholder:text-moss/80 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
                />
                <Button
                  type="submit"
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
                className="flex min-h-10 w-full items-center gap-2 rounded-control border border-dashed border-rule px-2.5 text-left text-xs text-moss hover:border-edge hover:text-ink"
              >
                <CheckIcon className="h-3.5 w-3.5" />
                {t("newChat.smsQuickAction")}
              </button>
            )}
            {smsFormError || rowErrorText("sms-form") ? (
              <p role="alert" className="mt-1 text-2xs text-danger">
                {t(smsFormError ?? rowError?.messageKey ?? "newChat.errGeneric")}
              </p>
            ) : null}
          </div>
          {localOpen ? (
            <form
              className="flex items-center gap-2"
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
                className="block min-w-0 flex-1 rounded-control border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink placeholder:text-moss/80 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
              />
              <Button
                type="submit"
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
              className="flex min-h-10 w-full items-center gap-2 rounded-control border border-dashed border-rule px-2.5 text-left text-xs text-moss hover:border-edge hover:text-ink"
            >
              <CheckIcon className="h-3.5 w-3.5" />
              {t("newChat.ppipacQuickAction")}
            </button>
          )}
        </section>
      </div>
    </Modal>
  );
}
