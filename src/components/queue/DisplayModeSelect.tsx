"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { api } from "@/components/api";
import { useToast } from "@/components/ui/Toast";

export function DisplayModeSelect({ servicePoint, mode }: { servicePoint: string; mode: "ticket_only" | "ticket_first_name" }) {
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(mode);
  const [busy, setBusy] = useState(false);
  return (
    <span className="flex items-center gap-1.5">
      <label htmlFor={id} className="text-[0.8125rem] text-muted">
        Display shows
      </label>
      <select
        id={id}
        className="select min-h-11 w-auto"
        value={value}
        disabled={busy}
        onChange={async (e) => {
          const next = e.target.value as typeof mode;
          setBusy(true);
          const res = await api(`/api/queues/${encodeURIComponent(servicePoint)}/display`, { body: { mode: next } });
          setBusy(false);
          if (!res.ok) return toast.push({ tone: "error", message: res.message });
          setValue(next);
          toast.push({ tone: "success", message: next === "ticket_only" ? "The display shows ticket numbers only." : "The display shows ticket and first name." });
          router.refresh();
        }}
      >
        <option value="ticket_only">Ticket only</option>
        <option value="ticket_first_name">Ticket and first name</option>
      </select>
    </span>
  );
}
