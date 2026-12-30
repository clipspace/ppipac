import type { Metadata } from "next";

import { RequireAuth } from "@/components/auth/require-auth";
import { Workspace } from "@/components/workspace";

export const metadata: Metadata = {
  title: "Conversations",
};

export default function AppPage() {
  return (
    <div className="min-h-dvh bg-paper font-sans text-ink">
      <RequireAuth>
        <Workspace chatId={null} />
      </RequireAuth>
    </div>
  );
}
