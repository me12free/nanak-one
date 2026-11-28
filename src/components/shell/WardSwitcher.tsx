"use client";

import { usePathname, useRouter } from "next/navigation";
import { useId } from "react";

export function WardSwitcher({ wards, lastWardId }: { wards: { id: string; name: string; code: string }[]; lastWardId?: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const fromPath = /^\/wards\/([^/]+)/.exec(pathname)?.[1] ?? null;
  const currentWardId = fromPath ?? lastWardId ?? null;
  const id = useId();
  if (wards.length === 0) return null;
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <label htmlFor={id} className="sr-only">
        Ward
      </label>
      <select
        id={id}
        value={currentWardId ?? ""}
        onChange={(e) => {
          const v = e.target.value;
          if (!v) return;
          document.cookie = `rr_ward=${encodeURIComponent(v)}; path=/; max-age=2592000; samesite=lax`;
          router.push(`/wards/${v}`);
        }}
        className="select h-9 min-h-9 w-full min-w-0 truncate py-1 pr-8 text-[0.8125rem] font-semibold max-md:min-h-11"
      >
        {!currentWardId && (
          <option value="" disabled>
            Choose ward
          </option>
        )}
        {wards.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
    </div>
  );
}
