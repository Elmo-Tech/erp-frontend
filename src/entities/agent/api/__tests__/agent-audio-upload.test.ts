import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import api from "@/shared/api/base";
import { agentApi } from "../agent.api";

// Use the real Axios instance and request transforms: mocking api.post would hide
// the inherited JSON header that previously serialized the audio file to {}.
const originalAdapter = api.defaults.adapter;
let requests: InternalAxiosRequestConfig[];

beforeEach(() => {
	requests = [];
	vi.mocked(window.localStorage.getItem).mockReturnValue(null);
	const adapter: AxiosAdapter = async (config) => {
		requests.push(config);
		return { data: { data: { text: "Create a project" } }, status: 200, statusText: "OK", headers: {}, config };
	};
	api.defaults.adapter = adapter;
});

afterEach(() => {
	api.defaults.adapter = originalAdapter;
});

describe("assistant audio upload", () => {
	it("keeps the recorded file as multipart FormData through Axios transforms", async () => {
		const audio = new Blob(["synthetic-audio"], { type: "audio/webm" });
		const controller = new AbortController();

		await expect(agentApi.transcribe(audio, controller.signal)).resolves.toEqual({ text: "Create a project" });

		expect(requests).toHaveLength(1);
		const request = requests[0];
		expect(request.url).toBe("/agent/transcribe");
		expect(request.data).toBeInstanceOf(FormData);
		const file = (request.data as FormData).get("audio") as File;
		expect(file).toBeInstanceOf(File);
		expect(file.name).toBe("recording.webm");
		expect(file.type).toBe("audio/webm");
		expect(file.size).toBe(audio.size);
		expect(String(request.headers.getContentType())).not.toContain("application/json");
		expect(request.withCredentials).toBe(true);
		expect(request.signal).toBe(controller.signal);
	});

	it.each([["audio/wav", "wav"], ["audio/mp4", "mp4"], ["audio/ogg;codecs=opus", "ogg"]])("uses a matching filename for %s recordings", async (mime, extension) => {
		const audio = new Blob(["synthetic-audio"], { type: mime });
		await agentApi.transcribe(audio);
		const file = (requests[0].data as FormData).get("audio") as File;
		expect(file.name).toBe(`recording.${extension}`);
		expect(file.type).toBe(mime);
		expect(file.size).toBe(audio.size);
	});

	it("leaves normal chat requests using JSON", async () => {
		const messages = [{ role: "user" as const, content: "Hello" }];
		await agentApi.chat(messages);

		expect(requests[0].headers.getContentType()).toContain("application/json");
		expect(JSON.parse(requests[0].data)).toEqual({ messages });
	});
});
