import { DashboardLayout } from "@/widgets/layout/ui/DashboardLayout";
import { PersonalAssistant } from "@/widgets/personal-assistant";

export default function DashboardRootLayout({ children }: { children: React.ReactNode }) {
	return <DashboardLayout>{children}<PersonalAssistant /></DashboardLayout>;
}
