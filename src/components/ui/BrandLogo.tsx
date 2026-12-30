"use client";

import React from "react";
import Image from "next/image";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  framed?: boolean;
  subtitle?: string;
}

export function BrandLogo({
  size = "md",
  framed = true,
  subtitle,
}: BrandLogoProps) {
  const heightCls =
    size === "lg" ? "h-16" : size === "sm" ? "h-8" : "h-11";

  return (
    <div className="inline-flex items-center gap-3">
      <div
        className={
          framed
            ? "flex items-center justify-center rounded-xl bg-white px-2.5 py-1.5 shadow-sm ring-1 ring-slate-200/80"
            : "flex items-center justify-center"
        }
      >
        <Image
          src="/images/ds-transportes-logo.png"
          alt="DS Transportes"
          width={260}
          height={154}
          priority
          className={`${heightCls} w-auto object-contain select-none`}
        />
      </div>
      {subtitle && (
        <div className="leading-tight">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#0095EB]">
            WMS Logístico
          </div>
          <div className="text-xs font-medium text-slate-300">{subtitle}</div>
        </div>
      )}
    </div>
  );
}
