"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Chat, Message } from "@ppipac/contracts";

import { RequireAuth } from "@/components/auth/require-auth";
import { ControlRoom } from "@/components/control-room";
import { SourceBadge } from "@/components/source-badge";
import { Button } from "@/components/ui/button";
import { StarIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
import { chatSourceId, type BetaMessage } from "@/lib/beta";
import { messageSnippet } from "@/lib/format";

const SAVED_PAGE_SIZE = 100;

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
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="m3-page mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-10">
        <header className="border-b border-outline-variant pb-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-headline-medium text-on-surface">Saved</h1>
            <Link
              href="/app"
              className="m3-state inline-flex min-h-8 items-center rounded-full px-2 text-label-large text-primary underline underline-offset-4"
            >
              Back to conversations
            </Link>
          </div>
          <p className="mt-1 max-w-2xl text-body-medium text-on-surface-variant">
            Messages you keep for later, across every source. Saving is local to
            this ppipac server and never tells the other network.
          </p>
          <p className="mt-2 text-body-small text-on-surface-variant" aria-live="polite">
            {loading
              ? "Reading saved messages…"
              : `${messages.length} saved ${messages.length === 1 ? "message" : "messages"}`}
          </p>
        </header>

        {error ? (
          <div className="py-10">
            <p className="text-title-small text-on-surface">Saved messages could not load.</p>
            <p className="mt-1 text-body-small text-on-surface-variant">{error}</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : loading ? (
          <div className="space-y-4 py-8" aria-busy="true">
            <div className="skeleton h-4 w-48" />
            <div className="skeleton h-16 w-full" />
            <div className="skeleton h-16 w-full" />
          </div>
        ) : messages.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-title-large text-on-surface">Nothing saved yet.</p>
            <p className="mx-auto mt-2 max-w-md text-body-medium text-on-surface-variant">
              Open a conversation, use the message menu, and choose “Save message”.
              Saved items then appear here with a jump back to their conversation.
            </p>
            <Button variant="secondary" size="sm" className="mt-4" onClick={() => void load()}>
              Refresh
            </Button>
          </div>
        ) : (
          <>
          <ul className="divide-y divide-outline-variant">
            {messages.map((message) => {
              const chat = chatById.get(message.chat_id);
              const source = chat ? chatSourceId(chat) : "whatsapp";
              const beta = message as BetaMessage;
              const label = chat?.title || "Unknown conversation";
              return (
                <li key={message.id} className="py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <SourceBadge source={source} />
                    <Link
                      href={`/app/chat/${message.chat_id}`}
                      className="m3-state min-h-8 max-w-full truncate rounded-full px-1 text-title-small text-primary underline underline-offset-4"
                    >
                      {label}
                    </Link>
                    <span
                      className="text-label-small text-on-surface-variant"
                      title="Message time on the source network"
                    >
                      Sent {new Date(message.timestamp).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => void remove(message)}
                      disabled={removingId === message.id}
                      aria-label="Remove from saved"
                      className="ml-auto inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-label-large text-primary disabled:opacity-38"
                    >
                      <StarIcon className="h-3.5 w-3.5 text-primary" />
                      {removingId === message.id ? "Removing…" : "Saved"}
                    </button>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap break-words text-body-medium text-on-surface">
                    {message.deleted
                      ? "Deleted message — content is retained privately on your server."
                      : messageSnippet(message) || "Attachment"}
                  </p>
                  {message.media && !message.deleted ? (
                    <p className="mt-1 text-label-small text-on-surface-variant">
                      {message.media.kind} attachment
                      {message.media.view_once ? " · view once (archived)" : ""}
                    </p>
                  ) : null}
                  {beta.poll ? (
                    <p className="mt-1 text-label-small text-on-surface-variant">
                      Poll · {beta.poll.question}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
            {nextOffset !== null ? (
              <div className="flex justify-center py-5">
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
