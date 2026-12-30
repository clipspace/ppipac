"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { ChatParticipant } from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import {
  DetailNotice,
  UserIcon,
  UsersIcon,
} from "@/components/details-ui";
import {
  groupMemberActions,
  groupMemberActionLabel,
  isGroupAdminRole,
  memberDisplayName,
  memberPhone,
  memberRoleLabel,
  participantMatchesSelf,
  type GroupMemberAction,
} from "@/components/details-api";
import { ConfirmDialog } from "@/components/ui/confirm";
import { MoreIcon, TrashIcon } from "@/components/ui/icons";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import type { ChatSource } from "@/lib/beta";

interface MembersTabProps {
  chatId: string;
  source: ChatSource;
  participants: ChatParticipant[];
  loading: boolean;
  error: string | null;
  selfIds?: readonly string[];
  selfRole?: ChatParticipant["admin"];
  busyId?: string | null;
  onOpenMember: (participant: ChatParticipant) => void;
  onMemberAction?: (
    participant: ChatParticipant,
    action: GroupMemberAction,
  ) => Promise<void> | void;
  /** Optional "Add member" row/editor rendered under the list for admins. */
  addControl?: ReactNode;
}

export function MembersTab({
  chatId,
  source,
  participants,
  loading,
  error,
  selfIds = [],
  selfRole = null,
  busyId = null,
  onOpenMember,
  onMemberAction,
  addControl,
}: MembersTabProps) {
  const [menuId, setMenuId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ChatParticipant | null>(
    null,
  );
  const photosEnabled = sourceHasProfilePhotos(source);
  const canAdmin = Boolean(onMemberAction) && isGroupAdminRole(selfRole);

  const sorted = useMemo(
    () =>
      [...participants].sort((a, b) => {
        const rank = (participant: ChatParticipant) =>
          participant.admin === "superadmin"
            ? 0
            : participant.admin
              ? 1
              : 2;
        const byRank = rank(a) - rank(b);
        if (byRank !== 0) return byRank;
        return memberDisplayName(a).localeCompare(memberDisplayName(b));
      }),
    [participants],
  );

  if (loading && sorted.length === 0) {
    return (
      <div className="space-y-1 py-1" aria-busy="true">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className="flex min-h-14 items-center gap-3 px-1"
            aria-hidden="true"
          >
            <div className="skeleton h-11 w-11 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="skeleton h-3 w-2/5 rounded" />
              <div className="skeleton h-2.5 w-1/4 rounded" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error ? (
        <DetailNotice tone="danger" role="alert">
          {error}
        </DetailNotice>
      ) : null}

      {sorted.length === 0 ? (
        <DetailNotice tone="plain">
          {loading ? "Loading members…" : "No members reported yet."}
        </DetailNotice>
      ) : (
        <ul className="space-y-1">
          {sorted.map((participant) => {
            const name = memberDisplayName(participant);
            const phone = memberPhone(participant);
            const role = memberRoleLabel(participant.admin);
            const actions = canAdmin
              ? groupMemberActions({ participant, selfIds, selfRole })
              : [];
            const menuOpen = menuId === participant.id;
            const busy = busyId === participant.id;
            const self = participantMatchesSelf(participant, selfIds);
            return (
              <li key={participant.id}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onOpenMember(participant)}
                    aria-label={`${name}, ${role}. Opens contact actions.`}
                    className="-mx-1 flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-control)] px-1 text-left transition-colors hover:bg-paper-sunk active:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] disabled:cursor-not-allowed disabled:opacity-45 xl:focus-visible:ring-offset-paper"
                  >
                    <Avatar
                      name={name}
                      size={44}
                      chatId={chatId}
                      senderId={participant.id}
                      enabled={photosEnabled}
                      eager
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.9375rem] leading-[1.35] text-ink">
                        {name}
                        {self ? (
                          <span className="ml-1 text-micro text-moss">
                            (you)
                          </span>
                        ) : null}
                      </span>
                      {phone && name !== phone ? (
                        <span className="block truncate text-micro text-moss">
                          {phone}
                        </span>
                      ) : null}
                    </span>
                    {participant.admin ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-tint-10 px-2 py-0.5 text-micro font-medium text-signal">
                        <UsersIcon className="h-3 w-3" />
                        {participant.admin === "superadmin" ? "Owner" : "Admin"}
                      </span>
                    ) : null}
                  </button>
                  {actions.length > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setMenuId(menuOpen ? null : participant.id)
                      }
                      disabled={busy}
                      aria-label={`Admin actions for ${name}`}
                      aria-expanded={menuOpen}
                      aria-haspopup="menu"
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-sheet)] disabled:opacity-45 xl:focus-visible:ring-offset-paper"
                    >
                      <MoreIcon className="h-[18px] w-[18px]" />
                    </button>
                  ) : null}
                </div>
                {menuOpen && actions.length > 0 ? (
                  <div
                    role="menu"
                    aria-label={`Admin actions for ${name}`}
                    className="ml-14 mt-1 overflow-hidden rounded-[var(--radius-card)] border border-rule bg-paper-raised"
                  >
                    {actions.map((action) => (
                      <button
                        key={action}
                        type="button"
                        role="menuitem"
                        disabled={busy}
                        onClick={() => {
                          setMenuId(null);
                          if (action === "remove") {
                            setRemoveTarget(participant);
                            return;
                          }
                          onMemberAction?.(participant, action);
                        }}
                        className={`flex min-h-11 w-full items-center gap-2.5 border-b border-rule px-3 text-left text-ui transition-colors last:border-b-0 hover:bg-paper-sunk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-signal disabled:opacity-45 ${
                          action === "remove" ? "text-danger" : "text-ink"
                        }`}
                      >
                        {action === "remove" ? (
                          <TrashIcon className="h-4 w-4" />
                        ) : (
                          <UserIcon className="h-4 w-4 text-moss" />
                        )}
                        {groupMemberActionLabel(action)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {addControl}

      <ConfirmDialog
        open={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        title={`Remove ${removeTarget ? memberDisplayName(removeTarget) : "member"}?`}
        description="They lose access to this group's new messages. You can add them back later."
        confirmLabel="Remove"
        tone="danger"
        onConfirm={async () => {
          if (!removeTarget) return;
          await onMemberAction?.(removeTarget, "remove");
          setRemoveTarget(null);
        }}
      />
    </div>
  );
}
