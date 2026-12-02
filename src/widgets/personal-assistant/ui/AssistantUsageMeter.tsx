"use client";

import { Gauge } from "lucide-react";
import type { AssistantUsage } from "@/entities/agent/model/types";
import { cn } from "@/shared/lib/utils";

interface AssistantUsageMeterProps {
	usage: AssistantUsage | null | undefined;
	className?: string;
}

interface Bar {
	label: string;
	hint: string;
	remaining: number;
	limit: number;
	reset?: string;
}

function toBars(usage: AssistantUsage): Bar[] {
	const bars: Bar[] = [];
	if (typeof usage.requestsRemaining === "number" && typeof usage.requestsLimit === "number" && usage.requestsLimit > 0) {
		bars.push({ label: "الطلبات", hint: "لكل يوم", remaining: usage.requestsRemaining, limit: usage.requestsLimit, reset: usage.requestsReset });
	}
	if (typeof usage.tokensRemaining === "number" && typeof usage.tokensLimit === "number" && usage.tokensLimit > 0) {
		bars.push({ label: "التوكنز", hint: "لكل دقيقة", remaining: usage.tokensRemaining, limit: usage.tokensLimit, reset: usage.tokensReset });
	}
	return bars;
}

/** Shows the provider's advertised remaining budget. It is a snapshot, not an enforced quota. */
export function AssistantUsageMeter({ usage, className }: AssistantUsageMeterProps) {
	if (!usage) return null;
	const bars = toBars(usage);
	if (bars.length === 0) return null;

	return (
		<section aria-label="Assistant usage limits" dir="rtl" className={cn("rounded-xl border bg-background/70 p-3", className)}>
			<h3 className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
				<Gauge className="size-3.5 text-primary" aria-hidden="true" />
				حدود الاستخدام المتبقية
			</h3>
			<div className="space-y-2.5">
				{bars.map((bar) => {
					const percent = Math.max(0, Math.min(100, Math.round((bar.remaining / bar.limit) * 100)));
					const low = percent <= 15;
					const medium = !low && percent <= 40;
					return (
						<div key={bar.label}>
							<div className="mb-1 flex items-baseline justify-between gap-2 text-[11px]">
								<span className="font-medium text-foreground">
									{bar.label} <span className="font-normal text-muted-foreground">{bar.hint}</span>
								</span>
								<span className={cn("tabular-nums", low ? "font-semibold text-destructive" : "text-muted-foreground")}>
									{bar.remaining.toLocaleString("en-US")} / {bar.limit.toLocaleString("en-US")}
								</span>
							</div>
							<div
								role="progressbar"
								aria-label={`${bar.label} ${bar.hint}`}
								aria-valuenow={percent}
								aria-valuemin={0}
								aria-valuemax={100}
								className="h-1.5 overflow-hidden rounded-full bg-muted"
							>
								<div
									className={cn(
										"h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
										low ? "bg-destructive" : medium ? "bg-amber-500" : "bg-primary",
									)}
									style={{ width: `${percent}%` }}
								/>
							</div>
							{bar.reset && <p className="mt-1 text-[10px] text-muted-foreground">يتجدد خلال {bar.reset}</p>}
						</div>
					);
				})}
			</div>
		</section>
	);
}
