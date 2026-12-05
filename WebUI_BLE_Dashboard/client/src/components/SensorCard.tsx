import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { LucideIcon } from "lucide-react";

interface SensorCardProps {
  title: string;
  icon: LucideIcon;
  value: string | number;
  unit?: string;
  className?: string;
  trend?: "up" | "down" | "neutral";
  color?: "cyan" | "purple" | "amber" | "green" | "red" | "default";
  footer?: React.ReactNode;
}

export function SensorCard({
  title,
  icon: Icon,
  value,
  unit,
  className,
  color = "default",
  footer
}: SensorCardProps) {

  const colorStyles = {
    default: "text-foreground",
    cyan: "text-[oklch(0.6_0.15_250)]",
    purple: "text-[oklch(0.65_0.2_300)]",
    amber: "text-[oklch(0.7_0.18_80)]",
    green: "text-[oklch(0.6_0.15_150)]",
    red: "text-[oklch(0.6_0.15_20)]",
  };

  const iconColorStyles = {
    default: "text-muted-foreground",
    cyan: "text-[oklch(0.6_0.15_250)]",
    purple: "text-[oklch(0.65_0.2_300)]",
    amber: "text-[oklch(0.7_0.18_80)]",
    green: "text-[oklch(0.6_0.15_150)]",
    red: "text-[oklch(0.6_0.15_20)]",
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
        <div className="flex items-baseline space-x-2">
          <div className={cn("text-2xl font-bold font-mono tracking-tight", colorStyles[color])}>
            {value}
          </div>
          {unit && <span className="text-xs text-muted-foreground font-mono">{unit}</span>}
        </div>
        {footer && <div className="mt-2">{footer}</div>}
      </CardContent>
    </Card>
  );
}
