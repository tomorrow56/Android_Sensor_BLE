import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { LucideIcon } from "lucide-react";

interface AxisData {
  x: number;
  y: number;
  z: number;
}

interface AxisSensorCardProps {
  title: string;
  icon: LucideIcon;
  data?: AxisData;
  unit?: string;
  className?: string;
  color?: "cyan" | "purple" | "amber" | "green" | "red" | "default";
}

export function AxisSensorCard({
  title,
  icon: Icon,
  data,
  unit,
  className,
  color = "default"
}: AxisSensorCardProps) {

  const iconColorStyles = {
    default: "text-muted-foreground",
    cyan: "text-[oklch(0.6_0.15_250)]",
    purple: "text-[oklch(0.65_0.2_300)]",
    amber: "text-[oklch(0.7_0.18_80)]",
    green: "text-[oklch(0.6_0.15_150)]",
    red: "text-[oklch(0.6_0.15_20)]",
  };

  const formatValue = (val: number | undefined) => {
    if (val === undefined) return "--";
    return val.toFixed(2);
  };

  return (
    <Card className={cn("backdrop-blur-md bg-card/50 border-white/10 shadow-lg transition-all duration-300 hover:shadow-primary/20 hover:border-primary/30", className)}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground font-mono tracking-wider uppercase">
          {title}
        </CardTitle>
        <Icon className={cn("h-4 w-4", iconColorStyles[color])} />
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-2 mt-2">
          <div className="flex flex-col">
            <span className="text-[10px] text-muted-foreground font-mono uppercase">X-Axis</span>
            <span className="text-lg font-bold font-mono text-foreground">{formatValue(data?.x)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] text-muted-foreground font-mono uppercase">Y-Axis</span>
            <span className="text-lg font-bold font-mono text-foreground">{formatValue(data?.y)}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-[10px] text-muted-foreground font-mono uppercase">Z-Axis</span>
            <span className="text-lg font-bold font-mono text-foreground">{formatValue(data?.z)}</span>
          </div>
        </div>
        {unit && <div className="mt-2 text-xs text-muted-foreground text-right font-mono">{unit}</div>}
      </CardContent>
    </Card>
  );
}
