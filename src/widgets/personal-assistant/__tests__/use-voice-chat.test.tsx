import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentApi } from "@/entities/agent/api/agent.api";
import type { AssistantChatResponse, AssistantPreparedAction } from "@/entities/agent/model/types";
import { useVoiceChat } from "../model/useVoiceChat";

vi.mock("@/entities/agent/api/agent.api", () => ({
	agentApi: { transcribe: vi.fn(), speech: vi.fn(), executePreparedAction: vi.fn(), execute: vi.fn() },
}));

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
}

let amplitude = 0;
let autoplayError = false;
let decodeError = false;
let resumeError = false;
let holdPlayback = false;
let monitoring = false;
let echoCancellation = true;
const worklets: MockWorklet[] = [];
class MockWorklet {
	port = { onmessage: null as ((event: MessageEvent) => void) | null, close: vi.fn() };
	connect = vi.fn();
	disconnect = vi.fn();
	onprocessorerror: (() => void) | null = null;
	constructor() { worklets.push(this); }
}
const order: string[] = [];
const tracks: Array<{ stop: ReturnType<typeof vi.fn> }> = [];
const sources: MockSource[] = [];
const contexts: MockContext[] = [];
const recorders: MockRecorder[] = [];
const gum = vi.fn<() => Promise<MediaStream>>();
function stream() {
	const track = { stop: vi.fn(), getSettings: () => ({ echoCancellation }) };
	tracks.push(track);
	return { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
}
class MockSource {
	buffer: unknown;
	onended: (() => void) | null = null;
	connect = vi.fn();
	disconnect = vi.fn();
	stop = vi.fn();
	start = vi.fn(() => {
		if (autoplayError) throw new Error("Autoplay blocked");
		if (!holdPlayback) Promise.resolve().then(() => this.onended?.());
	});
	constructor() { sources.push(this); }
}
class MockContext {
	sampleRate = 8000;
	audioWorklet = { addModule: vi.fn(async () => {}) };
	state = "running";
	destination = {};
	resume = vi.fn(async () => {
		order.push("resume");
		if (resumeError) throw new Error("AudioContext resume blocked");
	});
	close = vi.fn(async () => { this.state = "closed"; });
	decodeAudioData = vi.fn(async () => {
		if (decodeError) throw new Error("Invalid WAV");
		return {};
	});
	createBufferSource = () => new MockSource();
	createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
	createAnalyser = () => ({
		fftSize: 1024,
		getFloatTimeDomainData: (samples: Float32Array) => samples.fill(amplitude),
		disconnect: vi.fn(),
	});
	constructor() { contexts.push(this); }
}
class MockRecorder {
	static isTypeSupported = (type: string) => type === "audio/mp4";
	state = "inactive";
	mimeType: string;
	ondataavailable: ((event: { data: Blob }) => void) | null = null;
	onstop: (() => void) | null = null;
	onerror: (() => void) | null = null;
	start = vi.fn(() => { this.state = "recording"; });
	stop = vi.fn(() => {
		this.state = "inactive";
		Promise.resolve().then(() => {
			this.ondataavailable?.({ data: new Blob(["recorded voice"], { type: this.mimeType }) });
			this.onstop?.();
		});
	});
	constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
		this.mimeType = options?.mimeType ?? "audio/webm";
		recorders.push(this);
	}
}
const wav = () => ({ arrayBuffer: async () => new ArrayBuffer(8) }) as Blob;
const turn = vi.fn<(text: string, signal: AbortSignal) => Promise<AssistantChatResponse | null>>();
const onError = vi.fn();
const onTranscriptReview = vi.fn();
function mount() {
	return renderHook(({ enabled }: { enabled: boolean }) => useVoiceChat({ enabled, onTurn: turn, onError, onTranscriptReview }), { initialProps: { enabled: true } });
}
async function flush() {
	await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); });
}
async function start(view: ReturnType<typeof mount>) {
	await act(async () => { await view.result.current.start(); });
}
async function tick(ms: number) {
	await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function utterance(view: ReturnType<typeof mount>, manual = false) {
	amplitude = 0.05;
	await tick(350);
	amplitude = 0;
	if (manual) {
		act(() => view.result.current.finishTurn());
		await flush();
	} else await tick(1100);
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
	amplitude = 0;
	autoplayError = false;
	decodeError = false;
	resumeError = false;
	holdPlayback = false;
	monitoring = false;
	echoCancellation = true;
	worklets.length = 0;
	vi.stubGlobal("AudioWorkletNode", MockWorklet);
	URL.createObjectURL = vi.fn(() => "blob:voice-worklet");
	URL.revokeObjectURL = vi.fn();
	tracks.length = sources.length = contexts.length = recorders.length = order.length = 0;
	vi.stubGlobal("AudioContext", MockContext);
	vi.stubGlobal("MediaRecorder", MockRecorder);
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: gum, getSupportedConstraints: () => ({ echoCancellation: monitoring }) } });
	Object.defineProperty(document, "hidden", { configurable: true, value: false });
	gum.mockReset().mockImplementation(async () => { order.push("gum"); return stream(); });
	vi.mocked(agentApi.speech).mockReset().mockImplementation(async () => { order.push("speech"); return wav(); });
	vi.mocked(agentApi.transcribe).mockReset().mockResolvedValue({ text: "  رتب يومي  " });
	turn.mockReset().mockResolvedValue({ message: "هذا هو الرد" });
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

let seed = 7;
function noise(scale: number) {
	return Float32Array.from({ length: 160 }, () => {
		seed = (seed * 16807) % 2147483647;
		return (seed / 2147483647 * 2 - 1) * scale;
	});
}
async function pcmFrames(count: number, mode: "voice" | "echo" | "quiet" | "click") {
	for (let i = 0; i < count; i++) {
		const reference = noise(0.12);
		const mic = mode === "echo" ? reference.map((value) => value * 0.5) : noise(mode === "quiet" ? 0.003 : 0.10);
		act(() => worklets.at(-1)?.port.onmessage?.({ data: { mic, reference } } as MessageEvent));
		await tick(20);
	}
}

describe("useVoiceChat session lifecycle", () => {
	it("ends on ASR review and passes the exact transcript without invoking onTurn", async () => {
		vi.mocked(agentApi.transcribe).mockResolvedValueOnce({ text: "  نص يحتاج مراجعة  ", needsReview: true, reviewReason: "language_uncertain" });
		const view = mount();
		await start(view);
		await utterance(view, true);
		expect(onTranscriptReview).toHaveBeenCalledExactlyOnceWith("  نص يحتاج مراجعة  ", "language_uncertain");
		expect(turn).not.toHaveBeenCalled();
		expect(view.result.current.active).toBe(false);
		expect(tracks.every((track) => track.stop.mock.calls.length)).toBe(true);
		expect(contexts[0].close).toHaveBeenCalled();
	});

	it("rejects assistant reference, background noise and clicks; promotes continuous speech with valid onset PCM", async () => {
		monitoring = true;
		turn.mockResolvedValueOnce({ message: "رد طويل ".repeat(80) });
		const view = mount();
		await start(view);
		holdPlayback = true;
		await utterance(view, true);
		expect(view.result.current.canBargeIn).toBe(true);
		expect(tracks.filter((track) => !track.stop.mock.calls.length)).toHaveLength(1);
		expect(gum).toHaveBeenCalledTimes(2);
		expect(tracks[1].stop).not.toHaveBeenCalled();
		const oldSignal = vi.mocked(agentApi.speech).mock.calls[1][1];
		await pcmFrames(20, "echo");
		await pcmFrames(20, "quiet");
		await pcmFrames(2, "click");
		await pcmFrames(4, "quiet");
		expect(view.result.current.phase).toBe("speaking");
		expect(agentApi.transcribe).toHaveBeenCalledTimes(1);
		await pcmFrames(12, "voice");
		expect(view.result.current.phase).toBe("listening");
		expect(view.result.current.canBargeIn).toBe(false);
		expect(oldSignal?.aborted).toBe(true);
		expect(agentApi.speech).toHaveBeenCalledTimes(2);
		expect(sources[1].stop).toHaveBeenCalled();
		expect(gum).toHaveBeenCalledTimes(2);
		expect(tracks[1].stop).not.toHaveBeenCalled();
		await pcmFrames(8, "voice");
		const pending = deferred<{ text: string }>();
		vi.mocked(agentApi.transcribe).mockReturnValueOnce(pending.promise);
		await pcmFrames(56, "quiet");
		expect(view.result.current.phase).toBe("transcribing");
		const audio = vi.mocked(agentApi.transcribe).mock.calls[1][0];
		expect(audio.type).toBe("audio/wav");
		vi.useRealTimers();
		const bytes = await new Promise<ArrayBuffer>((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result as ArrayBuffer);
			reader.readAsArrayBuffer(audio);
		});
		const header = new DataView(bytes);
		expect(String.fromCharCode(...new Uint8Array(bytes, 0, 4))).toBe("RIFF");
		expect(header.getUint32(24, true)).toBe(8000);
		expect(header.getUint32(40, true)).toBe(bytes.byteLength - 44);
		// 320ms pre-roll before the full 240ms trigger + continuation + trailing silence.
		expect(bytes.byteLength).toBeGreaterThan(44 + 8000 * 2 * 1.5);
		const onset = new Int16Array(bytes.slice(44 + 5120, 44 + 6400));
		expect(Array.from(onset).some((sample) => Math.abs(sample) > 1000)).toBe(true);
		expect(tracks[1].stop).toHaveBeenCalled();
		expect(worklets[0].port.close).toHaveBeenCalled();
		act(() => view.result.current.end());
		pending.resolve({ text: "late" });
		await flush();
		expect(gum).toHaveBeenCalledTimes(2);
		expect(turn).toHaveBeenCalledTimes(1);
	});

	it("pins the first phoneme through 540ms confirmation with natural 60ms word gaps", async () => {
		monitoring = true;
		const view = mount();
		await start(view);
		holdPlayback = true;
		await utterance(view, true);
		await pcmFrames(20, "quiet");
		const firstPhoneme = noise(0.10);
		act(() => worklets[0].port.onmessage?.({ data: { mic: firstPhoneme, reference: noise(0.12) } } as MessageEvent));
		await tick(20);
		await pcmFrames(1, "voice");
		for (let word = 0; word < 5; word++) {
			await pcmFrames(3, "quiet");
			expect(view.result.current.phase).toBe("speaking");
			await pcmFrames(2, "voice");
		}
		expect(view.result.current.phase).toBe("listening");
		expect(sources[1].stop).toHaveBeenCalled();
		expect(gum).toHaveBeenCalledTimes(2);
		const pending = deferred<{ text: string }>();
		vi.mocked(agentApi.transcribe).mockReturnValueOnce(pending.promise);
		act(() => view.result.current.finishTurn());
		await flush();
		const audio = vi.mocked(agentApi.transcribe).mock.calls[1][0];
		vi.useRealTimers();
		const bytes = await new Promise<ArrayBuffer>((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result as ArrayBuffer);
			reader.readAsArrayBuffer(audio);
		});
		const data = new DataView(bytes);
		// All 540ms of candidate + 320ms preceding it survive, not merely its last syllable.
		expect(data.getUint32(40, true)).toBe(8000 * 2 * 0.86);
		const onsetOffset = 44 + 8000 * 2 * 0.32;
		for (let sample = 0; sample < firstPhoneme.length; sample++) {
			const expected = Math.round(firstPhoneme[sample] * (firstPhoneme[sample] < 0 ? 32768 : 32767));
			expect(data.getInt16(onsetOffset + sample * 2, true)).toBe(expected);
		}
		act(() => view.result.current.end());
		pending.resolve({ text: "late" });
		await flush();
	});

	it.each(["end", "mute", "hidden", "unmount"])("cleans a playback monitor on %s", async (mode) => {
		monitoring = true;
		const view = mount();
		await start(view);
		holdPlayback = true;
		await utterance(view, true);
		act(() => {
			if (mode === "end") view.result.current.end();
			if (mode === "mute") view.result.current.toggleMute();
			if (mode === "unmount") view.unmount();
			if (mode === "hidden") {
				Object.defineProperty(document, "hidden", { configurable: true, value: true });
				document.dispatchEvent(new Event("visibilitychange"));
			}
		});
		await flush();
		expect(tracks.every((track) => track.stop.mock.calls.length)).toBe(true);
		expect(worklets[0].port.close).toHaveBeenCalled();
		expect(worklets[0].disconnect).toHaveBeenCalled();
		expect(sources[1].stop).toHaveBeenCalled();
		expect(gum).toHaveBeenCalledTimes(2);
	});

	it("reuses the monitor on manual interrupt and never submits quiet reference pre-roll", async () => {
		monitoring = true;
		const view = mount();
		await start(view);
		holdPlayback = true;
		await utterance(view, true);
		await pcmFrames(20, "echo");
		act(() => view.result.current.interrupt());
		await pcmFrames(56, "quiet");
		expect(view.result.current.phase).toBe("listening");
		expect(gum).toHaveBeenCalledTimes(2);
		expect(agentApi.transcribe).toHaveBeenCalledTimes(1);
		expect(tracks[1].stop).not.toHaveBeenCalled();
	});

	it("stops a naturally ended monitor before review without uploading assistant audio", async () => {
		monitoring = true;
		turn.mockResolvedValueOnce({ message: "راجع الطلب", actions: [{ actionId: "action", type: "timer.start", status: "prepared", summary: "Start", fields: [], expiresAt: "2030-01-01" }] });
		const view = mount();
		await start(view);
		holdPlayback = true;
		await utterance(view, true);
		await pcmFrames(20, "echo");
		act(() => sources[1].onended?.());
		await flush();
		expect(view.result.current.phase).toBe("review");
		expect(view.result.current.canBargeIn).toBe(false);
		expect(tracks[1].stop).toHaveBeenCalled();
		expect(agentApi.transcribe).toHaveBeenCalledTimes(1);
		expect(gum).toHaveBeenCalledTimes(2);
	});

	it("releases late monitor permission after end without starting playback or listening", async () => {
		monitoring = true;
		const view = mount();
		await start(view);
		const pending = deferred<MediaStream>();
		gum.mockReturnValueOnce(pending.promise);
		await utterance(view, true);
		act(() => view.result.current.end());
		pending.resolve(stream());
		await flush();
		expect(view.result.current.phase).toBe("idle");
		expect(tracks[1].stop).toHaveBeenCalled();
		expect(sources[1].start).not.toHaveBeenCalled();
		expect(gum).toHaveBeenCalledTimes(2);
	});

	it("worklet/CSP setup failure leaves manual interruption functional", async () => {
		monitoring = true;
		const view = mount();
		await start(view);
		contexts[0].audioWorklet.addModule.mockRejectedValueOnce(new Error("CSP blocked"));
		holdPlayback = true;
		await utterance(view, true);
		expect(view.result.current.phase).toBe("speaking");
		expect(view.result.current.canBargeIn).toBe(false);
		expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:voice-worklet");
		act(() => view.result.current.interrupt());
		await flush();
		expect(view.result.current.phase).toBe("listening");
		expect(onError).not.toHaveBeenCalled();
	});

	it("falls back to manual interruption when track AEC is unavailable", async () => {
		monitoring = true;
		echoCancellation = false;
		const view = mount();
		await start(view);
		holdPlayback = true;
		await utterance(view, true);
		expect(view.result.current.phase).toBe("speaking");
		expect(view.result.current.canBargeIn).toBe(false);
		expect(tracks[1].stop).toHaveBeenCalled();
		act(() => view.result.current.interrupt());
		await flush();
		expect(view.result.current.phase).toBe("listening");
		expect(gum).toHaveBeenCalledTimes(3);
		expect(onError).not.toHaveBeenCalled();
	});

	it("never auto-starts, unlocks once before asynchronous work, and pauses silence without uploading", async () => {
		const view = mount();
		expect(view.result.current.phase).toBe("idle");
		expect(gum).not.toHaveBeenCalled();
		await start(view);
		expect(order).toEqual(["resume", "speech", "gum"]);
		expect(view.result.current.phase).toBe("listening");
		act(() => view.result.current.finishTurn());
		expect(agentApi.transcribe).not.toHaveBeenCalled();
		await tick(15_000);
		expect(view.result.current.phase).toBe("paused");
		expect(view.result.current.active).toBe(true);
		expect(tracks[0].stop).toHaveBeenCalled();
		expect(agentApi.transcribe).not.toHaveBeenCalled();
		act(() => view.result.current.toggleMute());
		await flush();
		expect(view.result.current.phase).toBe("listening");
		expect(contexts).toHaveLength(1);
	});

	it("runs one VAD STT → onTurn → speech → fresh listening cycle, preserving MIME", async () => {
		const stt = deferred<{ text: string }>();
		vi.mocked(agentApi.transcribe).mockReturnValueOnce(stt.promise);
		const view = mount();
		await start(view);
		await utterance(view);
		expect(view.result.current.phase).toBe("transcribing");
		expect(tracks[0].stop).toHaveBeenCalled();
		expect(gum).toHaveBeenCalledTimes(1);
		const [audio, signal] = vi.mocked(agentApi.transcribe).mock.calls[0];
		expect(audio.type).toBe("audio/mp4");
		expect(audio.size).toBeGreaterThan(0);
		expect(signal?.aborted).toBe(false);
		stt.resolve({ text: "  رتب يومي  " });
		await flush();
		expect(turn).toHaveBeenCalledExactlyOnceWith("رتب يومي", expect.any(AbortSignal));
		expect(agentApi.speech).toHaveBeenCalledTimes(2);
		expect(agentApi.speech).toHaveBeenLastCalledWith("هذا هو الرد", expect.any(AbortSignal));
		expect(view.result.current.phase).toBe("listening");
		expect(gum).toHaveBeenCalledTimes(2);
		expect(contexts).toHaveLength(1);
	});

	it("manual finish submits an utterance and prepared actions require explicit resume without executing", async () => {
		const prepared: AssistantPreparedAction = { actionId: "action", type: "timer.start", status: "prepared", summary: "Start", fields: [], expiresAt: "2030-01-01" };
		turn.mockResolvedValue({ message: "راجع الطلب", actions: [prepared] });
		const view = mount();
		await start(view);
		await utterance(view, true);
		expect(view.result.current.phase).toBe("review");
		expect(gum).toHaveBeenCalledTimes(1);
		expect(agentApi.executePreparedAction).not.toHaveBeenCalled();
		expect(agentApi.execute).not.toHaveBeenCalled();
		act(() => view.result.current.finishTurn());
		expect(turn).toHaveBeenCalledTimes(1);
		act(() => view.result.current.toggleMute());
		await flush();
		expect(view.result.current.phase).toBe("listening");
	});

	it("bounds Unicode speech to four 200-character chunks and removes Markdown/URLs", async () => {
		turn.mockResolvedValue({ message: "**مرحباً** [النص](https://example.test) https://secret.test/aaa `كود`\n" + "😀".repeat(1000) });
		const view = mount();
		await start(view);
		await utterance(view, true);
		const chunks = vi.mocked(agentApi.speech).mock.calls.slice(1).map(([text]) => text);
		expect(chunks).toHaveLength(4);
		expect(chunks.every((chunk) => Array.from(chunk).length <= 200)).toBe(true);
		expect(chunks.join("")).not.toMatch(/https|\*|`|\[|\]/);
		expect(Array.from(chunks.join("")).length).toBe(800);
	});

	it("prefers whole-word boundaries for spoken chunks", async () => {
		turn.mockResolvedValue({ message: "الكلمة ".repeat(180) });
		const view = mount();
		await start(view);
		await utterance(view, true);
		const chunks = vi.mocked(agentApi.speech).mock.calls.slice(1).map(([text]) => text);
		expect(chunks).toHaveLength(4);
		expect(chunks.every((chunk) => /^الكلمة(?: الكلمة)*$/.test(chunk))).toBe(true);
	});

	it("end cancels a pending getUserMedia and stops every late track without recording", async () => {
		const pending = deferred<MediaStream>();
		gum.mockReturnValueOnce(pending.promise);
		const view = mount();
		let starting!: Promise<void>;
		act(() => { starting = view.result.current.start(); });
		await flush();
		act(() => view.result.current.end());
		const late = stream();
		pending.resolve(late);
		await act(async () => { await starting; });
		expect(tracks[0].stop).toHaveBeenCalled();
		expect(recorders).toHaveLength(0);
		expect(view.result.current.phase).toBe("idle");
		expect(contexts[0].close).toHaveBeenCalled();
		expect(turn).not.toHaveBeenCalled();
	});

	it.each(["end", "mute", "disable", "unmount", "hidden", "pagehide"])("%s cancels pending STT without late chat", async (mode) => {
		const pending = deferred<{ text: string }>();
		vi.mocked(agentApi.transcribe).mockReturnValueOnce(pending.promise);
		const view = mount();
		await start(view);
		await utterance(view, true);
		const signal = vi.mocked(agentApi.transcribe).mock.calls[0][1];
		act(() => {
			if (mode === "end") view.result.current.end();
			if (mode === "mute") view.result.current.toggleMute();
			if (mode === "disable") view.rerender({ enabled: false });
			if (mode === "unmount") view.unmount();
			if (mode === "hidden") {
				Object.defineProperty(document, "hidden", { configurable: true, value: true });
				document.dispatchEvent(new Event("visibilitychange"));
			}
			if (mode === "pagehide") window.dispatchEvent(new Event("pagehide"));
		});
		pending.resolve({ text: "late transcript" });
		await flush();
		expect(signal?.aborted).toBe(true);
		expect(turn).not.toHaveBeenCalled();
		expect(gum).toHaveBeenCalledTimes(1);
		expect(tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
		expect(onError).not.toHaveBeenCalled();
	});

	it("cancels pending chat and never speaks its late response", async () => {
		const pending = deferred<AssistantChatResponse | null>();
		turn.mockReturnValueOnce(pending.promise);
		const view = mount();
		await start(view);
		await utterance(view, true);
		expect(view.result.current.phase).toBe("thinking");
		act(() => view.result.current.end());
		expect(turn.mock.calls[0][1].aborted).toBe(true);
		pending.resolve({ message: "late response" });
		await flush();
		expect(agentApi.speech).toHaveBeenCalledTimes(1);
		expect(gum).toHaveBeenCalledTimes(1);
	});

	it("cancels pending TTS and does not decode or reopen the microphone", async () => {
		const pending = deferred<Blob>();
		const view = mount();
		await start(view);
		vi.mocked(agentApi.speech).mockReturnValueOnce(pending.promise);
		await utterance(view, true);
		expect(view.result.current.phase).toBe("thinking");
		const signal = vi.mocked(agentApi.speech).mock.calls[1][1];
		act(() => view.result.current.end());
		pending.resolve(wav());
		await flush();
		expect(signal?.aborted).toBe(true);
		expect(contexts[0].decodeAudioData).toHaveBeenCalledTimes(1);
		expect(gum).toHaveBeenCalledTimes(1);
		expect(view.result.current.phase).toBe("idle");
	});

	it("interrupt stops live speech and resumes with a fresh capture", async () => {
		const view = mount();
		await start(view);
		holdPlayback = true;
		await utterance(view, true);
		expect(view.result.current.phase).toBe("speaking");
		expect(tracks[0].stop).toHaveBeenCalled();
		const output = sources[1];
		act(() => view.result.current.interrupt());
		await flush();
		expect(output.stop).toHaveBeenCalled();
		expect(view.result.current.phase).toBe("listening");
		expect(gum).toHaveBeenCalledTimes(2);
	});

	it.each(["unlock", "autoplay", "decode", "provider", "permission", "capture", "unexpected stop"])("%s failures end cleanly", async (failure) => {
		if (failure === "unlock") resumeError = true;
		if (failure === "autoplay") autoplayError = true;
		if (failure === "decode") decodeError = true;
		if (failure === "provider") vi.mocked(agentApi.speech).mockRejectedValueOnce(new Error("Provider unavailable"));
		if (failure === "permission") gum.mockRejectedValueOnce(new Error("Permission denied"));
		const view = mount();
		await start(view);
		if (failure === "capture") act(() => recorders[0].onerror?.());
		if (failure === "unexpected stop") act(() => recorders[0].onstop?.());
		expect(view.result.current.phase).toBe("idle");
		expect(view.result.current.active).toBe(false);
		expect(onError).toHaveBeenCalledTimes(1);
		expect(contexts[0].close).toHaveBeenCalled();
		expect(tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true);
		expect(agentApi.transcribe).not.toHaveBeenCalled();
	});

	it("discards partial capture on mute and bounds sessions to five minutes", async () => {
		const view = mount();
		await start(view);
		amplitude = 0.05;
		await tick(350);
		act(() => view.result.current.toggleMute());
		expect(view.result.current.phase).toBe("paused");
		await flush();
		expect(agentApi.transcribe).not.toHaveBeenCalled();
		await tick(5 * 60_000);
		expect(view.result.current.phase).toBe("idle");
		expect(contexts[0].close).toHaveBeenCalled();
	});

	it.each([400, 503])("preserves parsed provider errors (%s) instead of replacing them with microphone guidance", async (status) => {
		const message = "model_terms_required: Accept the voice model terms in the provider console.";
		vi.mocked(agentApi.speech).mockRejectedValueOnce({ isAxiosError: true, message: "Request failed", response: { status, data: { message } } });
		const view = mount();
		await start(view);
		expect(onError).toHaveBeenCalledExactlyOnceWith(message);
		expect(view.result.current.phase).toBe("idle");
		expect(gum).not.toHaveBeenCalled();
		expect(agentApi.speech).toHaveBeenCalledTimes(1);
	});

	it("explains throttling with the retry time and stops the voice session without retrying", async () => {
		vi.mocked(agentApi.speech).mockRejectedValueOnce({ isAxiosError: true, response: { status: 429, headers: { "retry-after": "45" }, data: { message: "Too Many Attempts." } } });
		const view = mount();
		await start(view);
		expect(onError).toHaveBeenCalledExactlyOnceWith("وصلت مؤقتًا لحد الاستخدام المسموح. استنى 45 ثانية وجرب تاني.");
		expect(view.result.current.phase).toBe("idle");
		expect(gum).not.toHaveBeenCalled();
		expect(agentApi.speech).toHaveBeenCalledTimes(1);
	});

	it("null chat results pause without TTS, listening or retry", async () => {
		turn.mockResolvedValueOnce(null);
		const view = mount();
		await start(view);
		await utterance(view, true);
		expect(view.result.current.phase).toBe("paused");
		expect(agentApi.speech).toHaveBeenCalledTimes(1);
		expect(gum).toHaveBeenCalledTimes(1);
		await tick(20_000);
		expect(turn).toHaveBeenCalledTimes(1);
	});

	it.each(["transcribe", "chat", "reply speech"])("%s rejection ends the session without retry", async (operation) => {
		const view = mount();
		await start(view);
		if (operation === "transcribe") vi.mocked(agentApi.transcribe).mockRejectedValueOnce(new Error("STT unavailable"));
		if (operation === "chat") turn.mockRejectedValueOnce(new Error("Chat unavailable"));
		if (operation === "reply speech") vi.mocked(agentApi.speech).mockRejectedValueOnce(new Error("TTS unavailable"));
		await utterance(view, true);
		expect(view.result.current.phase).toBe("idle");
		expect(onError).toHaveBeenCalledTimes(1);
		expect(gum).toHaveBeenCalledTimes(1);
		expect(tracks[0].stop).toHaveBeenCalled();
		await tick(20_000);
		expect(agentApi.transcribe).toHaveBeenCalledTimes(1);
	});

	it("limits a continuous voiced clip to twenty seconds", async () => {
		const pending = deferred<{ text: string }>();
		vi.mocked(agentApi.transcribe).mockReturnValueOnce(pending.promise);
		const view = mount();
		await start(view);
		amplitude = 0.05;
		await tick(20_000);
		expect(view.result.current.phase).toBe("transcribing");
		expect(agentApi.transcribe).toHaveBeenCalledTimes(1);
		expect(tracks[0].stop).toHaveBeenCalled();
		pending.resolve({ text: "" });
		await flush();
		expect(turn).not.toHaveBeenCalled();
		expect(view.result.current.phase).toBe("listening");
	});

	it("rejects an oversized recording before upload", async () => {
		const view = mount();
		await start(view);
		act(() => recorders[0].ondataavailable?.({ data: new Blob([new Uint8Array(8 * 1024 * 1024 + 1)], { type: "audio/mp4" }) }));
		expect(view.result.current.phase).toBe("idle");
		expect(agentApi.transcribe).not.toHaveBeenCalled();
		expect(tracks[0].stop).toHaveBeenCalled();
	});

	it("canceling welcome TTS never requests microphone permissions", async () => {
		const pending = deferred<Blob>();
		vi.mocked(agentApi.speech).mockReturnValueOnce(pending.promise);
		const view = mount();
		let starting!: Promise<void>;
		act(() => { starting = view.result.current.start(); });
		await flush();
		act(() => view.result.current.end());
		pending.resolve(wav());
		await act(async () => { await starting; });
		expect(gum).not.toHaveBeenCalled();
		expect(contexts[0].decodeAudioData).not.toHaveBeenCalled();
	});

	it("keeps end stable across callback changes and uses the latest onTurn callback", async () => {
		const replacement = vi.fn().mockResolvedValue({ message: "new callback" });
		const view = renderHook(({ callback }) => useVoiceChat({ enabled: true, onTurn: callback, onError }), { initialProps: { callback: turn } });
		const end = view.result.current.end;
		await act(async () => { await view.result.current.start(); });
		view.rerender({ callback: replacement });
		expect(view.result.current.end).toBe(end);
		amplitude = 0.05;
		await tick(350);
		act(() => view.result.current.finishTurn());
		await flush();
		expect(replacement).toHaveBeenCalledTimes(1);
		expect(turn).not.toHaveBeenCalled();
	});
});
