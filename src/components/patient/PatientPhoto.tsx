"use client";

import { useState } from "react";

export function PatientPhoto({
  patientId,
  hasPhoto,
  bedLabel,
  size = 48,
  alt,
}: {
  patientId: string;
  hasPhoto: boolean;
  bedLabel?: string | null;
  size?: number;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!hasPhoto || failed) {
    return (
      <span
        className="tabular grid flex-none place-items-center rounded-lg border border-line bg-surface-2 text-sm font-bold text-muted"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        {bedLabel ?? "?"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/patients/${patientId}/photo`}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="flex-none rounded-lg border border-line bg-surface-2 object-cover"
      style={{ width: size, height: size }}
    />
  );
}
