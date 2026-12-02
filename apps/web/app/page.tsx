"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { LoadingScreen } from "@/components/loading-screen";
import { useInstance } from "@/components/instance-provider";
import { useAuth } from "@/components/providers";

export default function HomePage() {
  const { status } = useAuth();
  const { instance, status: instanceStatus } = useInstance();
  const router = useRouter();

  useEffect(() => {
    if (instanceStatus === "loading") return;
    if (instance?.setup_complete === false) {
      router.replace("/setup");
    } else if (status === "unlocked") router.replace("/app");
    else if (status === "locked") router.replace("/unlock");
    else if (status === "signedOut") router.replace("/login");
  }, [instance, instanceStatus, status, router]);

  return <LoadingScreen />;
}
