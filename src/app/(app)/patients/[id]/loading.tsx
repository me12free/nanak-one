import { SkeletonRows } from "@/components/ui/States";

export default function Loading() {
  return (
    <div className="flex flex-col gap-4">
      <div className="skeleton h-[104px] rounded-xl" />
      <div className="skeleton h-11 w-80 max-w-full" />
      <SkeletonRows rows={4} label="Loading patient" />
    </div>
  );
}
