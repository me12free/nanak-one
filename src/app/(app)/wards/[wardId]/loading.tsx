import { SkeletonGrid } from "@/components/ui/States";

export default function Loading() {
  return (
    <>
      <div className="mb-5 border-b border-line pb-4">
        <div className="skeleton h-3 w-40" />
        <div className="skeleton mt-3 h-7 w-56" />
        <div className="skeleton mt-2 h-3 w-64" />
      </div>
      <div className="skeleton mb-5 hidden h-[62px] sm:block" />
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div>
          <div className="skeleton mb-3 h-[38px] w-full sm:max-w-xs" />
          <SkeletonGrid cards={9} label="Loading ward" />
        </div>
        <div className="skeleton mt-6 hidden h-80 lg:mt-0 lg:block" />
      </div>
    </>
  );
}
