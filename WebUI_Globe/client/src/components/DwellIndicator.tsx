/* Dwell Indicator - Circular progress bar around crosshair
 * Shows visual countdown until country info is displayed
 * Cosmic Exploration Design: Glowing cyan ring with smooth animation
 */

interface DwellIndicatorProps {
  progress: number; // 0 to 1 (0% to 100%)
  isActive: boolean;
}

export default function DwellIndicator({
  progress,
  isActive,
}: DwellIndicatorProps) {
  if (!isActive) return null;

  // Calculate circle parameters
  const size = 120;
  const strokeWidth = 3;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - progress * circumference;

  return (
    <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none z-30">
      <svg width={size} height={size} className="transform -rotate-90">
        {/* Background circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="oklch(0.35 0.10 240 / 30%)"
          strokeWidth={strokeWidth}
          fill="none"
        />

        {/* Progress circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="oklch(0.70 0.20 195)"
          strokeWidth={strokeWidth}
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-all duration-200 ease-linear"
          style={{
            filter: "drop-shadow(0 0 8px oklch(0.70 0.20 195 / 60%))",
          }}
        />

        {/* Pulsing glow effect */}
        {progress > 0.8 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius + 5}
            stroke="oklch(0.70 0.20 195)"
            strokeWidth={1}
            fill="none"
            className="animate-ping"
            style={{
              opacity: (progress - 0.8) * 5, // Fade in during last 20%
            }}
          />
        )}
      </svg>

      {/* Center text showing percentage */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-center">
        <div
          className="text-xs font-bold font-display text-primary"
          style={{
            textShadow: "0 0 10px oklch(0.70 0.20 195 / 60%)",
          }}
        >
          {Math.round(progress * 100)}%
        </div>
      </div>
    </div>
  );
}
