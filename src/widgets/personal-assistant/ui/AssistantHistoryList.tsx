"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessageSquare, Trash2 } from "lucide-react";
import { agentApi } from "@/entities/agent/api/agent.api";
import type { AssistantConversationSummary } from "@/entities/agent/model/types";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";

interface AssistantHistoryListProps {
	activeId: string | null;
	disabled?: boolean;
	onSelect: (conversation: AssistantConversationSummary) => void;
	onDelete: (conversationId: string) => void;
	className?: string;
}

export const ASSISTANT_HISTORY_QUERY_KEY = ["agent", "conversations"] as const;

/** Lists the current user's saved assistant conversations, newest first. */
export function AssistantHistoryList({ activeId, disabled, onSelect, onDelete, className }: AssistantHistoryListProps) {
	const queryClient = useQueryClient();
	const { data, isPending, isError } = useQuery({
		queryKey: ASSISTANT_HISTORY_QUERY_KEY,
		queryFn: () => agentApi.listConversations(),
	});

	const remove = async (conversationId: string) => {
		await agentApi.deleteConversation(conversationId);
		onDelete(conversationId);
		void queryClient.invalidateQueries({ queryKey: ASSISTANT_HISTORY_QUERY_KEY });
	};

	return (
		<nav aria-label="Assistant history" className={cn("flex min-h-0 flex-col", className)}>
			{isPending && (
				<p role="status" className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
					<Loader2 className="size-3.5 animate-spin" aria-hidden="true" />Loading history…
				</p>
			)}
			{isError && <p role="alert" className="p-3 text-xs text-destructive">Could not load history.</p>}
			{data?.length === 0 && <p className="p-3 text-xs text-muted-foreground">No conversations yet.</p>}
			<ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
				{data?.map((conversation) => (
					<li key={conversation.id} className="group flex items-center gap-1">
						<button
							type="button"
							disabled={disabled}
							aria-current={conversation.id === activeId ? "true" : undefined}
							onClick={() => onSelect(conversation)}
							className={cn(
								"flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-start text-sm transition-colors disabled:opacity-50",
								conversation.id === activeId ? "bg-primary/10 text-primary" : "hover:bg-muted",
							)}
						>
							<MessageSquare className="size-3.5 shrink-0" aria-hidden="true" />
							<span dir="auto" className="min-w-0 flex-1 truncate">{conversation.title}</span>
						</button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={`Delete conversation ${conversation.title}`}
							disabled={disabled}
							className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
							onClick={() => void remove(conversation.id)}
						>
							<Trash2 className="size-3.5" />
						</Button>
					</li>
				))}
			</ul>
		</nav>
	);
}
