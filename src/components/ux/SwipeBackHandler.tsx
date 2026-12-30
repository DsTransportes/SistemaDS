"use client";

import React, { useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ChevronLeft } from "lucide-react";
import { triggerHapticTap } from "@/components/ux/TactileButton";

const ROOT_ROUTES = new Set(["/", "/login", "/conferente", "/admin/monitoramento"]);

export function SwipeBackHandler({
  children,
  fallbackHref,
}: {
  children: React.ReactNode;
  fallbackHref?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const edgeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [dragProgress, setDragProgress] = useState(0);

  const canSwipeBack = !ROOT_ROUTES.has(pathname);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!canSwipeBack) return;
    const t = e.touches[0];
    if (!t || t.clientX > 34) {
      edgeStartRef.current = null;
      return;
    }
    edgeStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = edgeStartRef.current;
    if (!start) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = Math.abs(t.clientY - start.y);
    if (dy > 55) {
      edgeStartRef.current = null;
      setDragProgress(0);
      return;
    }
    if (dx > 10) {
      setDragProgress(Math.min(1, dx / 95));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = edgeStartRef.current;
    edgeStartRef.current = null;
    if (!start) {
      setDragProgress(0);
      return;
    }
    const t = e.changedTouches[0];
    const dx = t ? t.clientX - start.x : 0;
    const dy = t ? Math.abs(t.clientY - start.y) : 0;
    setDragProgress(0);

    if (dx > 75 && dy < 55) {
      triggerHapticTap(15);
      if (typeof window !== "undefined" && window.history.length > 1) {
        router.back();
      } else if (fallbackHref) {
        router.push(fallbackHref);
      }
    }
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="relative min-h-full"
    >
      {dragProgress > 0.05 && (
        <div
          style={{
            opacity: dragProgress,
            transform: `translateX(${Math.round(dragProgress * 28)}px)`,
          }}
          className="pointer-events-none fixed left-0 top-1/2 z-50 -translate-y-1/2 flex items-center gap-1 rounded-r-full bg-[#0095EB] px-3 py-2 text-xs font-bold text-white shadow-lg"
        >
          <ChevronLeft className="h-4 w-4" />
          <span>Voltar</span>
        </div>
      )}

      <motion.div
        key={pathname}
        initial={{ opacity: 0.92, x: 12 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
      >
        {children}
      </motion.div>
    </div>
  );
}
