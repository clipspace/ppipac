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
        className="h-10 w-10 shrink-0 rounded-full border border-outline-variant bg-surface-container-high object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-secondary-container text-label-large text-on-secondary-container"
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
          className="m3-state flex min-h-14 w-full items-center gap-4 rounded-md px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-38"
        >
          <ContactAvatar contact={contact} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-title-medium text-on-surface">
              {contact.title}
            </span>
            <span className="block truncate text-body-small text-on-surface-variant">
              {includeSource
                ? `${SOURCE_LABELS[contact.source]} · ${subtitle}`
                : subtitle}
            </span>
            {action === "existing_only" ? (
              <span className="mt-0.5 block text-body-small text-on-surface-variant">
                {t("newChat.existingOnly", {
                  source: SOURCE_LABELS[contact.source],
                })}
              </span>
            ) : null}
            {rowErrorText(keyName) ? (
              <span className="mt-0.5 block text-body-small text-error" role="alert">
                {rowErrorText(keyName)}
              </span>
            ) : null}
          </span>
          <span className="shrink-0 text-label-large text-primary">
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
          <SearchIcon className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-on-surface-variant" />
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
            className="block min-h-14 w-full rounded-full border border-transparent bg-surface-container-high py-3 pr-4 pl-12 text-body-large text-on-surface placeholder:text-on-surface-variant focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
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
          <div className="rounded-md border border-error bg-error-container px-4 py-3 text-body-small text-on-error-container">
            <p>{t(errorKey)}</p>
            <Button
              variant="text"
              size="sm"
              className="mt-1 -ml-2"
              onClick={() => setReload((value) => value + 1)}
            >
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : null}

        {response?.partial ? (
          <p className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3 text-body-small text-on-surface-variant">
            {t("newChat.partial")}
          </p>
        ) : null}

        {response && trimmedQuery !== "" ? (
          <p className="text-title-small text-primary uppercase">
            {t("newChat.resultsFor", { query: trimmedQuery })}
          </p>
        ) : null}

        {smsE164 && smsKey ? (
          <ul className="border-t border-outline-variant">
            <li>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void startSms(smsE164, smsKey)}
                className="m3-state flex min-h-14 w-full items-center gap-4 rounded-md px-3 py-2 text-left disabled:opacity-38"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-container-highest text-label-medium text-on-surface-variant">
                  SMS
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-title-medium text-on-surface">
                    {t("newChat.smsRowTitle", { phone: formatPhone(smsE164) })}
                  </span>
                  <span className="block text-body-small text-on-surface-variant">
                    {t("newChat.smsRowSubtitle")}
                  </span>
                  {rowErrorText(smsKey) ? (
                    <span className="mt-0.5 block text-body-small text-error" role="alert">
                      {rowErrorText(smsKey)}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-label-large text-primary">
                  {t("newChat.actionCreate")}
                </span>
              </button>
            </li>
          </ul>
        ) : null}

        {response && trimmedQuery === "" ? (
          response.contacts.length > 0 ? (
            <section>
              <p className="pb-1 text-title-small text-primary uppercase">
                {t("newChat.recent")}
              </p>
              <ul className="border-t border-outline-variant">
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
              <p className="text-title-small text-on-surface">
                {t("newChat.emptyTitle")}
              </p>
              <p className="mt-1 text-body-small text-on-surface-variant">
                {t("newChat.emptyBody")}
              </p>
            </div>
          )
        ) : null}

        {response && trimmedQuery !== ""
          ? sections.map((section) => (
              <section key={section.source}>
                <p className="flex items-center gap-2 pb-1 text-title-small text-primary uppercase">
                  {SOURCE_LABELS[section.source]}
                </p>
                <ul className="border-t border-outline-variant">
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
            <p className="pb-1 text-title-small text-primary uppercase">
              {SOURCE_LABELS.local}
            </p>
            <ul className="border-t border-outline-variant">
              <li>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void startLocal(localUsername, localKey)}
                  className="m3-state flex min-h-14 w-full items-center gap-4 rounded-md px-3 py-2 text-left disabled:opacity-38"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary-container text-label-large text-on-primary-container">
                    {initials(localUsername)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-title-medium text-on-surface">
                      {t("newChat.ppipacRowTitle", { username: localUsername })}
                    </span>
                    <span className="block text-body-small text-on-surface-variant">
                      {t("newChat.ppipacRowSubtitle")}
                    </span>
                    {rowErrorText(localKey) ? (
                      <span className="mt-0.5 block text-body-small text-error" role="alert">
                        {rowErrorText(localKey)}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-label-large text-primary">
                    {t("newChat.actionCreate")}
                  </span>
                </button>
              </li>
            </ul>
          </section>
        ) : null}

        {response && trimmedQuery !== "" && !hasContent ? (
          <div className="py-4 text-center">
            <p className="text-title-small text-on-surface">
              {t("newChat.noResultsTitle")}
            </p>
            <p className="mt-1 text-body-small text-on-surface-variant">
              {t("newChat.noResultsBody", { query: trimmedQuery })}
            </p>
          </div>
        ) : null}

        <section className="border-t border-outline-variant pt-3">
          <p className="pb-1 text-title-small text-primary uppercase">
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
                  className="block min-h-12 min-w-0 flex-1 rounded-xs border border-outline bg-surface px-3 py-2 text-body-medium text-on-surface placeholder:text-on-surface-variant focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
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
                className="m3-state flex min-h-12 w-full items-center gap-3 rounded-full border border-outline bg-surface px-4 text-left text-label-large text-primary">
                <CheckIcon className="h-4 w-4" />
                {t("newChat.smsQuickAction")}
              </button>
            )}
            {smsFormError || rowErrorText("sms-form") ? (
              <p role="alert" className="mt-1 text-label-small text-error">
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
                className="block min-h-12 min-w-0 flex-1 rounded-xs border border-outline bg-surface px-3 py-2 text-body-medium text-on-surface placeholder:text-on-surface-variant focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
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
              className="m3-state flex min-h-12 w-full items-center gap-3 rounded-full border border-outline bg-surface px-4 text-left text-label-large text-primary"
            >
              <CheckIcon className="h-4 w-4" />
              {t("newChat.ppipacQuickAction")}
            </button>
          )}
        </section>
      </div>
    </Modal>
  );
}
