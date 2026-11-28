import type { Metadata } from "next";
import { ForbiddenPanel } from "@/components/ui/States";

export const metadata: Metadata = { title: "No access" };

export default function ForbiddenPage() {
  return <ForbiddenPanel />;
}
