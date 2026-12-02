import { ProtectedDashboardRoute } from "@/widgets/layout/ui/ProtectedDashboardRoute";

export default function AssistantPage() {
	return (
		<ProtectedDashboardRoute requiredPermission="use_ai_agent">
			<h1 className="sr-only">MO ASSISTANT</h1>
		</ProtectedDashboardRoute>
	);
}
