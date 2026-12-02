import type { ReportFilters, ReportKey } from "@/entities/reports/model/types";

export interface AssistantMessage {
	role: "user" | "assistant";
	content: string;
}

export interface AssistantActionResult {
	message: string;
	links: Array<{ label: string; href: string }>;
}

export interface AssistantPreparedAction {
	actionId: string;
	type: "project.create" | "project.create_tasks" | "task.set_estimate" | "timer.start" | "timer.stop";
	status: "prepared" | "executed" | "cancelled" | "expired";
	summary: string;
	fields: Array<{ label: string; value: string }>;
	expiresAt: string;
	result?: AssistantActionResult | null;
	readOnly?: boolean;
}

export interface AssistantUsage {
	requestsLimit?: number;
	requestsRemaining?: number;
	requestsReset?: string;
	tokensLimit?: number;
	tokensRemaining?: number;
	tokensReset?: string;
	updatedAt?: string;
}

export interface AssistantUsageResponse {
	usage: AssistantUsage | null;
}

export interface AssistantTranscriptionResponse {
	text: string;
	needsReview?: boolean;
	reviewReason?: string;
	model?: string;
	language?: string;
}

export interface AssistantChatResponse {
	message: string;
	conversationId?: string;
	actions?: AssistantPreparedAction[];
	usage?: AssistantUsage | null;
}

export interface AssistantActionResponse {
	action: AssistantPreparedAction;
}

export interface AssistantConversationSummary {
	id: string;
	title: string;
	updatedAt: string | null;
}

export interface AssistantConversationMessage extends AssistantMessage {
	actions?: AssistantPreparedAction[];
	actionIds?: string[];
	receiptOnly?: boolean;
}

export interface AssistantConversationMessageInput extends AssistantMessage {
	actionIds?: string[];
}

export interface AssistantConversationDetail extends AssistantConversationSummary {
	messages: AssistantConversationMessage[];
}

export type AgentAction = "project.create_tasks" | "project.start_timer" | "reports.get";

export interface AgentCreateTasksPayload {
	projectId: number;
	tasks: Array<{
		title: string;
		description?: string | null;
		assigneeId?: number | null;
		dueDate?: string | null;
		milestoneId?: number | null;
		estimatedHours?: number | null;
		deliverables?: string[];
	}>;
}

export interface AgentStartTimerPayload {
	projectId: number;
	taskId: number;
}

export interface AgentReportPayload {
	report: ReportKey;
	filters?: ReportFilters;
}

export type AgentPayload = AgentCreateTasksPayload | AgentStartTimerPayload | AgentReportPayload;

export interface AgentActionRequest {
	action: AgentAction;
	payload: AgentPayload;
}

export interface AgentPreview {
	action: AgentAction;
	executable: boolean;
	project?: {
		projectId: number;
		title: string;
	};
	task?: {
		taskId: number;
		title: string;
		status?: string | null;
	};
	report?: ReportKey;
	filters?: ReportFilters;
	operations: Array<Record<string, unknown>>;
	requiredPermissions: string[];
}

export interface AgentPreviewResponse {
	logId: number;
	preview: AgentPreview;
}

export interface AgentParsedCommand {
	action: AgentAction | "unknown";
	payload: Partial<AgentPayload> | Record<string, never>;
	confidence: number;
	clarificationNeeded: boolean;
	clarificationQuestion: string | null;
}

export interface AgentParseResponse {
	logId: number;
	parsed: AgentParsedCommand;
	preview: AgentPreview | null;
}

export interface AgentExecuteResponse {
	logId: number;
	result: Record<string, unknown>;
}

export interface AgentActionLog {
	logId: number;
	action: AgentAction;
	status: string;
	payload: AgentPayload;
	preview?: AgentPreview | null;
	result?: Record<string, unknown> | null;
	error?: string | null;
	executedAt?: string | null;
	createdAt?: string | null;
}

export interface AgentLogsResponse {
	logs: AgentActionLog[];
}
