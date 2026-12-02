import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentApi } from "@/entities/agent/api/agent.api";
import type { AssistantConversationDetail, AssistantConversationMessageInput } from "@/entities/agent/model/types";
import { useAssistantHistory } from "../model/useAssistantHistory";

vi.mock("@/entities/agent/api/agent.api", () => ({ agentApi: { getConversation: vi.fn(), saveConversation: vi.fn() } }));

const firstId = "00000000-0000-4000-8000-000000000001";
const secondId = "00000000-0000-4000-8000-000000000002";
const actionId = "00000000-0000-4000-8000-000000000003";
const storageKey = (owner: number) => `mo-assistant:conversation:${owner}`;
const detail: AssistantConversationDetail = {
	id: firstId, title: "Task conversation", updatedAt: null,
	messages: [{ role: "assistant", content: "Archived preview", actionIds: [actionId], actions: [{ actionId, type: "project.create_tasks", status: "prepared", summary: "Create task", fields: [{ label: "Title", value: "Account page" }], expiresAt: "2099-01-01T00:00:00Z", readOnly: true }] }],
};
const initialMessages: AssistantConversationMessageInput[] = [{ role: "user", content: "Create a task" }];
const latestMessages: AssistantConversationMessageInput[] = [...initialMessages, { role: "assistant", content: "Preview ready", actionIds: [actionId] }];
function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
}
const callbacks = () => ({ onRestore: vi.fn(), onSaved: vi.fn(), onError: vi.fn() });
const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
	vi.resetAllMocks();
	sessionStorage.clear();
	vi.mocked(agentApi.saveConversation).mockResolvedValue(undefined);
	vi.mocked(agentApi.getConversation).mockResolvedValue(detail);
});
afterEach(cleanup);

describe("assistant history persistence", () => {
	it("serializes pending saves and sends the latest backend message/actionIds shape", async () => {
		const first = deferred<void>();
		const second = deferred<void>();
		vi.mocked(agentApi.saveConversation).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
		const events = callbacks();
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		let firstSave!: Promise<void>;
		let secondSave!: Promise<void>;
		act(() => {
			result.current.select(firstId);
			firstSave = result.current.save(firstId, "First", initialMessages);
			secondSave = result.current.save(firstId, "Latest", latestMessages);
		});
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledTimes(1));
		expect(agentApi.saveConversation).toHaveBeenNthCalledWith(1, firstId, "First", initialMessages, expect.any(AbortSignal));
		expect(result.current.saving).toBe(true);
		await act(async () => { first.resolve(); await firstSave; });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledTimes(2));
		expect(agentApi.saveConversation).toHaveBeenNthCalledWith(2, firstId, "Latest", latestMessages, expect.any(AbortSignal));
		expect(result.current.saving).toBe(true);
		expect(events.onSaved).toHaveBeenCalledTimes(1);
		await act(async () => { second.resolve(); await secondSave; });
		expect(result.current.saving).toBe(false);
		expect(events.onSaved).toHaveBeenCalledTimes(2);
		expect(events.onError).not.toHaveBeenCalled();
		expect(sessionStorage.getItem(storageKey(1))).toBe(firstId);
		expect(sessionStorage.length).toBe(1);
		expect(sessionStorage.getItem(storageKey(1))).not.toContain("Create a task");
	});

	it("never remembers an older conversation when its delayed save finishes", async () => {
		const pending = deferred<void>();
		vi.mocked(agentApi.saveConversation).mockReturnValueOnce(pending.promise);
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...callbacks() }));
		let saving!: Promise<void>;
		act(() => { result.current.select(firstId); saving = result.current.save(firstId, "Old", initialMessages); });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledOnce());
		act(() => result.current.select(secondId));
		await act(async () => { pending.resolve(); await saving; });
		expect(sessionStorage.getItem(storageKey(1))).toBe(secondId);
		act(() => result.current.select(null));
		expect(sessionStorage.getItem(storageKey(1))).toBeNull();
	});

	it("does not remember a new unsaved selection when an old save finishes", async () => {
		const pending = deferred<void>();
		vi.mocked(agentApi.saveConversation).mockReturnValueOnce(pending.promise);
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...callbacks() }));
		let saving!: Promise<void>;
		act(() => { result.current.select(firstId); saving = result.current.save(firstId, "Old", initialMessages); });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledOnce());
		act(() => result.current.select(secondId, false));
		await act(async () => { pending.resolve(); await saving; });
		expect(sessionStorage.getItem(storageKey(1))).toBeNull();
	});

	it("restores only the remembered UUID and passes archived read-only cards to the latest callback", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		const pending = deferred<AssistantConversationDetail>();
		vi.mocked(agentApi.getConversation).mockReturnValueOnce(pending.promise);
		const oldEvents = callbacks();
		const newEvents = callbacks();
		const { result, rerender } = renderHook(({ events }) => useAssistantHistory({ userId: 1, ...events }), { initialProps: { events: oldEvents } });
		await waitFor(() => expect(agentApi.getConversation).toHaveBeenCalledWith(firstId, expect.any(AbortSignal)));
		expect(result.current.restoring).toBe(true);
		expect(result.current.isRestoring()).toBe(true);
		rerender({ events: newEvents });
		await act(async () => { pending.resolve(detail); await pending.promise; });
		expect(oldEvents.onRestore).not.toHaveBeenCalled();
		expect(newEvents.onRestore).toHaveBeenCalledWith(detail);
		expect(newEvents.onRestore.mock.calls[0][0].messages[0].actions[0].readOnly).toBe(true);
		expect(result.current.restoring).toBe(false);
		expect(result.current.isRestoring()).toBe(false);
		expect(agentApi.saveConversation).not.toHaveBeenCalled();
		expect(sessionStorage.getItem(storageKey(1))).toBe(firstId);
	});

	it("isolates owner storage keys and restores the new owner's conversation", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		sessionStorage.setItem(storageKey(2), secondId);
		vi.mocked(agentApi.getConversation).mockResolvedValueOnce(detail).mockResolvedValueOnce({ ...detail, id: secondId });
		const events = callbacks();
		const { result, rerender } = renderHook(({ userId }) => useAssistantHistory({ userId, ...events }), { initialProps: { userId: 1 } });
		await waitFor(() => expect(events.onRestore).toHaveBeenCalledWith(detail));
		rerender({ userId: 2 });
		await waitFor(() => expect(events.onRestore).toHaveBeenCalledWith({ ...detail, id: secondId }));
		act(() => result.current.select(null));
		expect(sessionStorage.getItem(storageKey(1))).toBe(firstId);
		expect(sessionStorage.getItem(storageKey(2))).toBeNull();
		expect(agentApi.getConversation).toHaveBeenNthCalledWith(2, secondId, expect.any(AbortSignal));
	});

	it("aborts active saves and suppresses queued jobs/callbacks after unmount", async () => {
		const pending = deferred<void>();
		vi.mocked(agentApi.saveConversation).mockReturnValueOnce(pending.promise);
		const events = callbacks();
		const { result, unmount } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		let lastSave!: Promise<void>;
		act(() => { void result.current.save(firstId, "First", initialMessages); lastSave = result.current.save(firstId, "Latest", latestMessages); });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledOnce());
		const signal = vi.mocked(agentApi.saveConversation).mock.calls[0][3]!;
		unmount();
		expect(signal.aborted).toBe(true);
		await act(async () => { pending.resolve(); await lastSave; });
		expect(agentApi.saveConversation).toHaveBeenCalledOnce();
		expect(events.onSaved).not.toHaveBeenCalled();
		expect(events.onError).not.toHaveBeenCalled();
		expect(sessionStorage.length).toBe(0);
	});

	it("aborts saves and discards old queued jobs when userId changes", async () => {
		const pending = deferred<void>();
		vi.mocked(agentApi.saveConversation).mockReturnValueOnce(pending.promise);
		const oldEvents = callbacks();
		const newEvents = callbacks();
		const { result, rerender } = renderHook(({ userId, events }) => useAssistantHistory({ userId, ...events }), { initialProps: { userId: 1, events: oldEvents } });
		let lastSave!: Promise<void>;
		act(() => { void result.current.save(firstId, "First", initialMessages); lastSave = result.current.save(firstId, "Old queued", latestMessages); });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledOnce());
		const signal = vi.mocked(agentApi.saveConversation).mock.calls[0][3]!;
		rerender({ userId: 2, events: newEvents });
		expect(signal.aborted).toBe(true);
		await act(async () => { pending.reject(new Error("Aborted")); await lastSave; });
		expect(agentApi.saveConversation).toHaveBeenCalledOnce();
		expect(oldEvents.onSaved).not.toHaveBeenCalled();
		expect(newEvents.onSaved).not.toHaveBeenCalled();
		expect(newEvents.onError).not.toHaveBeenCalled();
	});

	it("ignores a late restore even when its API ignores abort during owner change", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		sessionStorage.setItem(storageKey(2), secondId);
		const oldRestore = deferred<AssistantConversationDetail>();
		vi.mocked(agentApi.getConversation).mockReturnValueOnce(oldRestore.promise).mockResolvedValueOnce({ ...detail, id: secondId });
		const events = callbacks();
		const { rerender } = renderHook(({ userId }) => useAssistantHistory({ userId, ...events }), { initialProps: { userId: 1 } });
		await waitFor(() => expect(agentApi.getConversation).toHaveBeenCalledOnce());
		const signal = vi.mocked(agentApi.getConversation).mock.calls[0][1]!;
		rerender({ userId: 2 });
		await waitFor(() => expect(events.onRestore).toHaveBeenCalledWith({ ...detail, id: secondId }));
		expect(signal.aborted).toBe(true);
		await act(async () => { oldRestore.resolve(detail); await oldRestore.promise; });
		expect(events.onRestore).toHaveBeenCalledOnce();
		expect(sessionStorage.getItem(storageKey(2))).toBe(secondId);
	});

	it("aborts a restore on unmount without surfacing its later rejection", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		const pending = deferred<AssistantConversationDetail>();
		vi.mocked(agentApi.getConversation).mockReturnValueOnce(pending.promise);
		const events = callbacks();
		const { unmount } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		await waitFor(() => expect(agentApi.getConversation).toHaveBeenCalledOnce());
		const signal = vi.mocked(agentApi.getConversation).mock.calls[0][1]!;
		unmount();
		expect(signal.aborted).toBe(true);
		await act(async () => { pending.reject(new Error("Network ended")); await Promise.resolve(); });
		expect(events.onRestore).not.toHaveBeenCalled();
		expect(events.onError).not.toHaveBeenCalled();
	});

	it.each([403, 404])("clears unavailable saved UUID on HTTP %s without retrying", async (status) => {
		sessionStorage.setItem(storageKey(1), firstId);
		vi.mocked(agentApi.getConversation).mockRejectedValueOnce({ isAxiosError: true, response: { status } });
		const events = callbacks();
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		await waitFor(() => expect(sessionStorage.getItem(storageKey(1))).toBeNull());
		expect(agentApi.getConversation).toHaveBeenCalledOnce();
		expect(events.onError).not.toHaveBeenCalled();
		expect(result.current.restoring).toBe(false);
	});

	it("keeps the saved UUID on network failure and surfaces one error without retries", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		vi.mocked(agentApi.getConversation).mockRejectedValueOnce(new Error("Offline"));
		const events = callbacks();
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		await waitFor(() => expect(events.onError).toHaveBeenCalledOnce());
		await flush();
		expect(sessionStorage.getItem(storageKey(1))).toBe(firstId);
		expect(events.onError).toHaveBeenCalledWith(expect.stringContaining("تعذر استرجاع"));
		expect(agentApi.getConversation).toHaveBeenCalledOnce();
		expect(result.current.restoring).toBe(false);
	});

	it.each([null, "not-a-uuid", '{"id":"private transcript"}', "undefined", "../../other-owner"])("does not fetch unknown or malformed stored selection %s", async (stored) => {
		if (stored !== null) sessionStorage.setItem(storageKey(1), stored);
		sessionStorage.setItem("mo-assistant:conversation:unknown", firstId);
		const events = callbacks();
		renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		await flush();
		expect(agentApi.getConversation).not.toHaveBeenCalled();
		expect(sessionStorage.getItem(storageKey(1))).toBeNull();
		expect(events.onRestore).not.toHaveBeenCalled();
	});

	it("surfaces failed saves once, does not retry, and allows the next queued save", async () => {
		vi.mocked(agentApi.saveConversation).mockRejectedValueOnce(new Error("Offline"));
		const events = callbacks();
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		await act(async () => { await result.current.save(firstId, "First", initialMessages); });
		expect(events.onError).toHaveBeenCalledOnce();
		expect(events.onError).toHaveBeenCalledWith(expect.stringContaining("تعذر حفظ"));
		expect(agentApi.saveConversation).toHaveBeenCalledOnce();
		expect(events.onSaved).not.toHaveBeenCalled();
		expect(result.current.saving).toBe(false);
		await act(async () => { await result.current.save(firstId, "Latest", latestMessages); });
		expect(agentApi.saveConversation).toHaveBeenCalledTimes(2);
		expect(events.onSaved).toHaveBeenCalledOnce();
	});

	it("skips StrictMode's disposed restore before issuing a duplicate request", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		const events = callbacks();
		renderHook(() => useAssistantHistory({ userId: 1, ...events }), { wrapper: ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode> });
		await waitFor(() => expect(events.onRestore).toHaveBeenCalledOnce());
		expect(agentApi.getConversation).toHaveBeenCalledOnce();
		expect(vi.mocked(agentApi.getConversation).mock.calls[0][1]?.aborted).toBe(false);
	});

	it("starts the new owner's queue without waiting for an aborted owner's unresolved save", async () => {
		const pending = deferred<void>();
		vi.mocked(agentApi.saveConversation).mockReturnValueOnce(pending.promise);
		const events = callbacks();
		const { result, rerender } = renderHook(({ userId }) => useAssistantHistory({ userId, ...events }), { initialProps: { userId: 1 } });
		act(() => { void result.current.save(firstId, "Old", initialMessages); });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledOnce());
		rerender({ userId: 2 });
		await flush();
		expect(result.current.saving).toBe(false);
		await act(async () => { result.current.select(secondId); await result.current.save(secondId, "New owner", latestMessages); });
		expect(agentApi.saveConversation).toHaveBeenCalledTimes(2);
		expect(agentApi.saveConversation).toHaveBeenNthCalledWith(2, secondId, "New owner", latestMessages, expect.any(AbortSignal));
		expect(events.onSaved).toHaveBeenCalledOnce();
		expect(sessionStorage.getItem(storageKey(2))).toBe(secondId);
		await act(async () => { pending.resolve(); await pending.promise; });
		expect(events.onSaved).toHaveBeenCalledOnce();
	});

	it("resets restoring when changing to an owner with no saved selection", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		const pending = deferred<AssistantConversationDetail>();
		vi.mocked(agentApi.getConversation).mockReturnValueOnce(pending.promise);
		const events = callbacks();
		const { result, rerender } = renderHook(({ userId }) => useAssistantHistory({ userId, ...events }), { initialProps: { userId: 1 } });
		await waitFor(() => expect(result.current.restoring).toBe(true));
		rerender({ userId: 2 });
		await flush();
		expect(result.current.restoring).toBe(false);
		expect(result.current.isRestoring()).toBe(false);
		await act(async () => { pending.resolve(detail); await pending.promise; });
		expect(events.onRestore).not.toHaveBeenCalled();
	});

	it("manual selection aborts an automatic restore and rejects its late result", async () => {
		sessionStorage.setItem(storageKey(1), firstId);
		const pending = deferred<AssistantConversationDetail>();
		vi.mocked(agentApi.getConversation).mockReturnValueOnce(pending.promise);
		const events = callbacks();
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		await waitFor(() => expect(agentApi.getConversation).toHaveBeenCalledOnce());
		const signal = vi.mocked(agentApi.getConversation).mock.calls[0][1]!;
		act(() => result.current.select(secondId));
		expect(signal.aborted).toBe(true);
		expect(result.current.restoring).toBe(false);
		expect(result.current.isRestoring()).toBe(false);
		await act(async () => { pending.resolve(detail); await pending.promise; });
		expect(events.onRestore).not.toHaveBeenCalled();
		expect(sessionStorage.getItem(storageKey(1))).toBe(secondId);
	});

	it("clears forgotten IDs across owner generations", async () => {
		const events = callbacks();
		const { result, rerender } = renderHook(({ userId }) => useAssistantHistory({ userId, ...events }), { initialProps: { userId: 1 } });
		act(() => result.current.forget(firstId));
		rerender({ userId: 2 });
		await flush();
		await act(async () => { await result.current.save(firstId, "Other owner", initialMessages); });
		expect(agentApi.saveConversation).toHaveBeenCalledOnce();
		expect(events.onSaved).toHaveBeenCalledOnce();
	});

	it("forgets an active conversation and prevents its queued save from restarting", async () => {
		const pending = deferred<void>();
		vi.mocked(agentApi.saveConversation).mockReturnValueOnce(pending.promise);
		const events = callbacks();
		const { result } = renderHook(() => useAssistantHistory({ userId: 1, ...events }));
		let lastSave!: Promise<void>;
		act(() => { result.current.select(firstId); void result.current.save(firstId, "First", initialMessages); lastSave = result.current.save(firstId, "Latest", latestMessages); });
		await waitFor(() => expect(agentApi.saveConversation).toHaveBeenCalledOnce());
		act(() => result.current.forget(firstId));
		expect(vi.mocked(agentApi.saveConversation).mock.calls[0][3]?.aborted).toBe(true);
		await act(async () => { pending.resolve(); await lastSave; });
		expect(agentApi.saveConversation).toHaveBeenCalledOnce();
		expect(events.onSaved).not.toHaveBeenCalled();
		expect(sessionStorage.getItem(storageKey(1))).toBeNull();
	});
});
