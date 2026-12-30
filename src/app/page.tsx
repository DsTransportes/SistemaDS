"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useWms } from "@/components/providers/WmsProvider";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { getDefaultLandingRoute } from "@/lib/security/permissions";

export default function RootPage() {
  const router = useRouter();
  const { ready, currentUser } = useWms();

  useEffect(() => {
    if (!ready) return;
    if (!currentUser) {
      router.replace("/login");
    } else {
      router.replace(getDefaultLandingRoute(currentUser));
    }
  }, [ready, currentUser, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B1C26] text-white">
      <div className="flex flex-col items-center gap-4">
        <BrandLogo size="lg" />
        <p className="text-xs font-medium text-[#E6F4FD]">
          Carregando DS Transportes WMS...
        </p>
      </div>
    </div>
  );
}
