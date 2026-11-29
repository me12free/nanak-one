"use client";

import { useEffect, useRef } from "react";
import { announce } from "@/components/queue/announce";
import { SoundToggle } from "@/components/queue/SoundToggle";

/** Announces a ticket when it is newly called or recalled; the first render only records what is already on screen. */
export function DisplayAnnouncer({ calls }: { calls: { key: string; label: string; room: string | null }[] }) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(calls.map((c) => c.key));
      return;
    }
    const fresh = calls.filter((c) => !seen.current!.has(c.key));
    for (const c of fresh) seen.current.add(c.key);
    void (async () => {
      for (const c of fresh.reverse()) await announce(c.label, c.room);
    })();
  }, [calls]);
  return <SoundToggle className="rounded-md border border-white/30 px-3 py-1.5 text-[0.875rem] text-white hover:bg-white/10 min-h-11" />;
}
