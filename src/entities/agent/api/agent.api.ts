import { isAxiosError } from "axios";
import api from "@/shared/api/base";
import type { AgentActionRequest, AgentExecuteResponse, AgentLogsResponse, AgentParseResponse, AgentPreviewResponse, AssistantActionResponse, AssistantChatResponse, AssistantConversationDetail, AssistantConversationMessageInput, AssistantConversationSummary, AssistantMessage, AssistantTranscriptionResponse, AssistantUsageResponse } from "../model/types";

interface ApiEnvelope<T> {
	data: T;
}

export const agentApi = {
	async chat(messages: AssistantMessage[], signal?: AbortSignal, conversationId?: string): Promise<AssistantChatResponse> {
		const response = await api.post<ApiEnvelope<AssistantChatResponse>>("/agent/chat", { messages, conversationId }, { signal, timeout: 35_000 });
		return response.data.data;
	},

	async transcribe(audio: Blob, signal?: AbortSignal): Promise<AssistantTranscriptionResponse> {
		const form = new FormData();
		const mime = audio.type.split(";")[0].toLowerCase();
		const extension = ({ "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/mpeg": "mp3" } as Record<string, string>)[mime] ?? "webm";
		form.append("audio", audio, `recording.${extension}`);
		// Override the client's JSON default; Axios lets the browser add the multipart boundary.
		const response = await api.post<ApiEnvelope<AssistantTranscriptionResponse>>("/agent/transcribe", form, {
			headers: { "Content-Type": "multipart/form-data" },
			signal,
			timeout: 60_000,
		});
		return response.data.data;
	},

	async speech(text: string, signal?: AbortSignal): Promise<Blob> {
		try {
			const response = await api.post<Blob>("/agent/speech", { text }, { signal, responseType: "blob", timeout: 35_000 });
			return response.data;
		} catch (cause) {
			// Binary endpoints also return JSON errors; restore that envelope for the shared error UI.
			if (isAxiosError(cause) && cause.response?.data instanceof Blob && cause.response.data.size <= 16_384) {
				try {
					cause.response.data = JSON.parse(await cause.response.data.text());
				} catch {
					// Keep the generic HTTP error when the body is not a small JSON response.
				}
			}
			throw cause;
		}
	},

	async usage(signal?: AbortSignal): Promise<AssistantUsageResponse> {
		const response = await api.get<ApiEnvelope<AssistantUsageResponse>>("/agent/usage", { signal, timeout: 15_000 });
		return response.data.data;
	},

	async executePreparedAction(actionId: string, signal?: AbortSignal): Promise<AssistantActionResponse> {
		const response = await api.post<ApiEnvelope<AssistantActionResponse>>(`/agent/prepared-actions/${encodeURIComponent(actionId)}/execute`, { confirm: true }, { signal, timeout: 20_000 });
		return response.data.data;
	},

	async cancelPreparedAction(actionId: string, signal?: AbortSignal): Promise<AssistantActionResponse> {
		const response = await api.post<ApiEnvelope<AssistantActionResponse>>(`/agent/prepared-actions/${encodeURIComponent(actionId)}/cancel`, {}, { signal, timeout: 20_000 });
		return response.data.data;
	},

	async listConversations(): Promise<AssistantConversationSummary[]> {
		const response = await api.get<ApiEnvelope<{ conversations: AssistantConversationSummary[] }>>("/agent/conversations");
		return response.data.data.conversations;
	},

	async getConversation(conversationId: string, signal?: AbortSignal): Promise<AssistantConversationDetail> {
		const response = await api.get<ApiEnvelope<{ conversation: AssistantConversationDetail }>>(`/agent/conversations/${encodeURIComponent(conversationId)}`, { signal });
		return response.data.data.conversation;
	},

	async saveConversation(conversationId: string, title: string, messages: AssistantConversationMessageInput[], signal?: AbortSignal): Promise<void> {
		await api.put(`/agent/conversations/${encodeURIComponent(conversationId)}`, { title, messages }, { signal });
	},

	async deleteConversation(conversationId: string, signal?: AbortSignal): Promise<void> {
		await api.delete(`/agent/conversations/${encodeURIComponent(conversationId)}`, { signal });
	},

	async parse(command: string): Promise<AgentParseResponse> {
		const response = await api.post<ApiEnvelope<AgentParseResponse>>("/agent/parse", { command });
		return response.data.data;
	},

	async preview(payload: AgentActionRequest): Promise<AgentPreviewResponse> {
		const response = await api.post<ApiEnvelope<AgentPreviewResponse>>("/agent/actions/preview", payload);
		return response.data.data;
	},

	async execute(payload: AgentActionRequest): Promise<AgentExecuteResponse> {
		const response = await api.post<ApiEnvelope<AgentExecuteResponse>>("/agent/actions/execute", payload);
		return response.data.data;
	},

	async logs(): Promise<AgentLogsResponse> {
		const response = await api.get<ApiEnvelope<AgentLogsResponse>>("/agent/actions/logs");
		return response.data.data;
	},
};
