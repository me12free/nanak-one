export default function Loading() {
  return (
    <div className="flex flex-col gap-4">
      <div className="skeleton h-[104px] rounded-lg" />
      <div className="skeleton h-10 w-96 max-w-full" />
      <div className="skeleton h-[420px]" />
      <span className="sr-only" role="status">Loading patient</span>
    </div>
  );
}
