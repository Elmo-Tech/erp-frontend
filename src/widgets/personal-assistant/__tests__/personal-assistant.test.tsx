import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { agentApi } from "@/entities/agent/api/agent.api";
import type { AssistantMessage, AssistantPreparedAction } from "@/entities/agent/model/types";
import { useAuthStore } from "@/entities/user/model/auth.store";
import { buildChatHistory, clampPosition, PersonalAssistant } from "../ui/PersonalAssistant";

vi.mock("@/entities/agent/api/agent.api", () => ({ agentApi: { chat: vi.fn(), executePreparedAction: vi.fn(), cancelPreparedAction: vi.fn() } }));

const preview: AssistantPreparedAction = {
	actionId: "00000000-0000-4000-8000-000000000001", type: "project.create_tasks", status: "prepared", summary: "Create implementation task",
	fields: [{ label: "Description", value: "Implement the account page" }, { label: "Estimated hours", value: "3" }],
	expiresAt: new Date(Date.now() + 600_000).toISOString(),
};
const result = { message: "Task created successfully", links: [{ label: "Open task", href: "/dashboard/projects/1?taskId=2" }] };
const renderAssistant = () => {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
	return render(<PersonalAssistant />, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
};

const user = { userId: 1, name: "Test User", email: "test@example.com", avatar: "", role: "founder" };
const open = () => fireEvent.click(screen.getByRole("button", { name: "Open personal assistant" }));
const send = (text: string) => {
	fireEvent.change(screen.getByLabelText("Message your assistant"), { target: { value: text } });
	fireEvent.click(screen.getByRole("button", { name: "Send message" }));
};

beforeEach(() => {
	vi.clearAllMocks();
	useAuthStore.setState({ user, isAuthenticated: true, permissions: [{ permissionName: "use_ai_agent", access: true }] });
	vi.mocked(agentApi.chat).mockResolvedValue({ message: "أهلاً، أقدر أساعدك." });
	vi.mocked(agentApi.executePreparedAction).mockResolvedValue({ action: { ...preview, status: "executed", result } });
	vi.mocked(agentApi.cancelPreparedAction).mockResolvedValue({ action: { ...preview, status: "cancelled" } });
});
afterEach(cleanup);

describe("floating assistant", () => {
	it("hides without permission and when signed out", () => {
		useAuthStore.setState({ permissions: [] });
		const view = renderAssistant();
		expect(screen.queryByRole("button", { name: "Open personal assistant" })).not.toBeInTheDocument();
		act(() => useAuthStore.setState({ permissions: [{ permissionName: "use_ai_agent", access: true }], isAuthenticated: false }));
		view.rerender(<PersonalAssistant />);
		expect(screen.queryByRole("button", { name: "Open personal assistant" })).not.toBeInTheDocument();
	});

	it("opens at the bottom right, focuses input, and minimizes without losing draft", () => {
		renderAssistant();
		open();
		expect(screen.getByRole("dialog")).toHaveStyle({ right: "16px", bottom: "88px" });
		const input = screen.getByLabelText("Message your assistant");
		expect(input).toHaveFocus();
		fireEvent.change(input, { target: { value: "Draft message" } });
		fireEvent.keyDown(input, { key: "Escape" });
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Open personal assistant" })).toHaveFocus();
		open();
		expect(screen.getByLabelText("Message your assistant")).toHaveValue("Draft message");
	});

	it("sends real conversation history and keeps replies after minimize and rerender", async () => {
		const view = renderAssistant();
		open();
		send("رتب يومي");
		await screen.findByText("أهلاً، أقدر أساعدك.");
		expect(agentApi.chat).toHaveBeenCalledWith([{ role: "user", content: "رتب يومي" }], expect.any(AbortSignal), expect.any(String));
		fireEvent.click(screen.getByRole("button", { name: "Minimize assistant" }));
		view.rerender(<PersonalAssistant />);
		open();
		expect(screen.getByText("رتب يومي")).toBeInTheDocument();
		send("عندي اجتماع");
		await waitFor(() => expect(agentApi.chat).toHaveBeenCalledTimes(2));
		expect(vi.mocked(agentApi.chat).mock.calls[1][0]).toEqual([
			{ role: "user", content: "رتب يومي" },
			{ role: "assistant", content: "أهلاً، أقدر أساعدك." },
			{ role: "user", content: "عندي اجتماع" },
		]);
	});

	it("restores a failed message for retry without adding an assistant reply", async () => {
		vi.mocked(agentApi.chat).mockRejectedValueOnce(new Error("Usage limit reached"));
		renderAssistant();
		open();
		send("Hello");
		expect(await screen.findByRole("alert")).toHaveTextContent("Usage limit reached");
		expect(screen.getByLabelText("Message your assistant")).toHaveValue("Hello");
		expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
		fireEvent.click(screen.getByRole("button", { name: "Send message" }));
		await screen.findByText("أهلاً، أقدر أساعدك.");
		expect(vi.mocked(agentApi.chat).mock.calls[1][0]).toEqual([{ role: "user", content: "Hello" }]);
	});

	it("clears conversations on user switch and cancels an outstanding request", async () => {
		vi.mocked(agentApi.chat).mockImplementation(() => new Promise(() => {}));
		renderAssistant();
		open();
		send("Private message");
		expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
		const signal = vi.mocked(agentApi.chat).mock.calls[0][1];
		act(() => useAuthStore.setState({ user: { ...user, userId: 2 } }));
		expect(signal?.aborted).toBe(true);
		open();
		expect(screen.queryByText("Private message")).not.toBeInTheDocument();
	});

	it("supports keyboard movement, viewport bounds and resetting position", () => {
		renderAssistant();
		open();
		const panel = screen.getByRole("dialog");
		vi.spyOn(panel, "getBoundingClientRect").mockReturnValue({ left: 400, top: 100, width: 384, height: 560, right: 784, bottom: 660, x: 400, y: 100, toJSON() {} });
		const handle = screen.getByRole("button", { name: "Move assistant window" });
		fireEvent.keyDown(handle, { key: "ArrowLeft" });
		expect(panel).toHaveStyle({ left: "376px", top: "100px" });
		fireEvent.keyDown(handle, { key: "Home" });
		expect(panel).toHaveStyle({ right: "16px", bottom: "88px" });
		expect(clampPosition({ x: -200, y: 900 }, 384, 560, 1024, 768)).toEqual({ x: 16, y: 192 });
		expect(clampPosition({ x: 900, y: -30 }, 288, 400, 320, 600)).toEqual({ x: 16, y: 16 });
	});

	it("starts a new conversation explicitly", async () => {
		renderAssistant();
		open();
		send("Hello");
		await screen.findByText("أهلاً، أقدر أساعدك.");
		fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
		expect(screen.queryByText("Hello")).not.toBeInTheDocument();
		expect(screen.getByText("How can I help?")).toBeInTheDocument();
	});
	it("shows suggestion chips without sending or executing automatically", () => {
		renderAssistant();
		open();
		fireEvent.click(screen.getByRole("button", { name: "تعيين 3 ساعات" }));
		expect(screen.getByLabelText("Message your assistant")).toHaveValue("عيّن 3 ساعات تقديرية لتاسك، من غير تشغيل Timer");
		expect(agentApi.chat).not.toHaveBeenCalled();
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
	});

	it("requires an explicit confirmation and shows actual result links", async () => {
		vi.mocked(agentApi.chat).mockResolvedValueOnce({ message: "راجع التفاصيل", actions: [preview] });
		renderAssistant();
		open();
		send("اعمل تاسك");
		await screen.findByText("Implement the account page");
		expect(screen.getByText("Estimated hours")).toBeInTheDocument();
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
		const confirm = screen.getByRole("button", { name: "تأكيد التنفيذ" });
		fireEvent.click(confirm);
		fireEvent.click(confirm);
		await screen.findByText("Task created successfully");
		expect(agentApi.executePreparedAction).toHaveBeenCalledTimes(1);
		expect(agentApi.executePreparedAction).toHaveBeenCalledWith(preview.actionId, expect.any(AbortSignal));
		expect(screen.getByRole("link", { name: "Open task" })).toHaveAttribute("href", "/dashboard/projects/1?taskId=2");
		expect(screen.queryByRole("button", { name: "تأكيد التنفيذ" })).not.toBeInTheDocument();
	});

	it("cancels a preview without executing it", async () => {
		vi.mocked(agentApi.chat).mockResolvedValueOnce({ message: "راجع التفاصيل", actions: [preview] });
		renderAssistant(); open(); send("اعمل تاسك");
		fireEvent.click(await screen.findByRole("button", { name: "إلغاء" }));
		await screen.findByText("تم إلغاء المعاينة");
		expect(agentApi.cancelPreparedAction).toHaveBeenCalledWith(preview.actionId, expect.any(AbortSignal));
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
	});

	it("invalidates an earlier card when a new message edits the request", async () => {
		vi.mocked(agentApi.chat).mockResolvedValueOnce({ message: "راجع التفاصيل", actions: [preview] });
		renderAssistant(); open(); send("اعمل تاسك");
		await screen.findByRole("button", { name: "تأكيد التنفيذ" });
		send("خلي الوقت 5 ساعات بدل 3");
		await screen.findByText("تم إلغاء المعاينة");
		expect(screen.queryByRole("button", { name: "تأكيد التنفيذ" })).not.toBeInTheDocument();
		const history = vi.mocked(agentApi.chat).mock.calls[1][0];
		expect(history.every((message) => Object.keys(message).every((key) => ["role", "content"].includes(key)))).toBe(true);
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
	});

	it("does not offer execution after preview expiry", async () => {
		vi.mocked(agentApi.chat).mockResolvedValueOnce({ message: "راجع التفاصيل", actions: [{ ...preview, expiresAt: "2020-01-01T00:00:00Z" }] });
		renderAssistant(); open(); send("اعمل تاسك");
		await screen.findByText("انتهت صلاحية المعاينة");
		expect(screen.queryByRole("button", { name: "تأكيد التنفيذ" })).not.toBeInTheDocument();
	});

	it("keeps the same action available for safe retry after a network failure", async () => {
		vi.mocked(agentApi.chat).mockResolvedValueOnce({ message: "راجع التفاصيل", actions: [preview] });
		vi.mocked(agentApi.executePreparedAction).mockRejectedValueOnce(new Error("Connection lost; retry this confirmation"));
		renderAssistant(); open(); send("اعمل تاسك");
		fireEvent.click(await screen.findByRole("button", { name: "تأكيد التنفيذ" }));
		await screen.findByRole("alert");
		fireEvent.click(screen.getByRole("button", { name: "تأكيد التنفيذ" }));
		await screen.findByText("Task created successfully");
		expect(vi.mocked(agentApi.executePreparedAction).mock.calls.map((call) => call[0])).toEqual([preview.actionId, preview.actionId]);
	});
});

it("bounds provider history while retaining complete alternating turns", () => {
	const messages: AssistantMessage[] = Array.from({ length: 20 }, (_, index) => ({ role: index % 2 === 0 ? "user" : "assistant", content: "a".repeat(index % 2 === 0 ? 2000 : 6000) }));
	const result = buildChatHistory(messages, "Next question");
	expect(result.length).toBeLessThanOrEqual(11);
	expect(result[0].role).toBe("user");
	expect(result.at(-1)).toEqual({ role: "user", content: "Next question" });
	expect(result.reduce((total, message) => total + message.content.length, 0)).toBeLessThanOrEqual(18000);
});
