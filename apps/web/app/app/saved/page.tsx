"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Chat, Message } from "@ppipac/contracts";

import { RequireAuth } from "@/components/auth/require-auth";
import { ControlRoom } from "@/components/control-room";
import { Avatar } from "@/components/avatar";
import { SourceBadge } from "@/components/source-badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ChevronLeftIcon, RetryIcon, StarIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
import { chatSourceId, type BetaMessage } from "@/lib/beta";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import { messageSnippet } from "@/lib/format";

const SAVED_PAGE_SIZE = 100;

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

function describeError(error: unknown): string {
  if (isApiError(error)) return error.displayMessage;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

export default function SavedPage() {
  return (
    <RequireAuth>
      <ControlRoom>
        <SavedBody />
      </ControlRoom>
    </RequireAuth>
  );
}

function SavedBody() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const { pushToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [saved, catalog] = await Promise.all([
        api.savedMessages(SAVED_PAGE_SIZE, 0),
        api.listChats(),
      ]);
      setMessages(saved.messages);
      setChats(catalog.chats);
      setNextOffset(saved.has_more ? saved.next_offset : null);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (nextOffset === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const saved = await api.savedMessages(SAVED_PAGE_SIZE, nextOffset);
      setMessages((current) => {
        const seen = new Set(current.map((message) => message.id));
        return [...current, ...saved.messages.filter((message) => !seen.has(message.id))];
      });
      setNextOffset(saved.has_more ? saved.next_offset : null);
    } catch (cause) {
      pushToast({ message: describeError(cause), tone: "error" });
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextOffset, pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const chatById = useMemo(
    () => new Map(chats.map((chat) => [chat.id, chat])),
    [chats],
  );

  async function remove(message: Message) {
    setRemovingId(message.id);
    try {
      await api.setMessageStarred(message.id, false);
      setMessages((current) => current.filter((item) => item.id !== message.id));
      // Removing an already-loaded row shifts later offsets by one.
      setNextOffset((current) =>
        current === null ? null : Math.max(0, current - 1),
      );
      pushToast({ message: "Removed from saved.", tone: "success" });
    } catch (cause) {
      pushToast({ message: describeError(cause), tone: "error" });
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-paper">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col">
        <header className="yord-header gap-2 sm:px-8">
          <Link
            href="/app"
            aria-label="Back to conversations"
            title="Back to conversations"
            className={`inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl px-2 text-moss transition-colors hover:bg-paper-sunk hover:text-ink active:scale-[0.97] sm:px-3 ${FOCUS_RING}`}
          >
            <ChevronLeftIcon className="h-5 w-5 shrink-0" />
            <span className="hidden text-meta whitespace-nowrap sm:inline">
              Back to conversations
            </span>
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="yord-title truncate">Saved</h1>
            <p className="yord-micro mt-0.5 min-h-4" aria-live="polite">
              {loading ? (
                <span className="sr-only">Loading saved messages…</span>
              ) : (
                `${messages.length} saved ${messages.length === 1 ? "message" : "messages"}`
              )}
            </p>
          </div>
          <IconButton
            label="Refresh saved messages"
            icon={<RetryIcon className="h-5 w-5" />}
            onClick={() => void load()}
            disabled={loading}
          />
        </header>

        <div className="px-5 pt-4 sm:px-8">
          <p className="yord-meta max-w-2xl">
            Messages you keep for later, across every source. Saving is local to
            this ppipac server and never tells the other network.
          </p>
        </div>

        {error ? (
          <div className="px-5 py-8 sm:px-8">
            <div className="yord-notice yord-notice-danger" role="alert">
              <p className="text-[15px] leading-[21px] font-medium text-ink">
                Saved messages could not load.
              </p>
              <p className="yord-micro mt-1 break-words text-danger">{error}</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="mt-4"
              onClick={() => void load()}
            >
              Try again
            </Button>
          </div>
        ) : loading ? (
          <div className="px-5 py-4 sm:px-8" aria-busy="true">
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="flex items-center gap-3 border-b border-rule py-3 last:border-b-0"
              >
                <div className="skeleton h-10 w-10 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="skeleton h-3.5 w-40 max-w-[55%]" />
                  <div className="skeleton h-3 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="px-5 py-12 sm:px-8">
            <div className="max-w-[330px]">
              <div
                className="mb-2.5 h-0.5 w-[26px] rounded-full bg-signal"
                aria-hidden="true"
              />
              <p className="yord-title text-[23px] leading-[32px]">
                Nothing saved yet.
              </p>
              <p className="yord-body mt-2 text-moss">
                Open a conversation, use the message menu, and choose “Save message”.
                Saved items then appear here with a jump back to their conversation.
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-4"
                onClick={() => void load()}
              >
                Refresh
              </Button>
            </div>
          </div>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-rule px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-8">
              {messages.map((message) => {
                const chat = chatById.get(message.chat_id);
                const source = chat ? chatSourceId(chat) : "whatsapp";
                const beta = message as BetaMessage;
                const label = chat?.title || "Unknown conversation";
                const removing = removingId === message.id;
                return (
                  <li key={message.id} className="flex items-start gap-2 py-3">
                    <Link
                      href={`/app/chat/${message.chat_id}`}
                      aria-label={`Open ${label}`}
                      className={`flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-xl py-1 transition-colors hover:bg-paper-raised active:scale-[0.995] ${FOCUS_RING}`}
                    >
                      <Avatar
                        name={label}
                        chatId={message.chat_id}
                        enabled={
                          chat
                            ? sourceHasProfilePhotos(source) ||
                              Boolean(chat.avatar_url)
                            : false
                        }
                        size={40}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="min-w-0 max-w-full truncate text-[16px] leading-[21px] font-medium text-ink">
                            {label}
                          </span>
                          <SourceBadge
                            source={source}
                            className="rounded-[var(--radius-compact)]"
                          />
                          <span
                            className="ml-auto shrink-0 text-micro leading-[15px] text-moss tabular-nums"
                            title="Message time on the source network"
                          >
                            Sent {new Date(message.timestamp).toLocaleString()}
                          </span>
                        </span>
                        <span className="yord-body mt-1 block whitespace-pre-wrap break-words text-ink">
                          {message.deleted
                            ? "Deleted message — content is retained privately on your server."
                            : messageSnippet(message) || "Attachment"}
                        </span>
                        {message.media && !message.deleted ? (
                          <span className="yord-micro mt-1 block">
                            {message.media.kind} attachment
                            {message.media.view_once ? " · view once (archived)" : ""}
                          </span>
                        ) : null}
                        {beta.poll ? (
                          <span className="yord-micro mt-1 block">
                            Poll · {beta.poll.question}
                          </span>
                        ) : null}
                      </span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => void remove(message)}
                      disabled={removing}
                      aria-label="Remove from saved"
                      title={removing ? "Removing…" : "Saved"}
                      className={`inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl px-2 text-moss transition-colors hover:bg-paper-sunk hover:text-ink active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100 sm:px-2.5 ${FOCUS_RING}`}
                    >
                      <StarIcon className="h-[18px] w-[18px] shrink-0 text-signal" />
                      <span className="hidden text-micro sm:inline">
                        {removing ? "Removing…" : "Saved"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {nextOffset !== null ? (
              <div className="flex justify-center px-5 py-5 sm:px-8">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {loadingMore ? "Loading…" : "Load older saved messages"}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
