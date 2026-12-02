"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { agentApi } from "@/entities/agent/api/agent.api";
import type { AssistantChatResponse } from "@/entities/agent/model/types";
import { getAssistantErrorMessage } from "./assistant-error";
import { speechChunks } from "./voice-audio";
import { BargeDetector, encodeWav, PCM_PROCESSOR } from "./voice-pcm";

export type VoicePhase = "idle" | "starting" | "listening" | "transcribing" | "thinking" | "speaking" | "paused" | "review";
type VoiceChatPhase = VoicePhase;

export interface UseVoiceChatOptions {
	enabled: boolean;
	onTurn: (text: string, signal: AbortSignal) => Promise<AssistantChatResponse | null>;
	onError: (message: string) => void;
	onTranscriptReview?: (text: string, reason?: string) => void;
}

type Snapshot = { phase: VoiceChatPhase; active: boolean; level: number; canBargeIn: boolean };
type Capture = {
	stream: MediaStream;
	recorder: MediaRecorder;
	input: MediaStreamAudioSourceNode;
	analyser: AnalyserNode;
	chunks: Blob[];
	bytes: number;
	voiced: number;
	started: number;
	lastVoice: number;
	timer: ReturnType<typeof setInterval>;
};

type PcmCapture = {
	stream: MediaStream;
	input: MediaStreamAudioSourceNode;
	node: AudioWorkletNode;
	frames: Float32Array[];
	samples: number;
	promoted: boolean;
	voiced: number;
	started: number;
	lastVoice: number;
	meterAt: number;
};

const IDLE: Snapshot = { phase: "idle", active: false, level: 0, canBargeIn: false };
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const WELCOME = "أهلاً بك، أنا مساعدك. كيف يمكنني مساعدتك؟";

// The session owns browser resources, never the conversation or action execution.
// Each asynchronous continuation must still own the current generation.
class VoiceSession {
	private snapshot = IDLE;
	private listeners = new Set<() => void>();
	private options: UseVoiceChatOptions;
	private generation = 0;
	private controller: AbortController | null = null;
	private context: AudioContext | null = null;
	private capture: Capture | null = null;
	private pcm: PcmCapture | null = null;
	private workletReady: Promise<void> | null = null;
	private source: AudioBufferSourceNode | null = null;
	private cancelPlayback: (() => void) | null = null;
	private sessionTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(options: UseVoiceChatOptions) {
		this.options = options;
	}

	configure(options: UseVoiceChatOptions) {
		this.options = options;
		if (!options.enabled) this.end();
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => { this.listeners.delete(listener); };
	};
	getSnapshot = () => this.snapshot;
	getServerSnapshot = () => IDLE;

	private update(phase: VoiceChatPhase, level = 0) {
		this.snapshot = { phase, active: phase !== "idle", level, canBargeIn: phase === "speaking" && !!this.pcm && !this.pcm.promoted };
		this.listeners.forEach((listener) => listener());
	}

	private current(token: number) {
		return token === this.generation && this.options.enabled && this.snapshot.active && !this.controller?.signal.aborted;
	}

	private stopPcm() {
		const pcm = this.pcm;
		this.pcm = null;
		if (!pcm) return;
		pcm.node.port.onmessage = null;
		pcm.node.port.close();
		pcm.node.disconnect();
		pcm.input.disconnect();
		pcm.stream.getTracks().forEach((track) => track.stop());
	}

	private stopCapture() {
		this.stopPcm();
		const capture = this.capture;
		this.capture = null;
		if (!capture) return;
		clearInterval(capture.timer);
		capture.recorder.ondataavailable = null;
		capture.recorder.onstop = null;
		capture.recorder.onerror = null;
		try { if (capture.recorder.state !== "inactive") capture.recorder.stop(); } catch { /* Already stopped by the browser. */ }
		capture.stream.getTracks().forEach((track) => track.stop());
		capture.input.disconnect();
		capture.analyser.disconnect();
	}

	private invalidate() {
		this.generation += 1;
		this.controller?.abort();
		this.controller = null;
		this.stopCapture();
		const source = this.source;
		this.cancelPlayback?.();
		this.cancelPlayback = null;
		try { source?.stop(); } catch { /* Playback may already have ended. */ }
		source?.disconnect();
		this.source = null;
	}

	// Stable arrow methods can safely be used as React effect cleanup callbacks.
	end = () => {
		this.invalidate();
		if (this.sessionTimer) clearTimeout(this.sessionTimer);
		this.sessionTimer = null;
		const context = this.context;
		this.context = null;
		this.workletReady = null;
		if (context && context.state !== "closed") void context.close().catch(() => {});
		if (this.snapshot !== IDLE) {
			this.snapshot = IDLE;
			this.listeners.forEach((listener) => listener());
		}
	};

	private fail(token: number, cause?: unknown) {
		if (!this.current(token)) return;
		this.end();
		this.options.onError(getAssistantErrorMessage(cause, "تعذر إكمال المحادثة الصوتية. تحقق من إذن الميكروفون والصوت ثم حاول مجدداً."));
	}

	private newOperation() {
		this.invalidate();
		this.controller = new AbortController();
		return this.generation;
	}

	start = async () => {
		if (!this.options.enabled || this.snapshot.active || document.hidden) return;
		const token = this.newOperation();
		this.update("starting");
		try {
			// Resume synchronously inside the click gesture, before any permissions/API await.
			this.context = new AudioContext();
			const unlocked = this.context.resume();
			this.sessionTimer = setTimeout(this.end, 5 * 60_000);
			await unlocked;
			if (!this.current(token)) return;
			await this.speak(WELCOME, token);
			if (this.current(token)) await this.listen(token);
		} catch (cause) { this.fail(token, cause); }
	};

	private async speak(text: string, token: number) {
		const waitingPhase = this.snapshot.phase === "starting" ? "starting" : "thinking";
		for (const chunk of speechChunks(text)) {
			if (!this.current(token)) return;
			this.update(waitingPhase);
			const audio = await agentApi.speech(chunk, this.controller!.signal);
			if (!this.current(token)) return;
			const bytes = await audio.arrayBuffer();
			if (!this.current(token)) return;
			const context = this.context!;
			const decoded = await context.decodeAudioData(bytes);
			if (!this.current(token)) return;
			const source = context.createBufferSource();
			this.source = source;
			// Welcome remains permission-free until it finishes. Only actual reply playback monitors.
			if (waitingPhase !== "starting") await this.monitor(token, source);
			if (!this.current(token)) return;
			await new Promise<void>((resolve, reject) => {
				const finish = (error?: unknown) => {
					source.onended = null;
					source.disconnect();
					if (this.source === source) this.source = null;
					this.cancelPlayback = null;
					if (this.pcm && !this.pcm.promoted) this.stopPcm();
					if (error) reject(error);
					else resolve();
				};
				this.cancelPlayback = () => finish();
				source.buffer = decoded;
				source.onended = () => finish();
				try {
					source.connect(context.destination);
					this.update("speaking");
					source.start();
				} catch (error) {
					finish(error);
				}
			});
		}
	}

	private async monitor(token: number, source: AudioBufferSourceNode) {
		const context = this.context!;
		// Require an explicit browser AEC capability AND enabled track setting. Otherwise manual interrupt wins.
		if (!context.audioWorklet || typeof AudioWorkletNode === "undefined" ||
			!navigator.mediaDevices.getSupportedConstraints?.().echoCancellation) return;
		let stream: MediaStream | null = null;
		let input: MediaStreamAudioSourceNode | null = null;
		let node: AudioWorkletNode | null = null;
		try {
			if (!this.workletReady) {
				const url = URL.createObjectURL(new Blob([PCM_PROCESSOR], { type: "text/javascript" }));
				this.workletReady = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
			}
			await this.workletReady;
			if (!this.current(token)) return;
			stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
			if (!this.current(token) || stream.getAudioTracks()[0]?.getSettings().echoCancellation !== true) {
				stream.getTracks().forEach((track) => track.stop());
				return;
			}
			input = context.createMediaStreamSource(stream);
			node = new AudioWorkletNode(context, "assistant-voice-pcm", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit" });
			input.connect(node, 0, 0);
			source.connect(node, 0, 1);
			// Processor output is always zero: never route microphone audio to speakers.
			node.connect(context.destination);
			const pcm: PcmCapture = { stream, input, node, frames: [], samples: 0, promoted: false, voiced: 0, started: 0, lastVoice: 0, meterAt: 0 };
			this.pcm = pcm;
			const detector = new BargeDetector();
			node.port.onmessage = ({ data }: MessageEvent<{ mic: Float32Array; reference: Float32Array }>) => {
				if (this.pcm !== pcm || !this.snapshot.active) return;
				if (!pcm.promoted && this.snapshot.phase !== "speaking") return;
				const { mic, reference } = data;
				pcm.frames.push(mic);
				pcm.samples += mic.length;
				if (!pcm.promoted) {
					const confirmed = detector.feed(mic, reference, context.sampleRate);
					// Pin the FIRST candidate phoneme and its pre-roll across brief natural pauses.
					// Candidate expiry/echo rejection releases the pin; retention is bounded to ~920ms.
					const limit = Math.ceil(context.sampleRate * (0.32 + detector.candidateMs / 1000));
					while (pcm.frames.length > 1 && pcm.samples - pcm.frames[0].length >= limit) pcm.samples -= pcm.frames.shift()!.length;
					if (confirmed) this.promotePcm();
					return;
				}
				const now = Date.now();
				const rms = Math.sqrt(mic.reduce((sum, value) => sum + value * value, 0) / mic.length);
				if (rms >= 0.018) { pcm.voiced += mic.length / context.sampleRate * 1000; pcm.lastVoice = now; }
				// Keep full-rate audio but avoid re-rendering the dashboard on every worklet quantum.
				if (now - pcm.meterAt >= 100) { pcm.meterAt = now; this.update("listening", Math.min(1, rms * 8)); }
				if (44 + pcm.samples * 2 > MAX_UPLOAD_BYTES) { this.fail(this.generation); return; }
				if (pcm.voiced >= 240 && (now - pcm.lastVoice >= 1100 || pcm.samples >= context.sampleRate * 20)) this.finishTurn();
				else if (pcm.voiced < 240 && now - pcm.started >= 15_000) this.pause();
			};
			node.onprocessorerror = () => {
				if (this.pcm !== pcm) return;
				if (pcm.promoted) this.fail(this.generation);
				else { this.stopPcm(); this.update("speaking"); }
			};
		} catch {
			// Worklet/CSP/AEC failures disable only automatic interruption, never the call.
			stream?.getTracks().forEach((track) => track.stop());
			input?.disconnect();
			node?.disconnect();
		}
	}

	private promotePcm(automatic = true) {
		const pcm = this.pcm;
		if (!pcm || pcm.promoted) return;
		pcm.promoted = true;
		pcm.started = pcm.lastVoice = Date.now();
		pcm.voiced = automatic ? 240 : 0;
		// Invalidate all old STT/chat/TTS continuations without stopping this very capture.
		this.generation += 1;
		this.controller?.abort();
		this.controller = new AbortController();
		const source = this.source;
		this.cancelPlayback?.();
		this.cancelPlayback = null;
		try { source?.stop(); } catch { /* Already ended. */ }
		source?.disconnect();
		this.source = null;
		this.update("listening");
	}

	private async listen(token: number) {
		if (!this.current(token)) return;
		this.update("starting");
		const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
		if (!this.current(token)) {
			stream.getTracks().forEach((track) => track.stop());
			return;
		}
		let input: MediaStreamAudioSourceNode | null = null;
		let analyser: AnalyserNode | null = null;
		try {
			const context = this.context!;
			input = context.createMediaStreamSource(stream);
			analyser = context.createAnalyser();
			analyser.fftSize = 1024;
			input.connect(analyser);
			const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
			const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 128_000 });
			const now = Date.now();
			const capture: Capture = {
				stream, recorder, input, analyser, chunks: [], bytes: 0, voiced: 0,
				started: now, lastVoice: now,
				timer: setInterval(() => this.measure(token), 50),
			};
			this.capture = capture;
			recorder.ondataavailable = (event) => {
				if (!this.current(token) || !event.data.size) return;
				capture.bytes += event.data.size;
				if (capture.bytes > MAX_UPLOAD_BYTES) { this.fail(token); return; }
				capture.chunks.push(event.data);
			};
			recorder.onerror = () => this.fail(token);
			recorder.onstop = () => this.fail(token);
			recorder.start(250);
			this.update("listening");
		} catch (error) {
			stream.getTracks().forEach((track) => track.stop());
			input?.disconnect();
			analyser?.disconnect();
			throw error;
		}
	}

	private measure(token: number) {
		const capture = this.capture;
		if (!capture || !this.current(token)) return;
		try {
			const samples = new Float32Array(capture.analyser.fftSize);
			capture.analyser.getFloatTimeDomainData(samples);
			const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
			const now = Date.now();
			if (rms >= 0.018) {
				capture.voiced += 50;
				capture.lastVoice = now;
			}
			this.update("listening", Math.min(1, rms * 8));
			if (capture.voiced >= 300 && (now - capture.lastVoice >= 1100 || now - capture.started >= 20_000)) {
				this.finishTurn();
			} else if (now - capture.started >= 15_000 && capture.voiced < 300) {
				this.pause();
			}
		} catch (cause) { this.fail(token, cause); }
	}

	private pause() {
		this.invalidate();
		this.update("paused");
	}

	toggleMute = () => {
		if (!this.snapshot.active) return;
		if (this.snapshot.phase === "paused" || this.snapshot.phase === "review") this.resume();
		else this.pause();
	};

	private resume() {
		if (!this.options.enabled || document.hidden) { this.end(); return; }
		const token = this.newOperation();
		void this.listen(token).catch((cause: unknown) => this.fail(token, cause));
	}

	interrupt = () => {
		if (this.snapshot.phase !== "speaking") return;
		if (this.pcm) this.promotePcm(false);
		else this.resume();
	};

	finishTurn = () => {
		const pcm = this.pcm;
		if (pcm?.promoted && this.snapshot.phase === "listening") {
			if (pcm.voiced < 240) return;
			const token = this.generation;
			const audio = encodeWav(pcm.frames, this.context!.sampleRate);
			this.stopPcm();
			this.update("transcribing");
			if (audio.size > MAX_UPLOAD_BYTES) { this.fail(token); return; }
			void this.turn(audio, token).catch((cause: unknown) => this.fail(token, cause));
			return;
		}
		const capture = this.capture;
		if (!capture || this.snapshot.phase !== "listening") return;
		if (capture.voiced < 300) return;
		const token = this.generation;
		clearInterval(capture.timer);
		this.update("transcribing");
		capture.recorder.onstop = () => {
			if (!this.current(token) || this.capture !== capture) return;
			const audio = new Blob(capture.chunks, { type: capture.recorder.mimeType || capture.chunks[0]?.type || "audio/webm" });
			this.stopCapture();
			if (!audio.size || audio.size > MAX_UPLOAD_BYTES) { this.fail(token); return; }
			void this.turn(audio, token).catch((cause: unknown) => this.fail(token, cause));
		};
		try {
			capture.recorder.stop();
			// Never retain live microphone tracks while STT, chat or output are pending.
			capture.stream.getTracks().forEach((track) => track.stop());
		} catch (cause) { this.fail(token, cause); }
	};

	private async turn(audio: Blob, token: number) {
		const result = await agentApi.transcribe(audio, this.controller!.signal);
		if (!this.current(token)) return;
		if (result.needsReview) {
			this.end();
			this.options.onTranscriptReview?.(result.text, result.reviewReason);
			return;
		}
		const text = result.text.trim();
		if (!text) { await this.listen(token); return; }
		this.update("thinking");
		const response = await this.options.onTurn(text, this.controller!.signal);
		if (!this.current(token)) return;
		if (!response) { this.pause(); return; }
		await this.speak(response.message, token);
		if (!this.current(token)) return;
		if (response.actions?.some((action) => action.status === "prepared")) this.update("review");
		else await this.listen(token);
	}
}

export function useVoiceChat(options: UseVoiceChatOptions) {
	const [session] = useState(() => new VoiceSession(options));
	const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getServerSnapshot);
	const end = useCallback(() => session.end(), [session]);
	const { enabled, onTurn, onError, onTranscriptReview } = options;

	// Callback changes do not restart a session or invalidate a pending turn.
	// The session's callback references are updated only after commit, not during render.
	useEffect(() => { session.configure({ enabled, onTurn, onError, onTranscriptReview }); }, [session, enabled, onTurn, onError, onTranscriptReview]);
	useEffect(() => {
		const onVisibility = () => { if (document.hidden) session.end(); };
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("pagehide", session.end);
		return () => {
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("pagehide", session.end);
			session.end();
		};
	}, [session]);

	return { ...snapshot, start: session.start, end, toggleMute: session.toggleMute, finishTurn: session.finishTurn, interrupt: session.interrupt };
}
