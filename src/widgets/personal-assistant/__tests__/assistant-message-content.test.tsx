import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AssistantMessageContent, normalizeAssistantMarkdown } from "../ui/AssistantMessageContent";

describe("AssistantMessageContent", () => {
	it("renders escaped provider formatting as headings, tables, emphasis and lists", () => {
		render(<AssistantMessageContent content={String.raw`\## إمكانيات المساعد

| الفئة | الإجراء |
| --- | --- |
| \*\*إنشاء\*\* | مشروع جديد |

\### ملاحظات
\- تأكيد التنفيذ
\- راجع التفاصيل مع \*\*المساعد\*\*`} />);
		expect(screen.getByRole("heading", { name: "إمكانيات المساعد" })).toBeInTheDocument();
		expect(screen.getByRole("table")).toBeInTheDocument();
		expect(screen.getByText("إنشاء").tagName).toBe("STRONG");
		expect(screen.getByText("المساعد").tagName).toBe("STRONG");
		expect(screen.getAllByRole("listitem")).toHaveLength(2);
		expect(screen.getByRole("region", { name: "Message table" })).toHaveAttribute("tabindex", "0");
	});

	it("preserves inline and fenced code while restoring surrounding emphasis", () => {
		const content = "```text\n\\## literal\n\\*\\*literal\\*\\*\n```\n`\\*\\*code\\*\\*` \\*\\*bold\\*\\*";
		expect(normalizeAssistantMarkdown(content)).toBe(content.replace("\\*\\*bold\\*\\*", "**bold**"));
		render(<AssistantMessageContent content={content} />);
		expect(screen.getByLabelText("Code block")).toHaveAttribute("dir", "ltr");
		expect(screen.getByText("bold").tagName).toBe("STRONG");
	});

	it("does not render raw HTML, unsafe URLs or remote images", () => {
		const { container } = render(<AssistantMessageContent content={'<script>alert(1)</script>\n\n[unsafe](javascript:alert)\n\n![preview](https://example.com/tracker.png)\n\n[safe](https://example.com)'} />);
		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("img")).toBeNull();
		expect(screen.getByText("unsafe")).not.toHaveAttribute("href", "javascript:alert");
		expect(screen.getByRole("link", { name: "safe" })).toHaveAttribute("rel", "noopener noreferrer");
	});
});
