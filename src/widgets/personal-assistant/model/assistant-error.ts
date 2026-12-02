import { isAxiosError } from "axios";
import { getApiErrorMessage } from "@/shared/lib/api-error";

function retrySeconds(value: unknown): number | null {
	if (typeof value !== "string" && typeof value !== "number") return null;
	const text = String(value).trim();
	let seconds: number;
	if (/^\d+(?:\.\d+)?$/.test(text)) seconds = Number(text);
	else if (/^[A-Za-z]{3},/.test(text)) seconds = (Date.parse(text) - Date.now()) / 1000;
	else return null;
	return Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400 ? Math.max(1, Math.ceil(seconds)) : null;
}

function waitLabel(seconds: number): string {
	if (seconds < 60) return seconds === 1 ? "ثانية" : seconds === 2 ? "ثانيتين" : `${seconds} ${seconds <= 10 ? "ثواني" : "ثانية"}`;
	const minutes = Math.ceil(seconds / 60);
	if (minutes < 60) return minutes === 1 ? "دقيقة" : minutes === 2 ? "دقيقتين" : `${minutes} ${minutes <= 10 ? "دقايق" : "دقيقة"}`;
	const hours = Math.ceil(seconds / 3600);
	return hours === 1 ? "ساعة" : hours === 2 ? "ساعتين" : `${hours} ${hours <= 10 ? "ساعات" : "ساعة"}`;
}

/** Localize assistant throttling only; preserve other backend validation/provider messages. */
export function getAssistantErrorMessage(error: unknown, fallback: string): string {
	if (isAxiosError(error) && error.response?.status === 429) {
		const headers = error.response.headers;
		const seconds = retrySeconds(headers?.["retry-after"] ?? headers?.["Retry-After"]);
		return seconds === null
			? "وصلت لحد الاستخدام المسموح حاليًا. استنى شوية وجرب تاني."
			: `وصلت مؤقتًا لحد الاستخدام المسموح. استنى ${waitLabel(seconds)} وجرب تاني.`;
	}
	return getApiErrorMessage(error, fallback);
}
