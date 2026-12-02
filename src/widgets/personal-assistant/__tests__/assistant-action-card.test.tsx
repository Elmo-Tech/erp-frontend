import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantPreparedAction } from "@/entities/agent/model/types";
import { AssistantActionCard } from "../ui/AssistantActionCard";

const preview: AssistantPreparedAction = {
	actionId: "preview-1",
	type: "project.create_tasks",
	status: "prepared",
	summary: "Create implementation task",
	fields: [{ label: "Title", value: "Account page" }, { label: "Description", value: "Detailed task requirements. ".repeat(12) }],
	expiresAt: "2099-01-01T00:00:00Z",
};

const renderCard = (action = preview, expanded = false) => {
	const onExecute = vi.fn();
	const onCancel = vi.fn();
	return { ...render(<AssistantActionCard action={action} busy={false} expanded={expanded} onExecute={onExecute} onCancel={onCancel} />), onExecute, onCancel };
};

afterEach(cleanup);

describe("assistant action card", () => {
	it("keeps compact previews scrollable and preserves explicit actions", () => {
		const { container, onExecute, onCancel } = renderCard();
		expect(screen.getByRole("article", { name: preview.summary })).toBeInTheDocument();
		expect(container.querySelector("dl")).toHaveClass("max-h-60", "overflow-y-auto", "text-xs");
		fireEvent.click(screen.getByRole("button", { name: "تأكيد التنفيذ" }));
		fireEvent.click(screen.getByRole("button", { name: "إلغاء" }));
		expect(onExecute).toHaveBeenCalledWith(preview.actionId);
		expect(onCancel).toHaveBeenCalledWith(preview.actionId);
	});

	it("expands readable fields without an inner scroll and spans long descriptions", () => {
		const { container } = renderCard(preview, true);
		const fields = container.querySelector("dl");
		expect(fields).toHaveClass("grid", "text-sm", "sm:grid-cols-2", "xl:grid-cols-3");
		expect(fields).not.toHaveClass("max-h-60", "overflow-y-auto");
		expect(screen.getByText(preview.fields[1].value.trim()).parentElement).toHaveClass("sm:col-span-2", "xl:col-span-3");
	});

	it.each(["2099-01-01T00:00:00Z", "2020-01-01T00:00:00Z"])("never offers actions on archived pending previews with expiry %s", (expiresAt) => {
		renderCard({ ...preview, readOnly: true, expiresAt });
		expect(screen.getByRole("status")).toHaveTextContent("معاينة مؤرشفة · لم يتم التنفيذ · للقراءة فقط");
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
	});

	it("preserves executed result status and safe links on read-only cards", () => {
		renderCard({ ...preview, readOnly: true, status: "executed", result: { message: "Task created", links: [{ label: "Open task", href: "/dashboard/projects/1?taskId=2" }, { label: "Unsafe link", href: "https://example.com" }] } });
		expect(screen.getByText("تم التنفيذ")).toHaveAttribute("role", "status");
		expect(screen.getByText("Task created")).toHaveAttribute("role", "status");
		expect(screen.getByRole("link", { name: "Open task" })).toHaveAttribute("href", "/dashboard/projects/1?taskId=2");
		expect(screen.queryByRole("link", { name: "Unsafe link" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
	});

	it.each([['cancelled', 'تم إلغاء المعاينة'], ['expired', 'انتهت صلاحية المعاينة']] as const)("preserves %s statuses without actions", (status, label) => {
		renderCard({ ...preview, readOnly: true, status });
		expect(screen.getByRole("status")).toHaveTextContent(label);
		expect(screen.queryByRole("button")).not.toBeInTheDocument();
	});
});
