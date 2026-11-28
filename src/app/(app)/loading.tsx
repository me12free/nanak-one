import { SkeletonRows } from "@/components/ui/States";

export default function Loading() {
  return (
    <>
      <div className="mb-5">
        <div className="skeleton h-4 w-28" />
        <div className="skeleton mt-2 h-8 w-64 max-w-full" />
      </div>
      <SkeletonRows rows={5} />
    </>
  );
}
