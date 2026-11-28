"use client";

import { Banner } from "@/components/ui/Banner";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl py-10">
      <Banner
        tone="danger"
        role="alert"
        title="This page could not load."
        action={
          <button type="button" className="btn btn-secondary" onClick={reset}>
            Try again
          </button>
        }
      >
        Can&apos;t reach the server or something went wrong. Check the connection and try again.
      </Banner>
    </div>
  );
}
