import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { agentApi } from "@/entities/agent/api/agent.api";
import { useAuthStore } from "@/entities/user/model/auth.store";
import { useVoiceChat, type UseVoiceChatOptions } from "../model/useVoiceChat";
import { PersonalAssistant } from "../ui/PersonalAssistant";

vi.mock("../model/useVoiceChat", () => ({ useVoiceChat: vi.fn() }));
vi.mock("../ui/AssistantBot3D", () => ({ AssistantBot3D: () => null }));
vi.mock("@/entities/agent/api/agent.api", () => ({ agentApi: {
	chat: vi.fn(), usage: vi.fn(), transcribe: vi.fn(), saveConversation: vi.fn(), getConversation: vi.fn(), executePreparedAction: vi.fn(), cancelPreparedAction: vi.fn(),
} }));

const session = {
	phase: "idle" as ReturnType<typeof useVoiceChat>["phase"], active: false, level: 0, canBargeIn: false,
	start: vi.fn(), end: vi.fn(), toggleMute: vi.fn(), finishTurn: vi.fn(), interrupt: vi.fn(),
};
let options: UseVoiceChatOptions;
const preview = {
	actionId: "00000000-0000-4000-8000-000000000001", type: "project.create" as const, status: "prepared" as const,
	summary: "Review a new project", fields: [{ label: "Project", value: "Voice test project" }],
	expiresAt: new Date(Date.now() + 600_000).toISOString(),
};
function setup() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const view = render(<PersonalAssistant />, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
	fireEvent.click(screen.getByRole("button", { name: "Open personal assistant" }));
	return view;
}
beforeEach(() => {
	vi.clearAllMocks();
	sessionStorage.clear();
	session.phase = "idle"; session.active = false; session.canBargeIn = false;
	vi.mocked(useVoiceChat).mockImplementation((value) => { options = value; return session; });
	useAuthStore.setState({ user: { userId: 1, name: "Test", email: "test@example.test", avatar: "", role: "founder" }, isAuthenticated: true, permissions: [{ permissionName: "use_ai_agent", access: true }] });
	vi.mocked(agentApi.chat).mockResolvedValue({ message: "راجع الكارت", actions: [preview] });
	vi.mocked(agentApi.usage).mockResolvedValue({ usage: null });
	vi.mocked(agentApi.saveConversation).mockResolvedValue();
	vi.mocked(agentApi.executePreparedAction).mockResolvedValue({ action: { ...preview, status: "executed", result: { message: "Created", links: [] } } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("voice chat integration", () => {
	it("starts voice chat explicitly, but never discards a typed draft", () => {
		setup();
		const button = screen.getByRole("button", { name: "Start voice chat" });
		fireEvent.change(screen.getByLabelText("Message your assistant"), { target: { value: "Unsent draft" } });
		expect(button).toBeDisabled();
		fireEvent.change(screen.getByLabelText("Message your assistant"), { target: { value: "" } });
		fireEvent.click(button);
		expect(session.start).toHaveBeenCalledTimes(1);
		expect(agentApi.chat).not.toHaveBeenCalled();
	});

	it("uses the same chat, history and approval cards for a spoken turn", async () => {
		const view = setup();
		session.active = true; session.phase = "review";
		view.rerender(<PersonalAssistant />);
		await act(async () => { await options.onTurn("اعمل مشروع", new AbortController().signal); });
		expect(screen.getByText("اعمل مشروع")).toBeInTheDocument();
		expect(screen.getByText("Voice test project")).toBeInTheDocument();
		expect(agentApi.saveConversation).toHaveBeenCalled();
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
		expect(screen.getByLabelText("Message your assistant")).toBeDisabled();
		expect(screen.getByRole("button", { name: "Dictate a message" })).toBeDisabled();
		await act(async () => { fireEvent.click(screen.getByRole("button", { name: "تأكيد التنفيذ" })); });
		expect(agentApi.executePreparedAction).toHaveBeenCalledTimes(1);
	});

	it.each(["executed", "cancelled"] as const)("keeps the %s action card after remount without enabling or repeating approval", async (status) => {
		const view = setup();
		await act(async () => { await options.onTurn("جهّز مشروع", new AbortController().signal); });
		vi.mocked(agentApi.cancelPreparedAction).mockResolvedValue({ action: { ...preview, status: "cancelled" } });
		await act(async () => { fireEvent.click(screen.getByRole("button", { name: status === "executed" ? "تأكيد التنفيذ" : "إلغاء" })); });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledTimes(2));
		const [id, , saved] = vi.mocked(agentApi.saveConversation).mock.calls.at(-1)!;
		expect(saved).toEqual([{ role: "user", content: "جهّز مشروع" }, { role: "assistant", content: "راجع الكارت", actionIds: [preview.actionId] }]);
		expect(sessionStorage.getItem("mo-assistant:conversation:1")).toBe(id);
		vi.mocked(agentApi.getConversation).mockResolvedValue({ id, title: "Saved", updatedAt: null, messages: [
			{ role: "user", content: "جهّز مشروع" },
			{ role: "assistant", content: "راجع الكارت", actions: [{ ...preview, status, readOnly: true, result: status === "executed" ? { message: "Created", links: [] } : null }] },
		] });
		view.unmount();
		setup();
		await screen.findByText(status === "executed" ? "Created" : "تم إلغاء المعاينة");
		expect(screen.queryByRole("button", { name: "تأكيد التنفيذ" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "إلغاء" })).not.toBeInTheDocument();
		expect(agentApi.executePreparedAction).toHaveBeenCalledTimes(status === "executed" ? 1 : 0);
		expect(agentApi.cancelPreparedAction).toHaveBeenCalledTimes(status === "cancelled" ? 1 : 0);
	});

	it("keeps recovered receipts visible without sending them to the model or writing them back as chat", async () => {
		const id = "11111111-1111-4111-8111-111111111111";
		sessionStorage.setItem("mo-assistant:conversation:1", id);
		vi.mocked(agentApi.getConversation).mockResolvedValue({ id, title: "Saved", updatedAt: null, messages: [
			{ role: "user", content: "Earlier user message" },
			{ role: "assistant", content: "Recovered action receipt (read-only history).", receiptOnly: true, actions: [{ ...preview, status: "executed", readOnly: true, result: { message: "Earlier receipt", links: [] } }] },
		] });
		setup();
		await screen.findByText("Earlier receipt");
		await act(async () => { await options.onTurn("New message", new AbortController().signal); });
		expect(vi.mocked(agentApi.chat).mock.calls[0][0]).toEqual([{ role: "user", content: "Earlier user message" }, { role: "user", content: "New message" }]);
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalled());
		expect(vi.mocked(agentApi.saveConversation).mock.calls.at(-1)![2].some((message) => message.content.includes("Recovered action receipt"))).toBe(false);
		expect(screen.getByText("Earlier receipt")).toBeInTheDocument();
	});

	it("cancels a pending spoken request and clears thinking state when the session ends", async () => {
		vi.mocked(agentApi.chat).mockImplementation((_messages, signal) => new Promise((_resolve, reject) => {
			signal?.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
		}));
		setup();
		const controller = new AbortController();
		await act(async () => {
			const turn = options.onTurn("وقف الوقت", controller.signal);
			controller.abort();
			await expect(turn).resolves.toBeNull();
		});
		expect(vi.mocked(agentApi.chat).mock.calls[0][1]?.aborted).toBe(true);
		expect(screen.queryByText("Assistant is thinking…")).not.toBeInTheDocument();
		expect(screen.getByLabelText("Message your assistant")).toHaveValue("");
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
	});

	it("keeps uncertain speech as an editable draft without sending or rewriting it", async () => {
		setup();
		const heard = "تاسك أحمد رقم ١٢٣، ساعتين ونص";
		act(() => { options.onTranscriptReview?.(heard, "low_log_probability"); });
		expect(screen.getByLabelText("Message your assistant")).toHaveValue(heard);
		expect(screen.getByText(/التسجيل محتاج مراجعة/)).toBeInTheDocument();
		expect(agentApi.chat).not.toHaveBeenCalled();
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
		fireEvent.change(screen.getByLabelText("Message your assistant"), { target: { value: "تاسك أحمد رقم ١٢٤، ساعتين ونص" } });
		await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send message" })); });
		expect(vi.mocked(agentApi.chat).mock.calls[0][0]).toEqual([{ role: "user", content: "تاسك أحمد رقم ١٢٤، ساعتين ونص" }]);
		expect(screen.queryByText(/التسجيل محتاج مراجعة/)).not.toBeInTheDocument();
	});

	it("describes automatic interruption only while its microphone monitor is available", () => {
		const view = setup();
		session.active = true; session.phase = "speaking";
		view.rerender(<PersonalAssistant />);
		expect(screen.getByText(/المقاطعة التلقائية مش متاحة هنا/)).toBeInTheDocument();
		session.canBargeIn = true;
		view.rerender(<PersonalAssistant />);
		expect(screen.getByText(/تقدر تقاطع الرد بصوتك/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Interrupt voice reply" }));
		expect(session.interrupt).toHaveBeenCalledTimes(1);
	});

	it("releases a late dictation permission grant after the account changes", async () => {
		let grant: ((stream: MediaStream) => void) | undefined;
		const stop = vi.fn();
		const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
		const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => { grant = resolve; }));
		const browserNavigator = navigator;
		vi.stubGlobal("navigator", new Proxy(browserNavigator, { get: (target, key) => key === "mediaDevices" ? { getUserMedia } : Reflect.get(target, key, target) }));
		vi.stubGlobal("MediaRecorder", class {});
		setup();
		fireEvent.click(screen.getByRole("button", { name: "Dictate a message" }));
		expect(getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
		act(() => useAuthStore.setState({ user: { userId: 2, name: "Other", email: "other@example.test", avatar: "", role: "founder" } }));
		await act(async () => { grant?.(stream); });
		expect(stop).toHaveBeenCalledTimes(1);
		expect(agentApi.transcribe).not.toHaveBeenCalled();
	});

	it("ends the voice session on minimizing instead of leaving a hidden microphone", () => {
		const view = setup();
		session.active = true; session.phase = "listening";
		view.rerender(<PersonalAssistant />);
		expect(screen.getByRole("region", { name: "Voice chat controls" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /^Minimize assistant$/ }));
		expect(session.end).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});
});
