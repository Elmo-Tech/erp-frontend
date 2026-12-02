"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isAxiosError } from "axios";
import { GripHorizontal, Headphones, History, Loader2, Maximize2, Mic, Minimize2, Minus, RotateCcw, Send, Sparkles, Square, Trash2, User } from "lucide-react";
import { agentApi } from "@/entities/agent/api/agent.api";
import type { AssistantChatResponse, AssistantConversationMessage, AssistantConversationSummary, AssistantMessage, AssistantPreparedAction, AssistantUsage } from "@/entities/agent/model/types";
import { useAuthStore } from "@/entities/user/model/auth.store";
import { getAssistantErrorMessage } from "../model/assistant-error";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { AssistantActionCard } from "./AssistantActionCard";
import { AssistantMessageContent } from "./AssistantMessageContent";
import { ASSISTANT_HISTORY_QUERY_KEY, AssistantHistoryList } from "./AssistantHistoryList";
import { AssistantBot3D, type BotState } from "./AssistantBot3D";
import { AssistantRobotIcon } from "./AssistantRobotIcon";
import { AssistantUsageMeter } from "./AssistantUsageMeter";
import { AssistantVoiceControls } from "./AssistantVoiceControls";
import { AssistantVoiceOrb, type OrbState } from "./AssistantVoiceOrb";
import { useVoiceChat } from "../model/useVoiceChat";
import { useAssistantHistory } from "../model/useAssistantHistory";

interface Position { x: number; y: number }
interface Size { width: number; height: number }
type ChatEntry = AssistantConversationMessage;

const MIN_WIDTH = 320;
const MIN_HEIGHT = 360;
const DEFAULT_WIDTH = 432;
const DEFAULT_HEIGHT = 620;
type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** Title for a saved conversation: first user message, trimmed. */
export function conversationTitle(messages: ChatEntry[]): string {
	const first = messages.find((message) => message.role === "user")?.content ?? "محادثة جديدة";
	const compact = first.replace(/\s+/g, " ").trim();
	return compact.length > 60 ? `${compact.slice(0, 60)}…` : compact || "محادثة جديدة";
}

const SUGGESTIONS = [
	{ label: "مشروع جديد", prompt: "عاوز أنشئ مشروع جديد مع وصف وتاسكات" },
	{ label: "إضافة تاسك", prompt: "ضيف تاسك بوصف تفصيلي لمشروع موجود" },
	{ label: "تعيين 3 ساعات", prompt: "عيّن 3 ساعات تقديرية لتاسك، من غير تشغيل Timer" },
	{ label: "افتح الوقت", prompt: "افتح الوقت لتاسك وابدأ تسجيل وقت شغلي" },
	{ label: "وقف الوقت", prompt: "وقف الوقت الشغال عندي حاليًا" },
];

export function clampPosition(position: Position, width: number, height: number, viewportWidth: number, viewportHeight: number): Position {
	return {
		x: Math.max(16, Math.min(position.x, viewportWidth - width - 16)),
		y: Math.max(16, Math.min(position.y, viewportHeight - height - 16)),
	};
}

export function buildChatHistory(messages: ChatEntry[], content: string): AssistantMessage[] {
	const history = messages.filter((message) => !message.receiptOnly).slice(-10).map((message) => ({ role: message.role, content: message.content.slice(0, 6000) }));
	while (history.reduce((total, message) => total + message.content.length, content.length) > 18000 && history.length > 0) history.splice(0, 2);
	return [...history, { role: "user", content }];
}

export function PersonalAssistant() {
	const userId = useAuthStore((state) => state.user?.userId);
	const allowed = useAuthStore((state) => state.isAuthenticated && state.permissions.some((permission) => permission.permissionName === "use_ai_agent" && permission.access));
	if (!allowed || userId == null) return null;
	return <AssistantWindow key={userId} userId={userId} />;
}

function AssistantWindow({ userId }: { userId: number }) {
	const queryClient = useQueryClient();
	const pathname = usePathname();
	const fullPage = pathname === "/dashboard/assistant";
	const [returnPath, setReturnPath] = useState("/dashboard/my-workspace");
	const [open, setOpen] = useState(false);
	const [position, setPosition] = useState<Position | null>(null);
	const [messages, setMessages] = useState<ChatEntry[]>([]);
	const [conversationId, setConversationId] = useState<string>(() => crypto.randomUUID());
	const [usage, setUsage] = useState<AssistantUsage | null>(null);
	const [actionBusy, setActionBusy] = useState(false);
	const [draft, setDraft] = useState("");
	const [transcriptNeedsReview, setTranscriptNeedsReview] = useState(false);
	const [transcriptReviewReason, setTranscriptReviewReason] = useState<string | undefined>();
	const [pending, setPending] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [showHistory, setShowHistory] = useState(false);
	const [size, setSize] = useState<Size | null>(null);
	const [recording, setRecording] = useState(false);
	const [openingMicrophone, setOpeningMicrophone] = useState(false);
	const [transcribing, setTranscribing] = useState(false);
	const recorder = useRef<MediaRecorder | null>(null);
	const dictationRequest = useRef<AbortController | null>(null);
	const dictationGeneration = useRef(0);
	const panel = useRef<HTMLElement>(null);
	const launcher = useRef<HTMLButtonElement>(null);
	const input = useRef<HTMLTextAreaElement>(null);
	const transcript = useRef<HTMLDivElement>(null);
	const activeRequest = useRef<AbortController | null>(null);
	const latestMessages = useRef<ChatEntry[]>([]);
	latestMessages.current = messages;
	const drag = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null);
	const resize = useRef<{ pointerId: number; edge: ResizeEdge; startX: number; startY: number; start: Size; startPos: Position } | null>(null);
	const history = useAssistantHistory({
		userId,
		onRestore: (detail) => { setMessages(detail.messages); setConversationId(detail.id); },
		onSaved: () => { void queryClient.invalidateQueries({ queryKey: ASSISTANT_HISTORY_QUERY_KEY }); },
		onError: setError,
	});

	useEffect(() => () => activeRequest.current?.abort(), []);
	useEffect(() => {
		if (open || fullPage) input.current?.focus();
	}, [open, fullPage]);
	useEffect(() => {
		if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
	}, [messages, pending, open, fullPage, error]);
	useEffect(() => {
		// Show the provider budget before the first message of a session.
		if (!open && !fullPage) return;
		const controller = new AbortController();
		// The meter is informational: never let a missing or failing budget read break the chat.
		void (async () => {
			try {
				const response = await agentApi.usage?.(controller.signal);
				if (response && !controller.signal.aborted) setUsage(response.usage);
			} catch {
				// Ignored: the meter stays hidden when the budget is unavailable.
			}
		})();
		return () => controller.abort();
	}, [open, fullPage]);
	useEffect(() => {
		const resize = () => {
			if (fullPage) return;
			const rect = panel.current?.getBoundingClientRect();
			if (rect) setPosition((current) => current ? clampPosition(current, rect.width, rect.height, window.innerWidth, window.innerHeight) : null);
		};
		window.addEventListener("resize", resize);
		return () => window.removeEventListener("resize", resize);
	}, [fullPage]);

	const move = (next: Position) => {
		const rect = panel.current?.getBoundingClientRect();
		if (rect) setPosition(clampPosition(next, rect.width, rect.height, window.innerWidth, window.innerHeight));
	};
	const startDrag = (event: PointerEvent<HTMLButtonElement>) => {
		if (!event.isPrimary || event.button !== 0) return;
		const rect = panel.current?.getBoundingClientRect();
		if (!rect) return;
		drag.current = { pointerId: event.pointerId, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
		if (drag.current?.pointerId !== event.pointerId) return;
		move({ x: event.clientX - drag.current.offsetX, y: event.clientY - drag.current.offsetY });
	};
	const endDrag = () => { drag.current = null; };
	const moveByKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (event.key === "Home") { event.preventDefault(); setPosition(null); return; }
		const delta: Record<string, Position> = { ArrowLeft: { x: -24, y: 0 }, ArrowRight: { x: 24, y: 0 }, ArrowUp: { x: 0, y: -24 }, ArrowDown: { x: 0, y: 24 } };
		const step = delta[event.key];
		const rect = panel.current?.getBoundingClientRect();
		if (step && rect) { event.preventDefault(); move({ x: rect.left + step.x, y: rect.top + step.y }); }
	};
	const startResize = (edge: ResizeEdge) => (event: PointerEvent<HTMLDivElement>) => {
		if (!event.isPrimary || event.button !== 0) return;
		const rect = panel.current?.getBoundingClientRect();
		if (!rect) return;
		resize.current = { pointerId: event.pointerId, edge, startX: event.clientX, startY: event.clientY, start: { width: rect.width, height: rect.height }, startPos: { x: rect.left, y: rect.top } };
		event.currentTarget.setPointerCapture(event.pointerId);
		event.preventDefault();
	};
	const moveResize = (event: PointerEvent<HTMLDivElement>) => {
		const active = resize.current;
		if (!active || active.pointerId !== event.pointerId) return;
		const dx = event.clientX - active.startX;
		const dy = event.clientY - active.startY;
		const maxWidth = Math.max(MIN_WIDTH, window.innerWidth - 32);
		const maxHeight = Math.max(MIN_HEIGHT, window.innerHeight - 112);
		let { width, height } = active.start;
		let { x, y } = active.startPos;
		if (active.edge.includes("e")) width = Math.min(maxWidth, Math.max(MIN_WIDTH, active.start.width + dx));
		if (active.edge.includes("w")) {
			width = Math.min(maxWidth, Math.max(MIN_WIDTH, active.start.width - dx));
			x = active.startPos.x + (active.start.width - width);
		}
		if (active.edge.includes("s")) height = Math.min(maxHeight, Math.max(MIN_HEIGHT, active.start.height + dy));
		if (active.edge.includes("n")) {
			height = Math.min(maxHeight, Math.max(MIN_HEIGHT, active.start.height - dy));
			y = active.startPos.y + (active.start.height - height);
		}
		setSize({ width, height });
		setPosition(clampPosition({ x, y }, width, height, window.innerWidth, window.innerHeight));
	};
	const endResize = () => { resize.current = null; };
	const resizeByKeyboard = (edge: ResizeEdge) => (event: KeyboardEvent<HTMLDivElement>) => {
		const rect = panel.current?.getBoundingClientRect();
		if (!rect) return;
		const step = 24;
		const current = size ?? { width: rect.width, height: rect.height };
		const grow = edge.includes("e") ? { width: current.width + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0) } : {};
		const down = edge.includes("s") ? (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0) : 0;
		if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const width = Math.min(Math.max(MIN_WIDTH, grow.width ?? current.width), Math.max(MIN_WIDTH, window.innerWidth - 32));
			const height = Math.min(Math.max(MIN_HEIGHT, current.height + down), Math.max(MIN_HEIGHT, window.innerHeight - 112));
			setSize({ width, height });
		}
	};

	const openHistory = () => setShowHistory((value) => !value);
	const loadConversation = async (summary: AssistantConversationSummary) => {
		if (activeRequest.current || history.isRestoring() || voice.active) return;
		const controller = new AbortController();
		activeRequest.current = controller;
		setError(null);
		try {
			const detail = await agentApi.getConversation(summary.id, controller.signal);
			if (!controller.signal.aborted) {
				setMessages(detail.messages);
				setConversationId(detail.id);
				history.select(detail.id);
				setDraft("");
				setTranscriptNeedsReview(false);
				setShowHistory(false);
				input.current?.focus();
			}
		} catch (cause) {
			if (!controller.signal.aborted) setError(getAssistantErrorMessage(cause, "Could not open this conversation."));
		} finally {
			if (!controller.signal.aborted) activeRequest.current = null;
		}
	};
	const deleteConversation = (deletedId: string) => {
		history.forget(deletedId);
		if (deletedId === conversationId) {
			setMessages([]);
			setConversationId(crypto.randomUUID());
		}
	};

	const minimize = () => { voice.end(); setOpen(false); launcher.current?.focus(); };
	const updateAction = (action: AssistantPreparedAction) => {
		const updated = latestMessages.current.map((entry) => ({ ...entry, actions: entry.actions?.map((existing) => existing.actionId === action.actionId ? action : existing) }));
		latestMessages.current = updated;
		setMessages(updated);
		void persistConversation(conversationId, updated);
	};
	const performAction = async (actionId: string, execute: boolean) => {
		if (activeRequest.current || history.isRestoring()) return;
		// The card click remains the only approval; stop any microphone activity first.
		if (voice.active && voice.phase !== "paused" && voice.phase !== "review") voice.toggleMute();
		const controller = new AbortController();
		activeRequest.current = controller;
		setActionBusy(true);
		setError(null);
		try {
			const response = execute ? await agentApi.executePreparedAction(actionId, controller.signal) : await agentApi.cancelPreparedAction(actionId, controller.signal);
			if (controller.signal.aborted) return;
			updateAction(response.action);
			if (response.action.status === "executed") {
				void queryClient.invalidateQueries({ predicate: (query) => ["projects", "project-execution", "personal-tasks", "hr", "dashboard", "clients", "reports", "agent"].includes(String(query.queryKey[0])) });
			}
		} catch (cause) {
			if (!controller.signal.aborted) {
				setError(getAssistantErrorMessage(cause, "Could not complete the operation. Retry the same confirmation safely."));
				if (isAxiosError(cause) && [403, 404, 409, 410].includes(cause.response?.status ?? 0)) {
					setMessages((current) => current.map((entry) => ({ ...entry, actions: entry.actions?.map((action) => action.actionId === actionId ? { ...action, status: "cancelled" } : action) })));
				}
			}
		} finally {
			if (!controller.signal.aborted) { activeRequest.current = null; setActionBusy(false); }
		}
	};
	const newConversation = async () => {
		if (activeRequest.current || history.isRestoring() || voice.active) return;
		const prepared = messages.flatMap((entry) => entry.actions ?? []).filter((action) => action.status === "prepared");
		const controller = new AbortController();
		activeRequest.current = controller;
		setActionBusy(true);
		try {
			if (prepared.length) await Promise.all(prepared.map((action) => agentApi.cancelPreparedAction(action.actionId, controller.signal)));
			if (!controller.signal.aborted) { history.select(null); setMessages([]); setDraft(""); setTranscriptNeedsReview(false); setError(null); setConversationId(crypto.randomUUID()); input.current?.focus(); }
		} catch (cause) {
			if (!controller.signal.aborted) setError(getAssistantErrorMessage(cause, "Could not cancel the old preview. Please try again."));
		} finally {
			if (!controller.signal.aborted) { activeRequest.current = null; setActionBusy(false); }
		}
	};
	/** Save references only; status, fields and receipts are rehydrated by the server. */
	const persistConversation = (id: string, entries: ChatEntry[]) => {
		const stored = entries.filter((entry) => !entry.receiptOnly).map(({ role, content, actions, actionIds }) => ({
			role,
			content,
			...(role === "assistant" && (actions?.length || actionIds?.length) ? { actionIds: actions?.map((action) => action.actionId) ?? actionIds } : {}),
		}));
		return history.save(id, conversationTitle(entries), stored);
	};

	const stopRecording = () => {
		const active = recorder.current;
		if (active && active.state !== "inactive") active.stop();
	};
	const startRecording = async () => {
		if (recording || openingMicrophone || transcribing || pending !== null || voice.active) return;
		setError(null);
		if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
			setError("This browser does not expose a microphone here. Voice input needs https or localhost.");
			return;
		}
		if (typeof MediaRecorder === "undefined") { setError("Recording is not supported in this browser."); return; }
		const generation = ++dictationGeneration.current;
		setOpeningMicrophone(true);
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
		} catch (cause) {
			if (generation !== dictationGeneration.current) return;
			setOpeningMicrophone(false);
			// Distinguish the causes: a blocked permission and a missing device need different fixes.
			const name = cause instanceof DOMException ? cause.name : "";
			setError(
				name === "NotAllowedError" || name === "SecurityError"
					? "Microphone access is blocked. Allow it for this site in the browser address bar, then try again."
					: name === "NotFoundError" || name === "OverconstrainedError"
						? "No microphone was found. Connect one and check your system input device."
						: name === "NotReadableError"
							? "The microphone is in use by another app. Close it and try again."
							: `Could not start recording${name ? ` (${name})` : ""}. Please try again.`,
			);
			return;
		}
		if (generation !== dictationGeneration.current) { stream.getTracks().forEach((track) => track.stop()); return; }
		setOpeningMicrophone(false);
		const chunks: BlobPart[] = [];
		let media: MediaRecorder;
		try {
			const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
			media = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 128_000 });
		} catch {
			stream.getTracks().forEach((track) => track.stop());
			setError("Could not start the audio recorder. Please try another browser.");
			return;
		}
		recorder.current = media;
		media.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
		media.onstop = async () => {
			// Always release the microphone, even when transcription fails.
			stream.getTracks().forEach((track) => track.stop());
			if (generation !== dictationGeneration.current) return;
			recorder.current = null;
			setRecording(false);
			const clip = new Blob(chunks, { type: media.mimeType || "audio/webm" });
			if (clip.size === 0) return;
			const controller = new AbortController();
			dictationRequest.current = controller;
			setTranscribing(true);
			try {
				const result = await agentApi.transcribe(clip, controller.signal);
				if (controller.signal.aborted || generation !== dictationGeneration.current) return;
				// Preserve recognized wording; uncertain audio is never silently rewritten.
				setDraft((current) => (current ? `${current} ${result.text}` : result.text).slice(0, 2000));
				setTranscriptNeedsReview(result.needsReview === true);
				setTranscriptReviewReason(result.reviewReason);
				input.current?.focus();
			} catch (cause) {
				if (!controller.signal.aborted && generation === dictationGeneration.current) setError(getAssistantErrorMessage(cause, "Could not transcribe the recording. Please try again."));
			} finally {
				if (!controller.signal.aborted && generation === dictationGeneration.current) { dictationRequest.current = null; setTranscribing(false); }
			}
		};
		try {
			media.start(250);
			setRecording(true);
		} catch {
			media.onstop = null;
			recorder.current = null;
			stream.getTracks().forEach((track) => track.stop());
			setError("Could not start recording. Please try again.");
		}
	};
	useEffect(() => () => {
		// User changes/unmounts discard audio, rather than uploading it from onstop.
		dictationGeneration.current += 1;
		dictationRequest.current?.abort();
		const media = recorder.current;
		if (media) {
			media.onstop = null;
			media.ondataavailable = null;
			try { if (media.state !== "inactive") media.stop(); } catch { /* Browser may already have stopped it. */ }
			media.stream.getTracks().forEach((track) => track.stop());
		}
	}, []);

	const sendMessage = async (text: string, signal?: AbortSignal): Promise<AssistantChatResponse | null> => {
		const content = text.trim();
		if (!content || content.length > 2000 || activeRequest.current || history.isRestoring() || signal?.aborted) return null;
		const controller = new AbortController();
		const abort = () => controller.abort();
		signal?.addEventListener("abort", abort, { once: true });
		activeRequest.current = controller;
		setPending(content);
		setDraft("");
		setTranscriptNeedsReview(false);
		setError(null);
		setMessages((current) => current.map((entry) => ({ ...entry, actions: entry.actions?.map((action) => action.status === "prepared" ? { ...action, status: "cancelled" } : action) })));
		try {
			const response = await agentApi.chat(buildChatHistory(messages, content), controller.signal, conversationId);
			if (!controller.signal.aborted) {
				const nextId = response.conversationId ?? conversationId;
				history.select(nextId, false);
				if (response.conversationId) setConversationId(response.conversationId);
				if (response.usage) setUsage(response.usage);
				// Append to the latest state (not the render-time closure) so the stale-card cancellation is kept.
				const turn: ChatEntry[] = [{ role: "user", content }, { role: "assistant", content: response.message, actions: response.actions ?? [] }];
				setMessages((current) => [...current, ...turn]);
				void persistConversation(nextId, [...latestMessages.current, ...turn]);
				return response;
			}
		} catch (cause) {
			if (!controller.signal.aborted) {
				setError(getAssistantErrorMessage(cause, "The assistant is unavailable. Please try again."));
				setDraft((current) => current || content);
			}
		} finally {
			signal?.removeEventListener("abort", abort);
			if (activeRequest.current === controller) { activeRequest.current = null; setPending(null); }
		}
		return null;
	};

	const voice = useVoiceChat({
		enabled: open || fullPage,
		onTurn: sendMessage,
		onError: setError,
		onTranscriptReview: (text, reason) => { setDraft(text); setTranscriptNeedsReview(true); setTranscriptReviewReason(reason); setError(null); },
	});
	useEffect(() => {
		if (transcriptNeedsReview && !voice.active) input.current?.focus();
	}, [transcriptNeedsReview, voice.active]);
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (voice.active || recording || openingMicrophone || transcribing) return;
		await sendMessage(draft);
	};
	const botState: BotState = voice.phase === "speaking" ? "speaking" : pending !== null || transcribing || ["starting", "transcribing", "thinking"].includes(voice.phase) ? "thinking" : recording ? "speaking" : "idle";
	// The 2D orb carries the finer-grained call states the 3D head cannot express.
	const orbState: OrbState = voice.phase === "paused" || voice.phase === "review" ? "muted"
		: voice.phase === "speaking" ? "speaking"
		: pending !== null || transcribing || ["starting", "transcribing", "thinking"].includes(voice.phase) ? "thinking"
		: voice.phase === "listening" || recording ? "listening"
		: "idle";
	// Recording uses the dictation meter; the voice session exposes its own analyser level.
	const orbLevel = voice.phase === "listening" ? voice.level : recording ? 0.5 : 0;

	return (
		<>
			{(open || fullPage) && (
				<section ref={panel} id="personal-assistant" role={fullPage ? "region" : "dialog"} aria-modal={fullPage ? undefined : false} aria-labelledby="assistant-title" onKeyDown={(event) => { if (!fullPage && event.key === "Escape") { event.stopPropagation(); minimize(); } }}
					className={cn("relative flex flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground", fullPage ? "h-[calc(100dvh-5.5rem)] min-h-[26rem] w-full shadow-sm" : "fixed z-[60] shadow-2xl")}
					style={fullPage ? undefined : { ...(size ? { width: size.width, height: size.height } : { width: Math.min(DEFAULT_WIDTH, typeof window === "undefined" ? DEFAULT_WIDTH : window.innerWidth - 32), height: Math.min(DEFAULT_HEIGHT, typeof window === "undefined" ? DEFAULT_HEIGHT : window.innerHeight - 112) }), ...(position ? { left: position.x, top: position.y } : { right: 16, bottom: 88 }) }}>
					{!fullPage && <ResizeHandles startResize={startResize} moveResize={moveResize} endResize={endResize} onKeyboard={resizeByKeyboard} />}
					<header className="relative flex shrink-0 items-center gap-1 overflow-hidden border-b bg-gradient-to-r from-primary/12 via-primary/5 to-transparent px-2 py-2 backdrop-blur">
						{/* Soft brand wash behind the header; purely decorative. */}
						<span aria-hidden="true" className="pointer-events-none absolute -top-10 start-6 size-24 rounded-full bg-primary/20 blur-3xl" />
						<span className="relative ms-1 flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-primary to-navy text-primary-foreground shadow-inner">
							<AssistantBot3D state={botState} fallback={<AssistantRobotIcon thinking={pending !== null} className="size-7" />} />
						</span>
						{fullPage ? (
							<div className="relative min-w-0 flex-1 p-1"><h2 id="assistant-title" className="text-sm font-semibold">MO ASSISTANT</h2><StatusLine orbState={orbState} /></div>
						) : (
							<button type="button" aria-label="Move assistant window" aria-describedby="assistant-move-help" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} onKeyDown={moveByKeyboard}
								className="relative flex min-w-0 flex-1 touch-none cursor-grab items-center gap-2 rounded-lg p-2 text-start outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing">
								<span className="min-w-0 flex-1"><span id="assistant-title" className="block truncate text-sm font-semibold">MO ASSISTANT</span><StatusLine orbState={orbState} /></span>
								<GripHorizontal className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
							</button>
						)}
						{fullPage ? (
							<><Button className="sm:hidden" size="icon-sm" variant="ghost" aria-label="Assistant history" aria-pressed={showHistory} disabled={voice.active || history.restoring} onClick={openHistory}><History /></Button><Button asChild size="sm" variant="outline"><Link href={returnPath} aria-label="Return to assistant popup" onClick={() => setOpen(true)}><Minimize2 />Back to popup</Link></Button></>
						) : (
							<>
								<span id="assistant-move-help" className="sr-only">Drag to move, use arrow keys, or press Home to return to the corner.</span>
								<Button size="icon-sm" variant={showHistory ? "secondary" : "ghost"} aria-label="Assistant history" aria-pressed={showHistory} disabled={voice.active} onClick={openHistory}><History /></Button>
								<Button asChild size="icon-sm" variant="ghost"><Link href="/dashboard/assistant" aria-label="Open full assistant page" onClick={() => setReturnPath(pathname || "/dashboard/my-workspace")}><Maximize2 /></Link></Button>
								<Button size="icon-sm" variant="ghost" aria-label="Reset assistant position" onClick={() => setPosition(null)}><RotateCcw /></Button>
								<Button size="icon-sm" variant="ghost" aria-label="Minimize assistant" onClick={minimize}><Minus /></Button>
							</>
						)}
					</header>
					{voice.active && <AssistantVoiceControls phase={voice.phase} level={voice.level} canBargeIn={voice.canBargeIn} onMute={voice.toggleMute} onEnd={voice.end} onFinish={voice.finishTurn} onInterrupt={voice.interrupt} />}
					<div className="flex min-h-0 flex-1">
					{fullPage && (
						<aside aria-label="Saved conversations" className="hidden w-48 shrink-0 flex-col border-e bg-muted/20 p-2 sm:flex lg:w-52">
							<div className="mb-2 flex items-center justify-between">
								<h3 className="text-xs font-semibold text-muted-foreground">History</h3>
								<Button size="icon-sm" variant="ghost" aria-label="New conversation" disabled={pending !== null || actionBusy || voice.active || history.restoring} onClick={() => void newConversation()}><Sparkles className="size-3.5" /></Button>
							</div>
							<AssistantHistoryList className="flex-1" activeId={conversationId} disabled={pending !== null || actionBusy || voice.active || history.saving || history.restoring} onSelect={(summary) => void loadConversation(summary)} onDelete={deleteConversation} />
							<AssistantUsageMeter usage={usage} className="mt-3 shrink-0" />
						</aside>
					)}
					{showHistory && (
						<div className={cn("absolute inset-x-0 top-[57px] bottom-0 z-10 flex flex-col bg-background p-2", fullPage && "sm:hidden")}>
							<div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold">History</h3><Button size="sm" variant="ghost" onClick={() => setShowHistory(false)}>Back to chat</Button></div>
							<AssistantHistoryList className="flex-1" activeId={conversationId} disabled={pending !== null || actionBusy || voice.active || history.saving || history.restoring} onSelect={(summary) => void loadConversation(summary)} onDelete={deleteConversation} />
						</div>
					)}
					<div className="flex min-w-0 flex-1 flex-col">
					<div ref={transcript} role="log" aria-label="Assistant conversation" aria-live="polite" aria-relevant="additions" className={cn("relative min-h-0 flex-1 overflow-y-auto overscroll-contain", fullPage ? "p-3 sm:p-4" : "p-3")}>
						{/* Drifting aurora backdrop: gives the panel depth without touching contrast of the bubbles. */}
						<span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
							<span className="motion-safe:assistant-aurora absolute -top-24 start-[-10%] size-64 rounded-full bg-primary/10 blur-3xl" />
							<span className="motion-safe:assistant-aurora absolute bottom-[-20%] end-[-10%] size-56 rounded-full bg-cyan/10 blur-3xl" style={{ animationDelay: "-7s" }} />
						</span>
						<div className="relative w-full space-y-3">
						{history.restoring && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />جاري استرجاع المحادثة ونتائج الإجراءات…</p>}
						{messages.length === 0 && pending === null && !history.restoring && (
							<div className={cn("flex flex-col items-center justify-center gap-3 text-center", fullPage ? "min-h-72 py-10" : "min-h-48 py-5")}>
								<div className={cn("relative", fullPage ? "size-44" : "size-28")}>
									{/* Concentric halos imply a live, listening presence before the first turn. */}
									<span className="absolute inset-0 rounded-full bg-primary/15 blur-2xl motion-safe:assistant-breathe" aria-hidden="true" />
									<span className="motion-safe:assistant-ripple absolute inset-0 rounded-full border border-primary/25 motion-reduce:hidden" aria-hidden="true" />
									<span className="motion-safe:assistant-ripple absolute inset-0 rounded-full border border-primary/20 motion-reduce:hidden" style={{ "--bar-delay": "1200ms" } as React.CSSProperties} aria-hidden="true" />
									<AssistantBot3D state={botState} className="relative" fallback={<AssistantVoiceOrb state={orbState} level={orbLevel} size="lg" className="size-full" />} />
								</div>
								<h2 className={cn("font-semibold", fullPage ? "text-xl" : "text-base")}>How can I help?</h2>
								<p dir="auto" className="max-w-64 text-sm leading-6 text-muted-foreground">أقدر أجهّز مشروع وتاسكات بوصف وساعات تقديرية، أو أفتح وأوقف وقت شغلك. هراجع معاك التفاصيل قبل أي تنفيذ.</p>
								{/* A visible invitation to start the call, mirroring the control in the footer. */}
								<span className="flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/5 px-3 py-1.5 text-[11px] font-medium text-primary">
									<Headphones className="size-3.5" aria-hidden="true" />اضغط Voice Chat وكلّمني بصوتك
								</span>
							</div>
						)}
						{messages.map((message, index) => <div key={index} className="space-y-3"><MessageBubble message={message.receiptOnly ? { ...message, content: "نتيجة محفوظة من المحادثة" } : message} />{message.actions?.map((action) => <AssistantActionCard key={action.actionId} action={action} expanded={fullPage} busy={pending !== null || actionBusy} onExecute={(actionId) => void performAction(actionId, true)} onCancel={(actionId) => void performAction(actionId, false)} />)}</div>)}
						{pending !== null && <><MessageBubble message={{ role: "user", content: pending }} /><ThinkingIndicator label="Assistant is thinking…" /></>}
						</div>
					</div>
					{transcriptNeedsReview && <p role="status" dir="rtl" className="mx-3 mb-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-6 text-foreground">{transcriptReviewReason === "truncated" ? "التسجيل طويل، والنص المعروض جزئي وماتبعتش تلقائيًا. أعد التسجيل بجمل أقصر علشان باقي كلامك مايضيعش." : "التسجيل محتاج مراجعة: الكلام اتحط كمسودة وماتبعتش تلقائيًا. راجع خصوصًا أسماء المشاريع والأرقام قبل الإرسال."}</p>}
					{error && <p role="alert" dir="auto" className="mx-3 mb-2 max-h-24 overflow-y-auto rounded-lg bg-destructive/10 p-3 text-xs leading-5 text-destructive">{error}</p>}
					<form onSubmit={submit} className={cn("shrink-0 border-t bg-muted/20", fullPage ? "p-2 sm:p-3" : "p-2")}>
						<div className="w-full">
						<div aria-label="Assistant suggestions" dir="rtl" className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
							{SUGGESTIONS.map((suggestion) => <button key={suggestion.label} type="button" disabled={pending !== null || actionBusy || voice.active || history.restoring} onClick={() => { setDraft(suggestion.prompt); input.current?.focus(); }} className="shrink-0 rounded-full border border-primary/20 bg-primary/5 px-2.5 py-1.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">{suggestion.label}</button>)}
						</div>
						<label htmlFor="assistant-message" className="sr-only">Message your assistant</label>
						<div className="flex items-end gap-2 rounded-xl border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/30">
							<textarea ref={input} id="assistant-message" dir="auto" value={draft} maxLength={2000} rows={2} disabled={voice.active} placeholder={voice.active ? "أنهِ الجلسة الصوتية للرجوع للكتابة…" : "اكتب رسالتك هنا…"} onChange={(event) => { setDraft(event.target.value); if (!event.target.value.trim()) setTranscriptNeedsReview(false); }}
								onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
								className="max-h-28 min-h-12 min-w-0 flex-1 resize-none bg-transparent px-1 py-1 text-sm leading-6 outline-none" />
							<Button
								type="button"
								size="icon-sm"
								variant={recording ? "destructive" : "ghost"}
								aria-label={recording ? "Stop recording" : "Dictate a message"}
								aria-pressed={recording}
								disabled={openingMicrophone || transcribing || pending !== null || actionBusy || voice.active || history.restoring}
								onClick={() => (recording ? stopRecording() : void startRecording())}
								className={cn(recording && "motion-safe:animate-pulse")}
							>
								{transcribing ? <Loader2 className="size-4 animate-spin" /> : recording ? <Square className="size-4" /> : <Mic className="size-4" />}
							</Button>
							<Button type="submit" size="icon-sm" aria-label="Send message" disabled={!draft.trim() || pending !== null || actionBusy || openingMicrophone || recording || transcribing || voice.active || history.restoring}><Send className="size-4" /></Button>
						</div>
						{(recording || transcribing) && (
							<p role="status" className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
								{recording ? (
									<>
										{/* Live bars read as "we are capturing audio right now". */}
										<span className="flex items-center gap-[2px]" aria-hidden="true">
											{[0.5, 1, 0.7, 0.9, 0.6].map((weight, index) => (
												<span key={index} className="motion-safe:assistant-bar w-[2px] rounded-full bg-destructive motion-reduce:h-2" style={{ height: `${weight * 12}px`, "--bar-delay": `${index * 90}ms` } as React.CSSProperties} />
											))}
										</span>
										بسجّل… اضغط الزرار تاني لما تخلص
									</>
								) : (
									<><Loader2 className="size-3 animate-spin" aria-hidden="true" />بحوّل الصوت لنص…</>
								)}
							</p>
						)}
						<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
							{!voice.active ? <Button type="button" size="sm" variant="outline" aria-label="Start voice chat" disabled={recording || openingMicrophone || transcribing || pending !== null || actionBusy || history.restoring || draft.trim().length > 0} title={draft.trim() ? "ابعت المسودة أو امسحها قبل بدء الجلسة" : "بدء محادثة بصوتك مع رد صوتي واستماع تلقائي"} onClick={() => { if (history.isRestoring()) return; setError(null); setShowHistory(false); void voice.start(); }}><Headphones className="size-4" />Voice Chat</Button> : <span className="font-medium text-primary">Arabic voice · Groq</span>}
							<span>Confirm each action · Avoid sharing secrets</span>
							<Button type="button" size="icon-sm" variant="ghost" aria-label="New conversation" disabled={pending !== null || actionBusy || messages.length === 0 || voice.active} onClick={() => void newConversation()}><Trash2 className="size-3.5" /></Button>
						</div>
						</div>
					</form>
					</div>
					</div>
				</section>
			)}
			{!fullPage && <Button ref={launcher} type="button" aria-label={open ? "Minimize personal assistant" : "Open personal assistant"} aria-expanded={open} aria-controls={open ? "personal-assistant" : undefined} onClick={() => { if (open) minimize(); else { setPosition((current) => current ? clampPosition(current, Math.min(DEFAULT_WIDTH, window.innerWidth - 32), Math.min(DEFAULT_HEIGHT, window.innerHeight - 112), window.innerWidth, window.innerHeight) : null); setOpen(true); } }}
				className="fixed right-4 bottom-4 z-[60] size-14 rounded-full bg-gradient-to-br from-primary to-navy p-2 text-primary-foreground shadow-xl transition-transform hover:scale-105 motion-reduce:transform-none">
				{/* Halo pulses whenever a turn is in flight, so background work stays visible when minimised. */}
				{orbState !== "idle" && <span className="motion-safe:assistant-breathe pointer-events-none absolute inset-0 rounded-full bg-primary/40 blur-md" aria-hidden="true" />}
				{open ? <Minus className="relative size-6" /> : (
					<span className="pointer-events-none relative size-full" aria-hidden="true">
						<AssistantBot3D state={botState} fallback={<AssistantRobotIcon thinking={pending !== null} />} />
					</span>
				)}
				<span className={cn("absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-background", orbState === "idle" ? "bg-success" : "bg-primary motion-safe:animate-pulse")} aria-hidden="true" />
			</Button>}
		</>
	);
}

/** Invisible edge + corner grips. Edges use cursor resize; corners resize two axes at once. */
function ResizeHandles({ startResize, moveResize, endResize, onKeyboard }: {
	startResize: (edge: ResizeEdge) => (event: PointerEvent<HTMLDivElement>) => void;
	moveResize: (event: PointerEvent<HTMLDivElement>) => void;
	endResize: () => void;
	onKeyboard: (edge: ResizeEdge) => (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
	const handles: Array<{ edge: ResizeEdge; className: string; cursor: string; label: string }> = [
		{ edge: "n", className: "top-0 left-3 right-3 h-1.5", cursor: "cursor-ns-resize", label: "Resize from top" },
		{ edge: "s", className: "bottom-0 left-3 right-3 h-1.5", cursor: "cursor-ns-resize", label: "Resize from bottom" },
		{ edge: "e", className: "right-0 top-3 bottom-3 w-1.5", cursor: "cursor-ew-resize", label: "Resize from right" },
		{ edge: "w", className: "left-0 top-3 bottom-3 w-1.5", cursor: "cursor-ew-resize", label: "Resize from left" },
		{ edge: "ne", className: "top-0 right-0 size-3", cursor: "cursor-nesw-resize", label: "Resize from top right corner" },
		{ edge: "nw", className: "top-0 left-0 size-3", cursor: "cursor-nwse-resize", label: "Resize from top left corner" },
		{ edge: "se", className: "bottom-0 right-0 size-3", cursor: "cursor-nwse-resize", label: "Resize from bottom right corner" },
		{ edge: "sw", className: "bottom-0 left-0 size-3", cursor: "cursor-nesw-resize", label: "Resize from bottom left corner" },
	];
	return (
		<>
			{handles.map((handle) => (
				<div
					key={handle.edge}
					role="separator"
					tabIndex={0}
					aria-label={handle.label}
					aria-orientation={handle.edge === "e" || handle.edge === "w" ? "vertical" : "horizontal"}
					onPointerDown={startResize(handle.edge)}
					onPointerMove={moveResize}
					onPointerUp={endResize}
					onPointerCancel={endResize}
					onKeyDown={onKeyboard(handle.edge)}
					className={cn("absolute z-20 touch-none select-none outline-none focus-visible:bg-primary/30", handle.cursor, handle.className)}
				/>
			))}
		</>
	);
}

function MessageBubble({ message }: { message: AssistantMessage }) {
	const isUser = message.role === "user";
	return (
		<div className={cn("flex items-end gap-2 motion-safe:assistant-message-in", isUser ? "flex-row-reverse" : "flex-row")}>
			{/* Small speaker chip: makes the thread read like a conversation between two parties. */}
			<span
				aria-hidden="true"
				className={cn(
					"mb-0.5 grid size-7 shrink-0 place-items-center rounded-full text-[10px] font-bold shadow-sm ring-1",
					isUser ? "bg-secondary text-secondary-foreground ring-border" : "bg-gradient-to-br from-primary to-navy text-primary-foreground ring-primary/30",
				)}
			>
				{isUser ? <User className="size-3.5" /> : <Sparkles className="size-3.5" />}
			</span>
			<div
				className={cn(
					"relative min-w-0 max-w-[calc(100%-2.25rem)] px-3.5 py-2.5 text-sm leading-6 shadow-sm ring-1 transition-shadow hover:shadow-md",
					isUser
						? "rounded-2xl rounded-br-sm bg-gradient-to-br from-primary to-primary-hover text-primary-foreground ring-primary/25"
						: "rounded-2xl rounded-bl-sm bg-card text-card-foreground ring-border/60",
				)}
			>
				<span className="sr-only">{isUser ? "You: " : "Assistant: "}</span>
				{isUser ? <p dir="auto" className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.content}</p> : <AssistantMessageContent content={message.content} />}
			</div>
		</div>
	);
}

/** Live status under the title: a coloured pulse plus a short label, like a call subtitle. */
function StatusLine({ orbState }: { orbState: OrbState }) {
	const label = orbState === "listening" ? "بستمع ليك…" : orbState === "thinking" ? "بفكّر…" : orbState === "speaking" ? "بتكلم…" : orbState === "muted" ? "المايك مكتوم" : "Groq · Preview before execute";
	const live = orbState !== "idle" && orbState !== "muted";
	return (
		<span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
			<span
				aria-hidden="true"
				className={cn("size-1.5 shrink-0 rounded-full", orbState === "muted" ? "bg-muted-foreground" : live ? "bg-primary motion-safe:animate-pulse" : "bg-success")}
			/>
			<span className="truncate" dir="auto">{label}</span>
		</span>
	);
}

/** Animated "the assistant is composing" row: three lifting dots plus a shimmering line. */
function ThinkingIndicator({ label }: { label: string }) {
	return (
		<div className="flex items-end gap-2 motion-safe:assistant-message-in">
			<span aria-hidden="true" className="mb-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-navy text-primary-foreground shadow-sm ring-1 ring-primary/30">
				<Sparkles className="size-3.5 motion-safe:animate-pulse" />
			</span>
			<div className="rounded-2xl rounded-bl-sm bg-card px-3.5 py-3 shadow-sm ring-1 ring-border/60">
				<p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
					<span className="flex items-center gap-1" aria-hidden="true">
						{[0, 1, 2].map((index) => (
							<span
								key={index}
								className="motion-safe:assistant-dot size-1.5 rounded-full bg-primary"
								style={{ "--bar-delay": `${index * 160}ms` } as React.CSSProperties}
							/>
						))}
					</span>
					{label}
				</p>
			</div>
		</div>
	);
}
