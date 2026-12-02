"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { agentApi } from "@/entities/agent/api/agent.api";
import type { AssistantConversationDetail, AssistantConversationMessageInput } from "@/entities/agent/model/types";

interface Options {
	userId: number;
	onRestore: (conversation: AssistantConversationDetail) => void;
	onSaved: () => void;
	onError: (message: string) => void;
}

/** Store only an owner-scoped conversation ID in the browser, never transcript/card data. */
function remember(key: string, id: string | null) {
	try {
		if (id) sessionStorage.setItem(key, id);
		else sessionStorage.removeItem(key);
	} catch { /* History can still be opened manually when storage is unavailable. */ }
}

export function useAssistantHistory(options: Options) {
	const { userId } = options;
	const key = `mo-assistant:conversation:${userId}`;
	const callbacks = useRef(options);
	const generation = useRef(0);
	const selection = useRef<string | null>(null);
	const queue = useRef<Promise<void>>(Promise.resolve());
	const controllers = useRef(new Map<AbortController, string>());
	const forgotten = useRef(new Set<string>());
	const restoringRequest = useRef<AbortController | null>(null);
	const [restoring, setRestoring] = useState(false);
	const [saving, setSaving] = useState(false);
	useEffect(() => { callbacks.current = options; }, [options]);

	const select = useCallback((id: string | null, stored = true) => {
		if (restoringRequest.current) {
			restoringRequest.current.abort();
			restoringRequest.current = null;
			setRestoring(false);
		}
		const changed = selection.current !== id;
		selection.current = id;
		if (stored || changed) remember(key, stored ? id : null);
	}, [key]);

	useEffect(() => {
		const token = ++generation.current;
		const initialQueue = Promise.resolve();
		queue.current = initialQueue;
		selection.current = null;
		forgotten.current.clear();
		if (token > 1) void Promise.resolve().then(() => {
			if (generation.current === token) {
				if (queue.current === initialQueue) setSaving(false);
				if (!restoringRequest.current) setRestoring(false);
			}
		});
		let id: string | null = null;
		try { id = sessionStorage.getItem(key); } catch { /* Optional browser storage. */ }
		const controller = new AbortController();
		if (id && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)) {
			restoringRequest.current = controller;
			const selectedId = id;
			void Promise.resolve().then(async () => {
				if (controller.signal.aborted) return;
				setRestoring(true);
				try {
					const detail = await agentApi.getConversation(selectedId, controller.signal);
					if (!controller.signal.aborted && generation.current === token) {
						selection.current = detail.id;
						remember(key, detail.id);
						callbacks.current.onRestore(detail);
					}
				} catch (cause) {
					if (!controller.signal.aborted && generation.current === token) {
						if (isAxiosError(cause) && [403, 404].includes(cause.response?.status ?? 0)) remember(key, null);
						else callbacks.current.onError("تعذر استرجاع المحادثة المحفوظة. جرّب تحديث الصفحة أو افتحها من السجل.");
					}
				} finally {
					if (!controller.signal.aborted && generation.current === token) { restoringRequest.current = null; setRestoring(false); }
				}
			});
		} else if (id) remember(key, null);
		const active = controllers.current;
		return () => {
			generation.current += 1;
			controller.abort();
			restoringRequest.current = null;
			for (const pending of active.keys()) pending.abort();
			active.clear();
		};
	}, [key]);

	const save = useCallback((id: string, title: string, messages: AssistantConversationMessageInput[]) => {
		const token = generation.current;
		setSaving(true);
		// Serialize saves so a delayed earlier response cannot overwrite a newer turn or receipt.
		const next = queue.current.catch(() => undefined).then(async () => {
			if (generation.current !== token || forgotten.current.has(id)) return;
			const controller = new AbortController();
			controllers.current.set(controller, id);
			try {
				await agentApi.saveConversation(id, title, messages, controller.signal);
				if (!controller.signal.aborted && generation.current === token) {
					if (selection.current === id) remember(key, id);
					callbacks.current.onSaved();
				}
			} catch {
				if (!controller.signal.aborted && generation.current === token) callbacks.current.onError("تعذر حفظ آخر تحديث للمحادثة. تنفيذ الإجراء لا يتكرر؛ يمكنك المحاولة مجددًا لحفظ السجل.");
			} finally {
				controllers.current.delete(controller);
			}
		}).finally(() => {
			if (queue.current === next && generation.current === token) setSaving(false);
		});
		queue.current = next;
		return next;
	}, [key]);

	const forget = useCallback((id: string) => {
		forgotten.current.add(id);
		for (const [controller, savedId] of controllers.current) if (savedId === id) controller.abort();
		if (selection.current === id) select(null);
	}, [select]);

	return { restoring, saving, select, save, forget, isRestoring: () => restoringRequest.current !== null };
}
