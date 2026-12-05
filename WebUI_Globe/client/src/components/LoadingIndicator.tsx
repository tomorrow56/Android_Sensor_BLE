/* Loading indicator with cosmic theme
 * Displays when fetching country information
 */

export default function LoadingIndicator() {
  return (
    <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40">
      <div className="holographic-panel rounded-xl p-6 flex flex-col items-center gap-3">
        <div className="relative w-12 h-12">
          <div className="absolute inset-0 border-4 border-primary/30 rounded-full"></div>
          <div className="absolute inset-0 border-4 border-transparent border-t-primary rounded-full animate-spin"></div>
        </div>
        <div className="text-sm text-muted-foreground">国情報を取得中...</div>
      </div>
    </div>
  );
}
