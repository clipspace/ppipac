import type { Metadata } from "next";

import { RequireAuth } from "@/components/auth/require-auth";
import { Workspace } from "@/components/workspace";

export const metadata: Metadata = {
  title: "Conversation",
};

function messageParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[value.length - 1] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string | string[] }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const messageId = messageParam(query.message);
  return (
    <div className="min-h-dvh bg-paper font-sans text-ink">
      <RequireAuth>
        <Workspace chatId={id} messageId={messageId} />
      </RequireAuth>
    </div>
  );
}
