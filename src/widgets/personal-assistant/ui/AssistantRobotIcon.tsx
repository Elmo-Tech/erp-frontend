"use client";

import { cn } from "@/shared/lib/utils";

interface AssistantRobotIconProps {
	/** When true the robot shows a "thinking" animation (orbiting dots + antenna pulse). */
	thinking?: boolean;
	className?: string;
}

/**
 * Animated AI robot mark. Pure SVG + CSS animations, no extra dependency.
 * Respects prefers-reduced-motion via the `motion-safe:` variants.
 */
export function AssistantRobotIcon({ thinking = false, className }: AssistantRobotIconProps) {
	return (
		<svg
			viewBox="0 0 48 48"
			fill="none"
			aria-hidden="true"
			className={cn("size-full overflow-visible", className)}
		>
			{/* Thinking orbit: three dots circling the head */}
			{thinking && (
				<g className="motion-safe:animate-[assistant-orbit_1.6s_linear_infinite] origin-[24px_24px]">
					<circle cx="24" cy="2" r="2" fill="currentColor" opacity="0.9" />
					<circle cx="42" cy="24" r="1.5" fill="currentColor" opacity="0.6" />
					<circle cx="6" cy="24" r="1.5" fill="currentColor" opacity="0.6" />
				</g>
			)}

			{/* Antenna with pulsing tip */}
			<line x1="24" y1="7" x2="24" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
			<circle
				cx="24"
				cy="6"
				r="2.5"
				fill="currentColor"
				className={cn("origin-[24px_6px]", thinking ? "motion-safe:animate-[assistant-pulse_0.9s_ease-in-out_infinite]" : "motion-safe:animate-[assistant-pulse_2.4s_ease-in-out_infinite]")}
			/>

			{/* Head */}
			<rect x="9" y="12" width="30" height="24" rx="8" fill="currentColor" opacity="0.12" stroke="currentColor" strokeWidth="2" />

			{/* Eyes: blink on idle, brighten while thinking */}
			<g className={cn("origin-[24px_24px]", "motion-safe:animate-[assistant-blink_4s_ease-in-out_infinite]")}>
				<circle cx="18.5" cy="23" r="3" fill="currentColor" className={thinking ? "motion-safe:animate-[assistant-glow_1s_ease-in-out_infinite]" : undefined} />
				<circle cx="29.5" cy="23" r="3" fill="currentColor" className={thinking ? "motion-safe:animate-[assistant-glow_1s_ease-in-out_infinite]" : undefined} />
			</g>

			{/* Mouth: a small bar that expands while thinking */}
			<rect
				x="18"
				y="30"
				width="12"
				height="2.5"
				rx="1.25"
				fill="currentColor"
				className={cn("origin-[24px_31px]", thinking && "motion-safe:animate-[assistant-talk_0.6s_ease-in-out_infinite]")}
			/>

			{/* Ears */}
			<rect x="4" y="19" width="4" height="10" rx="2" fill="currentColor" />
			<rect x="40" y="19" width="4" height="10" rx="2" fill="currentColor" />
		</svg>
	);
}
