import { RequireAuth } from "@/components/auth/require-auth";
import { Workspace } from "@/components/workspace";

export default async function ChatPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <RequireAuth>
      <Workspace chatId={id} />
    </RequireAuth>
  );
}
