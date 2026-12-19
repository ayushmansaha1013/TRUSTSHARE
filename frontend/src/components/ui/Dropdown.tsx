"use client";

import { ReactNode, useEffect, useRef, useState } from "react";

export interface DropdownItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
}

interface DropdownProps {
  trigger: (open: boolean) => ReactNode;
  items: DropdownItem[];
  header?: ReactNode;
  align?: "left" | "right";
  widthClass?: string;
}

export default function Dropdown({
  trigger,
  items,
  header,
  align = "right",
  widthClass = "w-52",
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <div onClick={() => setOpen((p) => !p)}>{trigger(open)}</div>
      {open && (
        <div
          role="menu"
          className={`absolute ${align === "right" ? "right-0" : "left-0"} mt-2 ${widthClass} z-40 rounded-xl border border-neutral-200 bg-white shadow-xl py-1.5 animate-fade-in`}
        >
          {header && <div className="px-3.5 py-2 border-b border-neutral-100 mb-1">{header}</div>}
          {items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-left transition ${
                item.danger
                  ? "text-rose-600 hover:bg-rose-50"
                  : "text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
