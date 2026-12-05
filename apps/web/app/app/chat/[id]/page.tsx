import { RequireAuth } from "@/components/auth/require-auth";
import { Workspace } from "@/components/workspace";

export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string | string[] }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const messageId =
    typeof query.message === "string" ? query.message : null;
  return (
    <RequireAuth>
      <Workspace chatId={id} messageId={messageId} />
    </RequireAuth>
  );
}
