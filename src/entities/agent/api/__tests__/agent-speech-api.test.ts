import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import api from "@/shared/api/base";
import { getApiErrorMessage } from "@/shared/lib/api-error";
import { agentApi } from "../agent.api";

const originalAdapter = api.defaults.adapter;
beforeEach(() => { vi.mocked(window.localStorage.getItem).mockReturnValue(null); });
afterEach(() => { api.defaults.adapter = originalAdapter; });

describe("assistant speech API", () => {
	it("requests binary WAV with the normal authenticated JSON request", async () => {
		const audio = new Blob(["test-wave"], { type: "audio/wav" });
		let request: InternalAxiosRequestConfig | undefined;
		api.defaults.adapter = async (config) => {
			request = config;
			return { data: audio, status: 200, statusText: "OK", headers: { "content-type": "audio/wav" }, config };
		};
		const controller = new AbortController();
		await expect(agentApi.speech("أهلًا", controller.signal)).resolves.toBe(audio);
		expect(request?.url).toBe("/agent/speech");
		expect(request?.responseType).toBe("blob");
		expect(JSON.parse(request?.data)).toEqual({ text: "أهلًا" });
		expect(request?.withCredentials).toBe(true);
		expect(request?.signal).toBe(controller.signal);
	});

	it("preserves actionable JSON errors returned by a binary endpoint", async () => {
		const message = "Ask your organization administrator to accept the speech model terms in the Groq console.";
		const body = new Blob([JSON.stringify({ success: false, message })], { type: "application/json" });
		// jsdom Blob lacks text(); browsers implement it natively.
		Object.defineProperty(body, "text", { value: async () => JSON.stringify({ success: false, message }) });
		api.defaults.adapter = async (config) => {
			throw new AxiosError("Request failed with status code 503", "ERR_BAD_RESPONSE", config, undefined,
				{ data: body, status: 503, statusText: "Unavailable", headers: {}, config });
		};
		const error = await agentApi.speech("أهلًا").catch((cause: unknown) => cause);
		expect(getApiErrorMessage(error, "Speech failed")).toBe(message);
	});

	it("keeps the HTTP error when a response is not JSON", async () => {
		const body = new Blob(["Invalid audio response"], { type: "text/plain" });
		Object.defineProperty(body, "text", { value: async () => "Invalid audio response" });
		api.defaults.adapter = async (config) => {
			throw new AxiosError("Request failed with status code 502", "ERR_BAD_RESPONSE", config, undefined,
				{ data: body, status: 502, statusText: "Bad Gateway", headers: {}, config });
		};
		await expect(agentApi.speech("أهلًا")).rejects.toMatchObject({ response: { status: 502, data: body } });
	});
});
