"use client";

import { useEffect, useState } from "react";
import { isMuted, setMuted } from "./announce";

export function SoundToggle({ className = "btn btn-secondary btn-sm min-h-11" }: { className?: string }) {
  const [muted, setState] = useState(false);
  useEffect(() => setState(isMuted()), []);
  return (
    <button
      type="button"
      className={className}
      aria-pressed={!muted}
      onClick={() => {
        setMuted(!muted);
        setState(!muted);
      }}
    >
      {muted ? "Sound off" : "Sound on"}
    </button>
  );
}
