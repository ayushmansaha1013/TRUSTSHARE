"use client";

import { useRef } from "react";
import { KeyRound, Lock, ShieldCheck } from "lucide-react";

/**
 * Interactive pointer-tracking 3D Vault stage.
 * Updates CSS custom properties directly on the DOM node (zero React re-renders per frame).
 */
export default function VaultVisual3D() {
  const stageRef = useRef<HTMLDivElement>(null);

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width; // 0..1
    const py = (e.clientY - rect.top) / rect.height; // 0..1

    const ry = (px - 0.5) * 32; // -16deg .. +16deg
    const rx = (0.5 - py) * 26; // -13deg .. +13deg

    el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
    el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
    el.style.setProperty("--sx", `${(-ry * 1.4).toFixed(1)}px`);
    el.style.setProperty("--sy", `${(rx * 1.4 + 22).toFixed(1)}px`);
    el.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
    el.style.setProperty("--dial-rot", `${((px - 0.5) * 45).toFixed(1)}deg`);
    el.setAttribute("data-hover", "true");
  };

  const handleLeave = () => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--rx", "9deg");
    el.style.setProperty("--ry", "-14deg");
    el.style.setProperty("--sx", "16px");
    el.style.setProperty("--sy", "28px");
    el.style.setProperty("--gx", "28%");
    el.style.setProperty("--gy", "20%");
    el.style.setProperty("--dial-rot", "0deg");
    el.removeAttribute("data-hover");
  };

  return (
    <div
      ref={stageRef}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      aria-hidden="true"
      className="vault-stage group relative my-6 h-72 w-full max-w-[390px] select-none cursor-grab active:cursor-grabbing"
      style={
        {
          "--rx": "9deg",
          "--ry": "-14deg",
          "--sx": "16px",
          "--sy": "28px",
          "--gx": "28%",
          "--gy": "20%",
          "--dial-rot": "0deg",
        } as React.CSSProperties
      }
    >
      {/* Dynamic ground shadow that shifts opposite the 3D tilt */}
      <div
        className="vault-shadow pointer-events-none absolute left-10 right-10 bottom-3 h-10 rounded-full blur-2xl"
        style={{
          background: "radial-gradient(closest-side, rgba(15,36,61,0.30), transparent 72%)",
          transform: "translate3d(var(--sx), var(--sy), 0)",
        }}
      />

      {/* 3D Tilt Assembly */}
      <div className="vault-assembly relative h-full w-full">
        {/* Layer 1 (Backplate): Deep machined navy cryptographic chassis */}
        <div
          className="absolute inset-x-4 top-6 bottom-8 rounded-[26px] border border-slate-700/70 bg-gradient-to-br from-[#0f243d] via-[#173254] to-[#0b192c] shadow-[0_24px_50px_-18px_rgba(15,23,42,0.55)]"
          style={{ transform: "translateZ(-28px)" }}
        >
          <div className="flex items-center justify-between px-5 pt-4 text-[10px] font-medium text-slate-300/80">
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-3 h-3 text-emerald-400" />
              HKDF-SHA256 Key Wrap
            </span>
            <span className="font-mono text-emerald-300/80">KEK v1</span>
          </div>
        </div>

        {/* Layer 2 (Main Body): Precision glass/metallic vault door */}
        <div
          className="vault-door absolute inset-x-1 top-12 bottom-6 rounded-[24px] border border-white/90 bg-gradient-to-br from-white via-[#f8fafc] to-[#eef2f7] p-5 overflow-hidden shadow-[0_1px_0_rgba(255,255,255,1)_inset,0_26px_48px_-16px_rgba(15,36,61,0.28)]"
          style={{ transform: "translateZ(16px)" }}
        >
          {/* Specular light sheen following pointer */}
          <div
            className="pointer-events-none absolute inset-0 opacity-80 transition-opacity duration-200"
            style={{
              background:
                "radial-gradient(240px circle at var(--gx) var(--gy), rgba(255,255,255,0.92), rgba(30,58,95,0.03) 55%, transparent 75%)",
            }}
          />

          <div className="relative flex items-center justify-between gap-4">
            {/* Machined 3D Vault Dial */}
            <div className="relative w-20 h-20 shrink-0 rounded-full bg-gradient-to-br from-slate-100 to-slate-200/90 border border-white shadow-[0_10px_22px_-8px_rgba(15,36,61,0.35),inset_0_2px_4px_rgba(255,255,255,0.9)] flex items-center justify-center">
              <div
                className="vault-dial absolute inset-1.5 rounded-full border-2 border-dashed border-[#1e3a5f]/35"
                style={{ transform: "rotate(var(--dial-rot))" }}
              />
              <div className="w-11 h-11 rounded-full bg-gradient-to-br from-[#1e3a5f] to-[#0f243d] text-white flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(15,36,61,0.6)]">
                <Lock className="w-5 h-5" />
              </div>
            </div>

            {/* File Seal Info */}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="text-xs font-medium text-neutral-500">Encrypted object</div>
              <div className="text-sm font-bold text-neutral-900 truncate">
                Quarterly_Brief.enc
              </div>
              <div className="h-1.5 w-full rounded-full bg-neutral-200/80 overflow-hidden">
                <div className="h-full w-full rounded-full bg-gradient-to-r from-[#1e3a5f] to-emerald-500" />
              </div>
              <div className="flex items-center justify-between text-[11px] text-neutral-500 pt-0.5">
                <span>Unique 256-bit DEK</span>
                <span className="font-mono text-neutral-700">0.44 ms</span>
              </div>
            </div>
          </div>

          <div className="relative mt-4 pt-3 border-t border-neutral-200/80 flex items-center justify-between text-[11px] text-neutral-500">
            <span>Zero plaintext in cloud storage</span>
            <span className="font-semibold text-[#1e3a5f]">AES-256-GCM</span>
          </div>
        </div>

        {/* Layer 3 (Floating Front Chip): High-parallax verification badge */}
        <div
          className="absolute right-0 top-3 rounded-xl border border-emerald-200 bg-white/95 backdrop-blur px-3.5 py-2 shadow-[0_16px_30px_-10px_rgba(5,150,105,0.35)] flex items-center gap-2"
          style={{ transform: "translateZ(56px)" }}
        >
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span className="text-xs font-semibold text-neutral-900">Tamper-Proof</span>
        </div>
      </div>
    </div>
  );
}
