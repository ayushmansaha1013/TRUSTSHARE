"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getStoredUser } from "@/lib/api";
import { getHomeRoute } from "@/lib/roles";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    const token = localStorage.getItem("ts_access_token");
    if (!token) {
      router.replace("/login");
      return;
    }
    const user = getStoredUser();
    router.replace(getHomeRoute(user?.role));
  }, [router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-neutral-50 text-neutral-500">
      Loading TrustShare...
    </div>
  );
}
