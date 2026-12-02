"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, Clock3, ExternalLink, Loader2, ShieldCheck, XCircle } from "lucide-react";
import type { AssistantPreparedAction } from "@/entities/agent/model/types";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";

interface AssistantActionCardProps {
	action: AssistantPreparedAction;
	busy: boolean;
	expanded?: boolean;
	onExecute: (actionId: string) => void;
	onCancel: (actionId: string) => void;
}

export function AssistantActionCard({ action, busy, expanded = false, onExecute, onCancel }: AssistantActionCardProps) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (action.status !== "prepared" || action.readOnly) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [action.status, action.readOnly]);

	const archivedPending = action.readOnly && action.status === "prepared";
	const expired = action.status === "expired" || (!archivedPending && action.status === "prepared" && Date.parse(action.expiresAt) <= now);
	const ready = action.status === "prepared" && !expired && !action.readOnly;
	const executed = action.status === "executed";
	const label = executed ? "تم التنفيذ" : archivedPending ? "معاينة مؤرشفة · لم يتم التنفيذ · للقراءة فقط" : expired ? "انتهت صلاحية المعاينة" : action.status === "cancelled" ? "تم إلغاء المعاينة" : "بانتظار تأكيدك";
	const StatusIcon = executed ? CheckCircle2 : ready ? ShieldCheck : XCircle;

	return (
		<article aria-label={action.summary} dir="auto" className={cn("rounded-xl border border-primary/25 bg-primary/5 text-sm", expanded ? "space-y-2 p-2 sm:p-3" : "space-y-3 p-3")}>
			<div className="flex items-start gap-2">
				<StatusIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
				<div className="min-w-0"><p className="text-xs font-semibold text-primary" role="status">{label}</p><h3 className="mt-1 font-semibold leading-6">{action.summary}</h3></div>
			</div>
			<dl className={cn("rounded-lg border bg-background/70 p-2", expanded ? "grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-3" : "max-h-60 space-y-2 overflow-y-auto text-xs")}>
				{action.fields.map((field, index) => (
					<div key={index} className={cn("min-w-0", expanded && (field.value.length > 160 || field.value.includes("\n")) && "sm:col-span-2 xl:col-span-3")}>
						<dt className="text-muted-foreground">{field.label}</dt>
						<dd dir="auto" className="mt-0.5 whitespace-pre-wrap break-words leading-5 [overflow-wrap:anywhere]">{field.value}</dd>
					</div>
				))}
			</dl>
			{ready && (
				<>
					<p className="flex items-start gap-1 text-[11px] leading-5 text-muted-foreground"><Clock3 className="mt-1 size-3 shrink-0" aria-hidden="true" />راجع البيانات قبل التأكيد. أي رسالة جديدة تلغي المعاينة السابقة.</p>
					<div className="flex flex-wrap gap-2">
						<Button type="button" size="sm" disabled={busy} onClick={() => onExecute(action.actionId)}>{busy && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}تأكيد التنفيذ</Button>
						<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onCancel(action.actionId)}>إلغاء</Button>
					</div>
				</>
			)}
			{executed && action.result && (
				<div className="space-y-2 border-t pt-2">
					<p role="status" dir="auto" className="text-xs leading-5">{action.result.message}</p>
					{action.result.links.filter((link) => link.href.startsWith("/dashboard/") && !link.href.includes("\\")).map((link, index) => (
						<Link key={index} href={link.href} className="flex items-center gap-1 text-xs font-medium text-primary underline underline-offset-4"><ExternalLink className="size-3" aria-hidden="true" />{link.label}</Link>
					))}
				</div>
			)}
			{expired && <p className="text-xs leading-5 text-muted-foreground">اطلب معاينة جديدة قبل التنفيذ.</p>}
		</article>
	);
}
