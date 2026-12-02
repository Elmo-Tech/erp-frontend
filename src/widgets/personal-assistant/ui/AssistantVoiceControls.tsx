"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff, Send, VolumeX } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import type { VoicePhase } from "../model/useVoiceChat";
import { AssistantVoiceOrb, orbStateFromPhase } from "./AssistantVoiceOrb";

const STATUS: Record<VoicePhase, string> = {
	idle: "الجلسة متوقفة",
	starting: "بجهّز الجلسة الصوتية…",
	listening: "سامعك… اتكلم براحتك",
	transcribing: "بحوّل كلامك لنص…",
	thinking: "بفكّر في ردّك…",
	speaking: "المساعد بيتكلم…",
	paused: "المايك مكتوم — اضغط استئناف لما تكون جاهز",
	review: "راجع كارت الإجراء وأكّده بإيدك، ثم استأنف الصوت",
};

/** Short badge mirroring the phase, so the state is readable at a glance. */
const BADGE: Record<VoicePhase, string> = {
	idle: "متوقف",
	starting: "جاري الاتصال",
	listening: "بستمع",
	transcribing: "بكتب",
	thinking: "بفكّر",
	speaking: "بتكلم",
	paused: "مكتوم",
	review: "مراجعة",
};

interface Props {
	phase: VoicePhase;
	level: number;
	canBargeIn?: boolean;
	onMute: () => void;
	onEnd: () => void;
	onFinish: () => void;
	onInterrupt: () => void;
}

/** Live waveform. Listening follows the real mic level; speaking runs a synthetic equaliser. */
const WEIGHTS = [0.35, 0.6, 0.85, 1, 0.75, 0.95, 0.55, 0.8, 0.45, 0.7, 0.9, 0.5, 0.65, 0.4];

function Waveform({ phase, level }: { phase: VoicePhase; level: number }) {
	const listening = phase === "listening";
	const speaking = phase === "speaking";
	return (
		<div className="flex h-7 flex-1 items-center justify-center gap-[3px]" aria-hidden="true">
			{WEIGHTS.map((weight, index) => {
				// Listening maps amplitude directly; other phases keep a quiet baseline.
				const height = Math.max(4, Math.round((listening ? Math.min(1, Math.max(0, level)) : 0.12) * weight * 28));
				return (
					<span
						key={index}
						className={cn(
							"w-[3px] rounded-full transition-[height,background-color] duration-100 motion-reduce:transition-none",
							speaking ? "motion-safe:assistant-bar h-5 bg-primary" : listening ? "bg-primary" : "bg-primary/30",
						)}
						style={
							speaking
								? ({ height: `${weight * 24}px`, "--bar-delay": `${index * 70}ms` } as React.CSSProperties)
								: { height: `${height}px` }
						}
					/>
				);
			})}
		</div>
	);
}

/** Elapsed call time, like a phone call. Starts when the panel mounts. */
function useCallDuration(active: boolean): string {
	// Seeded in the effect, never during render, so the hook stays pure.
	const started = useRef<number | null>(null);
	const [elapsed, setElapsed] = useState(0);
	useEffect(() => {
		if (!active) return;
		started.current ??= Date.now();
		const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - (started.current ?? Date.now())) / 1000)), 1000);
		return () => window.clearInterval(timer);
	}, [active]);
	const minutes = String(Math.floor(elapsed / 60)).padStart(2, "0");
	const seconds = String(elapsed % 60).padStart(2, "0");
	return `${minutes}:${seconds}`;
}

export function AssistantVoiceControls({ phase, level, canBargeIn = false, onMute, onEnd, onFinish, onInterrupt }: Props) {
	const paused = phase === "paused" || phase === "review";
	const duration = useCallDuration(phase !== "idle");

	return (
		<section
			aria-label="Voice chat controls"
			dir="rtl"
			className="relative shrink-0 overflow-hidden border-b bg-gradient-to-b from-primary/12 via-primary/5 to-background px-3 py-3 sm:px-4"
		>
			{/* Ambient aurora: signals a live line without competing with the text. */}
			<span
				aria-hidden="true"
				className="motion-safe:assistant-aurora pointer-events-none absolute -top-16 start-1/4 size-40 rounded-full bg-primary/20 blur-3xl"
			/>

			<div className="relative flex items-center gap-3">
				<AssistantVoiceOrb state={orbStateFromPhase(phase)} level={level} size="md" />

				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2">
						<span
							className={cn(
								"inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold",
								paused ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary",
							)}
						>
							<span
								className={cn(
									"size-1.5 rounded-full",
									paused ? "bg-muted-foreground" : "bg-primary motion-safe:animate-pulse",
								)}
								aria-hidden="true"
							/>
							{BADGE[phase]}
						</span>
						<span className="font-mono text-[11px] tabular-nums text-muted-foreground">{duration}</span>
					</div>
					<p role="status" aria-live="polite" dir="auto" className="mt-1 truncate text-xs font-semibold leading-5">
						{STATUS[phase]}
					</p>
				</div>

				<div className="hidden min-w-0 sm:flex sm:w-32 md:w-44">
					<Waveform phase={phase} level={level} />
				</div>

				<div className="flex shrink-0 items-center gap-1">
					{phase === "listening" && (
						<Button type="button" size="icon-sm" variant="ghost" aria-label="Finish speaking" title="إنهاء كلامي وإرساله الآن" onClick={onFinish}>
							<Send className="size-4" />
						</Button>
					)}
					{phase === "speaking" && (
						<Button type="button" size="icon-sm" variant="ghost" aria-label="Interrupt voice reply" title="إيقاف الرد والرجوع للاستماع" onClick={onInterrupt}>
							<VolumeX className="size-4" />
						</Button>
					)}
					<Button
						type="button"
						size="icon-sm"
						variant={paused ? "secondary" : "ghost"}
						aria-label={paused ? "Resume voice chat" : "Mute voice chat"}
						title={paused ? "استئناف الاستماع" : "كتم المايك وإيقاف الدور الحالي"}
						onClick={onMute}
					>
						{paused ? <Mic className="size-4" /> : <MicOff className="size-4" />}
					</Button>
					<Button
						type="button"
						size="icon-sm"
						variant="destructive"
						aria-label="End voice chat"
						title="إنهاء الجلسة الصوتية"
						onClick={onEnd}
						className="rounded-full"
					>
						<PhoneOff className="size-4" />
					</Button>
				</div>
			</div>

			{/* Mobile waveform: the row above collapses the inline one on narrow panels. */}
			<div className="mt-2 sm:hidden">
				<Waveform phase={phase} level={level} />
			</div>

			<p dir="auto" className="relative mt-2 text-[10px] leading-5 text-muted-foreground">
				الكلام بيتبعت تلقائيًا بعد سكتة قصيرة.{" "}
				{phase === "speaking"
					? canBargeIn
						? "مراقبة المايك شغالة: تقدر تقاطع الرد بصوتك."
						: "المقاطعة التلقائية مش متاحة هنا؛ استخدم زر إيقاف الرد."
					: "المقاطعة بالصوت بتتفعل أثناء الرد لو المتصفح بيدعمها."}{" "}
				الردود الطويلة بتظهر كاملة كنص، والتنفيذ محتاج تأكيد من الكارت.
			</p>
		</section>
	);
}
