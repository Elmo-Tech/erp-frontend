import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardLayout } from "../ui/DashboardLayout";
import AssistantPage from "@/views/assistant/AssistantPage";

const route = vi.hoisted(() => ({ pathname: "/dashboard/assistant" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("../ui/AppSidebar", () => ({ Sidebar: () => null }));
vi.mock("../ui/DashboardNavbar", () => ({ DashboardNavbar: () => null }));
vi.mock("@/features/time-reminder", () => ({ TimeReminderHost: () => null }));
vi.mock("../model/sidebar.store", () => ({ useSidebarStore: () => ({ isCollapsed: false }) }));
vi.mock("../ui/ProtectedDashboardRoute", () => ({ ProtectedDashboardRoute: ({ children, requiredPermission }: { children: ReactNode; requiredPermission?: string }) => <div data-testid="route-guard" data-permission={requiredPermission}>{children}</div> }));

afterEach(cleanup);

describe("assistant page layout", () => {
	it("uses the full available width with compact padding on the assistant route", () => {
		route.pathname = "/dashboard/assistant";
		render(<DashboardLayout><AssistantPage /></DashboardLayout>);
		expect(screen.getByRole("main")).toHaveClass("w-full", "max-w-none", "p-2", "sm:p-3");
		expect(screen.getByRole("main")).not.toHaveClass("max-w-(--content-max)", "px-4", "pt-6", "pb-10");
		const heading = screen.getByRole("heading", { level: 1, name: "MO ASSISTANT" });
		expect(heading).toHaveClass("sr-only");
		expect(heading.closest('[data-testid="route-guard"]')).toHaveAttribute("data-permission", "use_ai_agent");
		expect(screen.queryByText("AI Assistant")).not.toBeInTheDocument();
	});

	it.each(["/dashboard", "/dashboard/projects", "/dashboard/assistant-settings"])("preserves normal dashboard spacing on %s", (pathname) => {
		route.pathname = pathname;
		render(<DashboardLayout>Dashboard content</DashboardLayout>);
		expect(screen.getByRole("main")).toHaveClass("max-w-(--content-max)", "px-4", "pt-6", "pb-10", "sm:px-6", "lg:px-8", "lg:pt-7");
		expect(screen.getByRole("main")).not.toHaveClass("max-w-none", "p-2", "sm:p-3");
	});
});
