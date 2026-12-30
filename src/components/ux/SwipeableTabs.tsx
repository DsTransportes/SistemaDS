"use client";

import React, { useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { triggerHapticTap } from "@/components/ux/TactileButton";

export interface SwipeTabItem {
  id: string;
  label: string;
  badge?: number | string;
  icon?: React.ReactNode;
  content: React.ReactNode;
}

interface SwipeableTabsProps {
  tabs: SwipeTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  layoutId?: string;
}

export function SwipeableTabs({
  tabs,
  activeId,
  onChange,
  layoutId = "ds-swipe-tab-indicator",
}: SwipeableTabsProps) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId)
  );
  const currentTab = tabs[activeIndex] ?? tabs[0];

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    // Deixar borda esquerda (<= 34px) livre para o gesto Swipe-to-Back
    if (t.clientX <= 34) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 55 || Math.abs(dy) > Math.abs(dx) * 0.75) return;

    if (dx < 0 && activeIndex < tabs.length - 1) {
      triggerHapticTap(12);
      onChange(tabs[activeIndex + 1].id);
    } else if (dx > 0 && activeIndex > 0) {
      triggerHapticTap(12);
      onChange(tabs[activeIndex - 1].id);
    }
  };

  return (
    <div className="space-y-4">
      {/* Barra de Abas com Indicador Deslizante */}
      <div className="relative flex items-center gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xs">
        {tabs.map((tab) => {
          const active = tab.id === currentTab?.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                triggerHapticTap(12);
                onChange(tab.id);
              }}
              className={`relative flex flex-1 min-w-[96px] items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs sm:text-sm font-semibold transition-colors z-10 ${
                active
                  ? "text-[#0B1C26]"
                  : "text-[#64748B] hover:text-[#0B1C26]"
              }`}
            >
              {active && (
                <motion.span
                  layoutId={layoutId}
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute inset-0 -z-10 rounded-xl bg-[#E6F4FD] ring-1 ring-[#0095EB]/30"
                />
              )}
              {active && (
                <motion.span
                  layoutId={`${layoutId}-underline`}
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute bottom-0.5 inset-x-4 h-0.5 rounded-full bg-[#0095EB]"
                />
              )}
              {tab.icon}
              <span className="whitespace-nowrap">{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    active
                      ? "bg-[#0095EB] text-white"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Conteúdo Deslizável */}
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="overflow-hidden"
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={currentTab?.id}
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -18 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            {currentTab?.content}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
