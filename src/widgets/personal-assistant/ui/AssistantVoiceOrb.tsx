"use client";

import { cn } from "@/shared/lib/utils";
import type { VoicePhase } from "../model/useVoiceChat";

export type OrbState = "idle" | "listening" | "thinking" | "speaking" | "muted";

interface AssistantVoiceOrbProps {
	state: OrbState;
	/** Normalised microphone level (0–1). Only read while listening. */
	level?: number;
	size?: "sm" | "md" | "lg";
	className?: string;
}

/** Maps the voice-session phase onto the orb's visual state. */
export function orbStateFromPhase(phase: VoicePhase): OrbState {
	switch (phase) {
		case "listening":
			return "listening";
		case "transcribing":
		case "thinking":
		case "starting":
			return "thinking";
		case "speaking":
			return "speaking";
		case "paused":
		case "review":
			return "muted";
		default:
			return "idle";
	}
}

const SIZES = {
	sm: { shell: "size-10", core: "inset-[18%]", ring: "border" },
	md: { shell: "size-16", core: "inset-[20%]", ring: "border" },
	lg: { shell: "size-28", core: "inset-[22%]", ring: "border-2" },
} as const;

/** Equaliser weights; the group is mirrored so the pattern reads as a voice, not a loop. */
const BARS = [0.45, 0.8, 1, 0.65, 0.95, 0.55, 0.75];

/**
 * The visual anchor of a voice call: a layered orb that breathes when connected,
 * emits ripples sized by the live microphone level while listening, orbits while
 * thinking, and runs an equaliser while the assistant speaks.
 *
 * Decorative only — callers own the accessible status text.
 */
export function AssistantVoiceOrb({ state, level = 0, size = "md", className }: AssistantVoiceOrbProps) {
	const dimensions = SIZES[size];
	const muted = state === "muted";
	const listening = state === "listening";
	// Clamp defensively: the analyser can momentarily report out-of-range values.
	const amplitude = listening ? Math.min(1, Math.max(0, level)) : 0;

	return (
		<span aria-hidden="true" className={cn("relative grid shrink-0 place-items-center", dimensions.shell, className)}>
			{/* Outer ripples: a listening "we can hear you" cue, scaled by real input. */}
			{listening && (
				<>
					{[0, 1, 2].map((index) => (
						<span
							key={index}
							className="motion-safe:assistant-ripple absolute inset-0 rounded-full border border-primary/40 motion-reduce:hidden"
							style={{ "--bar-delay": `${index * 800}ms`, opacity: 0.25 + amplitude * 0.75 } as React.CSSProperties}
						/>
					))}
				</>
			)}

			{/* Breathing halo: present whenever the session is live. */}
			<span
				className={cn(
					"absolute inset-0 rounded-full blur-md transition-colors duration-500",
					muted ? "bg-muted-foreground/20" : state === "speaking" ? "bg-primary/45" : "bg-primary/30",
					!muted && "motion-safe:assistant-breathe",
				)}
			/>

			{/* Rotating conic sweep: strongest while thinking, subtle otherwise. */}
			<span
				className={cn(
					"absolute inset-0 overflow-hidden rounded-full opacity-0 transition-opacity duration-500",
					state === "thinking" && "opacity-100",
				)}
			>
				<span
					className="motion-safe:assistant-sweep absolute inset-[-25%] rounded-full"
					style={{ background: "conic-gradient(from 0deg, transparent 0deg, var(--primary) 110deg, transparent 240deg)" }}
				/>
			</span>

			{/* Glass shell */}
			<span
				className={cn(
					"absolute inset-0 rounded-full bg-gradient-to-br from-primary/90 via-primary to-navy shadow-lg transition-transform duration-300",
					dimensions.ring,
					muted ? "border-border/60 grayscale-[0.7]" : "border-primary-foreground/20",
				)}
				style={listening ? { transform: `scale(${1 + amplitude * 0.07})` } : undefined}
			/>

			{/* Specular highlight keeps the sphere from reading flat. */}
			<span className="absolute inset-[8%] rounded-full bg-gradient-to-b from-white/35 to-transparent" />

			{/* Core: swaps between equaliser, thinking dots, and a steady pupil. */}
			<span className={cn("absolute grid place-items-center", dimensions.core)}>
				{state === "speaking" ? (
					<span className="flex h-full items-center justify-center gap-[2px]">
						{BARS.map((weight, index) => (
							<span
								key={index}
								className="motion-safe:assistant-bar w-[2px] rounded-full bg-primary-foreground motion-reduce:h-1/2"
								style={{ height: `${weight * 100}%`, "--bar-delay": `${index * 90}ms` } as React.CSSProperties}
							/>
						))}
					</span>
				) : state === "thinking" ? (
					<span className="flex items-center gap-1">
						{[0, 1, 2].map((index) => (
							<span
								key={index}
								className="motion-safe:assistant-dot size-1.5 rounded-full bg-primary-foreground"
								style={{ "--bar-delay": `${index * 160}ms` } as React.CSSProperties}
							/>
						))}
					</span>
				) : (
					<span
						className={cn(
							"rounded-full transition-all duration-200",
							muted ? "h-[2px] w-2/3 bg-primary-foreground/70" : "size-2/3 bg-primary-foreground/90",
						)}
						style={listening && !muted ? { transform: `scale(${0.85 + amplitude * 0.3})` } : undefined}
					/>
				)}
			</span>
		</span>
	);
}
