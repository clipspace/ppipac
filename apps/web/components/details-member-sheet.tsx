"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatParticipant } from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import {
  CopyIcon,
  DetailNotice,
  DetailRow,
  PhoneIcon,
  ServerIcon,
  UserIcon,
  UsersIcon,
} from "@/components/details-ui";
import {
  dialablePhone,
  digitsOnly,
  isNetworkContact,
  memberDisplayName,
  memberPhone,
  memberRoleLabel,
} from "@/components/details-api";
import { Modal } from "@/components/ui/dialog";
import { ShareIcon } from "@/components/ui/icons";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import type { ChatSource } from "@/lib/beta";
import { useI18n } from "@/lib/i18n";
import {
  buildContactSharePayload,
  shareOrCopy,
} from "@/lib/share";

interface MemberSheetProps {
  chatId: string;
  source: ChatSource;
  participant: ChatParticipant | null;
  onClose: () => void;
  /** WhatsApp direct call, when the parent can resolve one for this member. */
  onCall?: ((phone: string) => void) | null;
}

/**
 * Compact contact sheet for one group member. It carries only actions the
 * browser/server can actually perform: copy the number or handle; no fake DM.
 */
export function MemberSheet({
  chatId,
  source,
  participant,
  onClose,
  onCall,
}: MemberSheetProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastParticipant = useRef<ChatParticipant | null>(null);
  if (participant) lastParticipant.current = participant;
  const active = participant ?? lastParticipant.current;

  useEffect(() => {
    setCopied(null);
    setError(null);
  }, [participant?.id]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 2400);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!active) return null;

  const name = memberDisplayName(active);
  const phone = memberPhone(active);
  const role = memberRoleLabel(active.admin);
  const network = isNetworkContact(active.id);
  const photosEnabled = sourceHasProfilePhotos(source);
  const callable = network && source === "whatsapp" ? dialablePhone(phone) : null;

  async function copy(value: string, label: string) {
    setError(null);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      setError("The browser did not allow copying.");
    }
  }

  async function shareContact() {
    setError(null);
    setCopied(null);
    const result = await shareOrCopy(
      buildContactSharePayload({
        name,
        phone,
        username: network ? null : (active?.id ?? null),
      }),
    );
    if (result === "copied") setCopied(t("share.copied"));
    else if (result === "failed") setError(t("share.failed"));
  }

  return (
    <Modal
      open={participant !== null}
      onClose={onClose}
      title={name}
      description={phone ?? undefined}
      width="sm"
    >
      <div className="space-y-4">
        <div className="flex flex-col items-center gap-2 pb-1 text-center">
          <Avatar
            name={name}
            size={96}
            chatId={chatId}
            senderId={active.id}
            enabled={photosEnabled}
            label={name}
            eager
            viewable
          />
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-micro font-medium ${
                active.admin
                  ? "bg-accent-tint-10 text-signal"
                  : "border border-rule text-moss"
              }`}
            >
              {active.admin ? (
                <UsersIcon className="h-3 w-3" />
              ) : (
                <UserIcon className="h-3 w-3" />
              )}
              {role}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-rule px-2 py-0.5 text-micro text-moss">
              <ServerIcon className="h-3 w-3" />
              {network ? "Chat network contact" : "ppipac account"}
            </span>
          </div>
        </div>

        <hr className="yord-divider" />

        {phone ? (
          <div className="yord-row-list">
            {callable && onCall ? (
              <DetailRow
                icon={<PhoneIcon />}
                title="Call on WhatsApp"
                subtitle={phone}
                onClick={() => onCall(callable)}
              />
            ) : null}
            <DetailRow
              icon={<CopyIcon />}
              title="Copy phone number"
              subtitle={phone}
              onClick={() =>
                void copy(digitsOnly(phone), "Phone number copied.")
              }
            />
          </div>
        ) : null}

        {!network ? (
          <div className="yord-row-list">
            <DetailRow
              icon={<CopyIcon />}
              title="Copy username"
              subtitle={active.id}
              onClick={() => void copy(active.id, "Username copied.")}
            />
          </div>
        ) : null}

        <div className="yord-row-list">
          <DetailRow
            icon={<ShareIcon />}
            title={t("share.contact")}
            subtitle={phone ?? (!network ? active.id : name)}
            onClick={() => void shareContact()}
          />
        </div>

        {!phone ? (
          <DetailNotice tone="plain">
            No phone number on this contact.
          </DetailNotice>
        ) : null}
        {network ? (
          <DetailNotice tone="plain">
            This member is on the chat network; direct messages open from their
            own app.
          </DetailNotice>
        ) : null}
        {copied ? (
          <p role="status" className="text-meta text-signal">
            {copied}
          </p>
        ) : null}
        {error ? (
          <DetailNotice tone="danger" role="alert">
            {error}
          </DetailNotice>
        ) : null}
      </div>
    </Modal>
  );
}
