"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

import { AutoLock } from "@/components/auto-lock";
import { LoadingScreen } from "@/components/loading-screen";
import { useInstance } from "@/components/instance-provider";
import { useAuth } from "@/components/providers";
import { rememberReturnTo } from "@/lib/storage";

/** Authenticated pages: signed out goes to login, locked goes to unlock. */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const { instance } = useInstance();
  const router = useRouter();
  const pathname = usePathname();
  const setupRequired = instance?.setup_complete === false;

  useEffect(() => {
    if (status === "signedOut") {
      if (setupRequired) {
        router.replace("/setup");
      } else {
        rememberReturnTo(pathname);
        router.replace("/login");
      }
    } else if (status === "locked") {
      router.replace("/unlock");
    }
  }, [status, setupRequired, router, pathname]);

  if (status === "loading") {
    return <LoadingScreen label="Restoring your session…" />;
  }
  if (status === "signedOut") {
    return <LoadingScreen label="Taking you to sign in…" />;
  }
  if (status === "locked") {
    return <LoadingScreen label="The vault is locked. Taking you to unlock…" />;
  }
  return (
    <>
      {children}
      <AutoLock />
    </>
  );
}

/** Login and register: an existing session moves on to the workspace. */
export function GuestOnly({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const { instance, status: instanceStatus } = useInstance();
  const router = useRouter();
  const setupRequired = instance?.setup_complete === false;

  useEffect(() => {
    if (setupRequired) {
      router.replace("/setup");
      return;
    }
    if (status === "unlocked") router.replace("/app");
    else if (status === "locked") router.replace("/unlock");
  }, [status, setupRequired, router]);

  if (status === "loading" || instanceStatus === "loading") {
    return <LoadingScreen label="Restoring your session…" />;
  }
  if (setupRequired) {
    return <LoadingScreen label="This server needs an owner. Opening setup…" />;
  }
  if (status === "unlocked") {
    return <LoadingScreen label="Opening your workspace…" />;
  }
  if (status === "locked") {
    return <LoadingScreen label="Taking you to unlock…" />;
  }
  return <>{children}</>;
}

/** Unlock: signed out goes to login, an unlocked vault goes to the app. */
export function LockedOnly({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "signedOut") router.replace("/login");
    else if (status === "unlocked") router.replace("/app");
  }, [status, router]);

  if (status === "loading") {
    return <LoadingScreen label="Restoring your session…" />;
  }
  if (status === "signedOut") {
    return <LoadingScreen label="Taking you to sign in…" />;
  }
  if (status === "unlocked") {
    return <LoadingScreen label="Opening your workspace…" />;
  }
  return <>{children}</>;
}
