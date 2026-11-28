import { SkeletonGrid } from "@/components/ui/States";

export default function Loading() {
  return (
    <>
      <div className="mb-5">
        <div className="skeleton h-4 w-24" />
        <div className="skeleton mt-2 h-8 w-56" />
      </div>
      <SkeletonGrid cards={8} label="Loading ward" />
    </>
  );
}
