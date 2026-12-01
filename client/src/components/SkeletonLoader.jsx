export function PageSkeleton() {
  return (
    <div className="max-w-7xl mx-auto p-4 md:p-8 space-y-6 animate-pulse">
      <div className="h-24 bg-white border border-[#E0D4F7] rounded-2xl p-6 flex items-center justify-between">
        <div className="space-y-3 w-1/2">
          <div className="h-6 bg-[#E8DEFB] rounded-lg w-2/3" />
          <div className="h-4 bg-[#FAF8FE] rounded-lg w-1/2" />
        </div>
        <div className="h-10 w-32 bg-[#E8DEFB] rounded-xl" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <div key={n} className="h-40 bg-white border border-[#E0D4F7] rounded-2xl p-6 space-y-4">
            <div className="h-4 bg-[#E8DEFB] rounded w-1/3" />
            <div className="h-8 bg-[#FAF8FE] rounded w-1/2" />
            <div className="h-3 bg-[#FAF8FE] rounded w-2/3" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 6 }) {
  return (
    <div className="bg-white border border-[#E0D4F7] rounded-2xl p-6 space-y-3 animate-pulse">
      <div className="h-6 bg-[#E8DEFB] rounded w-1/4 mb-4" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-12 bg-[#FAF8FE] rounded-xl w-full" />
      ))}
    </div>
  );
}
