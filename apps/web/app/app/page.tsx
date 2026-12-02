"use client";

import { RequireAuth } from "@/components/auth/require-auth";
import { Workspace } from "@/components/workspace";

export default function AppPage() {
  return (
    <RequireAuth>
      <Workspace chatId={null} />
    </RequireAuth>
  );
}
