import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { RegisterForm } from "@/components/register/RegisterForm";
import { requirePermission } from "../_server/page";

export const metadata: Metadata = { title: "Register" };

export default async function RegisterPage() {
  await requirePermission("patient.search");
  return (
    <>
      <PageHeader title="Register a patient">Search before creating. The same person may already have a file under another spelling, name order or MRN.</PageHeader>
      <RegisterForm checkPath="/api/registrations/check" />
    </>
  );
}
