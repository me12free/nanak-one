import { SkeletonRows } from "@/components/ui/States";

export default function Loading() {
  return (
    <>
      <div className="mb-5 border-b border-line pb-4">
        <div className="skeleton h-3 w-32" />
        <div className="skeleton mt-3 h-7 w-64 max-w-full" />
        <div className="skeleton mt-2 h-3 w-96 max-w-full" />
      </div>
      <SkeletonRows rows={6} />
    </>
  );
}
