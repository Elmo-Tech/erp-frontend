import { afterEach, describe, expect, it, vi } from "vitest";
import { AxiosError } from "axios";
import { getAssistantErrorMessage } from "../model/assistant-error";

function failure(status: number, retryAfter?: string | number, data = { message: "Too Many Attempts." }) {
	return new AxiosError("Request failed", "ERR_BAD_RESPONSE", undefined, undefined, {
		status, statusText: "Error", headers: retryAfter === undefined ? {} : { "retry-after": retryAfter }, config: {} as never, data,
	});
}
afterEach(() => vi.restoreAllMocks());

describe("assistant rate-limit messages", () => {
	it.each([
		[1, "ثانية"], [2, "ثانيتين"], [5, "5 ثواني"], [45, "45 ثانية"],
		[60, "دقيقة"], [90, "دقيقتين"], [180, "3 دقايق"], [3600, "ساعة"], [86400, "24 ساعة"],
	])("shows the server retry delay %s clearly", (seconds, label) => {
		expect(getAssistantErrorMessage(failure(429, seconds), "Failed")).toBe(`وصلت مؤقتًا لحد الاستخدام المسموح. استنى ${label} وجرب تاني.`);
	});

	it("accepts an HTTP-date retry header without inventing a countdown", () => {
		const now = Date.UTC(2026, 11, 1, 9, 0, 0);
		vi.spyOn(Date, "now").mockReturnValue(now);
		expect(getAssistantErrorMessage(failure(429, new Date(now + 45000).toUTCString()), "Failed")).toContain("استنى 45 ثانية");
	});

	it.each([undefined, "invalid", "-1", "Infinity", 1000000])("does not invent a waiting time for %s", (header) => {
		expect(getAssistantErrorMessage(failure(429, header), "Failed")).toBe("وصلت لحد الاستخدام المسموح حاليًا. استنى شوية وجرب تاني.");
	});

	it("preserves actionable provider errors unrelated to throttling", () => {
		const message = "Accept the voice model terms in the provider console.";
		expect(getAssistantErrorMessage(failure(503, undefined, { message }), "Failed")).toBe(message);
	});

	it("preserves normal errors and caller fallbacks", () => {
		expect(getAssistantErrorMessage(new Error("Microphone unavailable"), "Failed")).toBe("Microphone unavailable");
		expect(getAssistantErrorMessage(null, "Failed")).toBe("Failed");
	});
});
