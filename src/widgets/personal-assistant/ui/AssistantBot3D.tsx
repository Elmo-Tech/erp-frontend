"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Canvas, useFrame, type ThreeElements } from "@react-three/fiber";
import * as THREE from "three";
import { cn } from "@/shared/lib/utils";

export type BotState = "idle" | "thinking" | "speaking";

interface AssistantBot3DProps {
	state?: BotState;
	className?: string;
	/** Falls back to a static mark when WebGL or motion is unavailable. */
	fallback?: React.ReactNode;
}

// Brand palette (royal blue → navy) so the bot matches the design tokens in globals.css.
const ACCENT = "#315ddf";
const GLOW = "#b9c7f5";
const SHELL = "#f4f6fb";
const VISOR = "#101c46";
const TRIM = "#b9c7f5";

function Head({ state, reducedMotion }: { state: BotState; reducedMotion: boolean }) {
	const group = useRef<THREE.Group>(null);
	const leftEye = useRef<THREE.Mesh>(null);
	const rightEye = useRef<THREE.Mesh>(null);
	const antenna = useRef<THREE.Mesh>(null);
	const mouth = useRef<THREE.Mesh>(null);
	const blink = useRef({ next: 2.2, closing: 0 });

	useFrame((frame, delta) => {
		const time = frame.clock.elapsedTime;
		const head = group.current;
		if (!head) return;

		if (reducedMotion) {
			head.rotation.set(0, 0, 0);
			head.position.y = 0;
		} else {
			// Idle: gentle float and sway. Thinking: faster, searching tilt.
			const sway = state === "thinking" ? 0.5 : 0.22;
			const speed = state === "thinking" ? 2.1 : 0.9;
			head.rotation.y = Math.sin(time * speed) * sway;
			head.rotation.z = Math.sin(time * speed * 0.7) * 0.07;
			head.position.y = Math.sin(time * 1.3) * 0.07;
		}

		// Antenna tip pulses, faster while thinking.
		if (antenna.current) {
			const pulse = state === "thinking" ? 0.55 + Math.sin(time * 9) * 0.45 : 0.45 + Math.sin(time * 2.4) * 0.3;
			const material = antenna.current.material as THREE.MeshStandardMaterial;
			material.emissiveIntensity = reducedMotion ? 0.8 : pulse * 2.4;
			antenna.current.scale.setScalar(reducedMotion ? 1 : 0.9 + pulse * 0.22);
		}

		// Eyes blink on a timer; they stay wide while thinking.
		const eyes = [leftEye.current, rightEye.current].filter((eye): eye is THREE.Mesh => eye !== null);
		if (eyes.length === 2) {
			let scaleY = 1;
			if (!reducedMotion) {
				blink.current.next -= delta;
				if (blink.current.next <= 0) {
					blink.current.closing = 0.16;
					blink.current.next = 2.4 + Math.random() * 2.6;
				}
				if (blink.current.closing > 0) {
					blink.current.closing -= delta;
					scaleY = Math.max(0.12, Math.abs(Math.sin((blink.current.closing / 0.16) * Math.PI)));
				}
			}
			for (const eye of eyes) {
				eye.scale.y = scaleY;
				const material = eye.material as THREE.MeshStandardMaterial;
				material.emissiveIntensity = state === "thinking" ? 2.6 : 1.6;
			}
		}

		// Mouth animates only while speaking.
		if (mouth.current) {
			const talking = state === "speaking" && !reducedMotion;
			mouth.current.scale.y = talking ? 0.6 + Math.abs(Math.sin(time * 14)) * 1.5 : 1;
		}
	});

	return (
		<group ref={group}>
			{/* Head shell */}
			<mesh castShadow>
				<boxGeometry args={[2.2, 1.7, 1.5]} />
				<meshStandardMaterial color={SHELL} roughness={0.32} metalness={0.45} />
			</mesh>

			{/* Visor */}
			<mesh position={[0, 0.08, 0.76]}>
				<boxGeometry args={[1.72, 0.92, 0.08]} />
				<meshStandardMaterial color={VISOR} roughness={0.12} metalness={0.7} />
			</mesh>

			{/* Eyes */}
			<mesh ref={leftEye} position={[-0.42, 0.12, 0.83]}>
				<sphereGeometry args={[0.2, 24, 24]} />
				<meshStandardMaterial color={GLOW} emissive={ACCENT} emissiveIntensity={1.6} toneMapped={false} />
			</mesh>
			<mesh ref={rightEye} position={[0.42, 0.12, 0.83]}>
				<sphereGeometry args={[0.2, 24, 24]} />
				<meshStandardMaterial color={GLOW} emissive={ACCENT} emissiveIntensity={1.6} toneMapped={false} />
			</mesh>

			{/* Mouth */}
			<mesh ref={mouth} position={[0, -0.42, 0.8]}>
				<boxGeometry args={[0.62, 0.1, 0.06]} />
				<meshStandardMaterial color={GLOW} emissive={ACCENT} emissiveIntensity={1.2} toneMapped={false} />
			</mesh>

			{/* Antenna */}
			<mesh position={[0, 1.08, 0]}>
				<cylinderGeometry args={[0.05, 0.05, 0.5, 12]} />
				<meshStandardMaterial color={TRIM} metalness={0.8} roughness={0.3} />
			</mesh>
			<mesh ref={antenna} position={[0, 1.42, 0]}>
				<sphereGeometry args={[0.17, 20, 20]} />
				<meshStandardMaterial color={GLOW} emissive={ACCENT} emissiveIntensity={2} toneMapped={false} />
			</mesh>

			{/* Ears */}
			<mesh position={[-1.18, 0, 0]}>
				<boxGeometry args={[0.18, 0.62, 0.5]} />
				<meshStandardMaterial color={TRIM} metalness={0.7} roughness={0.35} />
			</mesh>
			<mesh position={[1.18, 0, 0]}>
				<boxGeometry args={[0.18, 0.62, 0.5]} />
				<meshStandardMaterial color={TRIM} metalness={0.7} roughness={0.35} />
			</mesh>
		</group>
	);
}

function Orbit({ visible, reducedMotion }: { visible: boolean; reducedMotion: boolean }) {
	const group = useRef<THREE.Group>(null);
	useFrame((frame) => {
		if (group.current && !reducedMotion) group.current.rotation.z = frame.clock.elapsedTime * 1.9;
	});
	if (!visible) return null;
	return (
		<group ref={group} rotation={[0.6, 0, 0]}>
			{[0, 1, 2].map((index) => {
				const angle = (index / 3) * Math.PI * 2;
				return (
					<mesh key={index} position={[Math.cos(angle) * 1.9, Math.sin(angle) * 1.9, 0]}>
						<sphereGeometry args={[0.1, 14, 14]} />
						<meshStandardMaterial color={GLOW} emissive={ACCENT} emissiveIntensity={2.6} toneMapped={false} />
					</mesh>
				);
			})}
		</group>
	);
}

function Scene({ state, reducedMotion }: { state: BotState; reducedMotion: boolean }) {
	const lightProps = { position: [3, 4, 5] } as ThreeElements["directionalLight"];
	return (
		<>
			<ambientLight intensity={0.85} />
			<directionalLight {...lightProps} intensity={1.5} />
			<pointLight position={[-3, -2, 3]} intensity={28} color={ACCENT} />
			<Head state={state} reducedMotion={reducedMotion} />
			<Orbit visible={state === "thinking"} reducedMotion={reducedMotion} />
		</>
	);
}

let webGLSupport: boolean | null = null;

/** Capability never changes within a session, so there is nothing to subscribe to. */
function subscribeNoop(): () => void {
	return () => undefined;
}

function getWebGLSnapshot(): boolean {
	webGLSupport ??= supportsWebGL();
	return webGLSupport;
}

function supportsWebGL(): boolean {
	if (typeof document === "undefined") return false;
	try {
		const canvas = document.createElement("canvas");
		return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
	} catch {
		return false;
	}
}

/** Animated WebGL assistant. Degrades to the supplied fallback when WebGL is unavailable. */
export function AssistantBot3D({ state = "idle", className, fallback = null }: AssistantBot3DProps) {
	// Read as an external capability: false during SSR so markup matches on hydration.
	const ready = useSyncExternalStore(subscribeNoop, getWebGLSnapshot, () => null);
	const [failed, setFailed] = useState(false);
	const reducedMotion = useReducedMotion();

	const camera = useMemo(() => ({ position: [0, 0, 5.4] as [number, number, number], fov: 42 }), []);

	if (ready === null) return <div className={cn("size-full", className)} aria-hidden="true" />;
	if (!ready || failed) return <div className={cn("size-full", className)}>{fallback}</div>;

	return (
		<div className={cn("size-full", className)} aria-hidden="true">
			<Canvas
				camera={camera}
				dpr={[1, 2]}
				gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
				frameloop={reducedMotion ? "demand" : "always"}
				onCreated={({ gl }) => gl.setClearAlpha(0)}
				fallback={<>{fallback}</>}
				onError={() => setFailed(true)}
			>
				<Scene state={state} reducedMotion={reducedMotion} />
			</Canvas>
		</div>
	);
}

function useReducedMotion(): boolean {
	const [reduced, setReduced] = useState(false);
	useEffect(() => {
		// Guard for environments without matchMedia (SSR, jsdom, older browsers).
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const query = window.matchMedia("(prefers-reduced-motion: reduce)");
		const update = () => setReduced(query.matches);
		update();
		query.addEventListener("change", update);
		return () => query.removeEventListener("change", update);
	}, []);
	return reduced;
}
