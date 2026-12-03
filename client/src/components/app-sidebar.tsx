import { Home, Briefcase, Wallet, User, Shield, Clock, Bell, PlusCircle, ArrowUpCircle, Users, Crown, CalendarDays, Calendar, MessageCircle, MessageSquare, Settings, Vault, UserPlus, FileText, Mail, Gavel, Bug, Bot, Flag, Landmark, Receipt } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useAuth } from "@/lib/auth-context";
import { Badge } from "@/components/ui/badge";
import { ReportDialog } from "@/components/ReportDialog";
import type { Notification, UserPreferences } from "@shared/schema";
import logoLight from "@assets/logo-light.png";
import logoDark from "@assets/logo-dark.png";

function formatRoleLabel(role: string): string {
  const labels: Record<string, string> = {
    head_of_moderation: "Head of Moderation",
    freelancer: "Freelancer",
    customer: "Customer",
    moderator: "Moderator",
    staff: "Staff",
    founder: "Founder",
  };
  return labels[role] || role.replace(/_/g, " ");
}

export function AppSidebar() {
  const [location] = useLocation();
  const { user } = useAuth();
  const [bugReportOpen, setBugReportOpen] = useState(false);

  // Fetch unread notification count for all roles
  const { data: unreadData } = useQuery<{ count: number }>({
    queryKey: ["/api/notifications/unread-count"],
    enabled: !!user,
    staleTime: 0,
    refetchInterval: 5000, // Poll every 5 seconds
  });

  // The unread-count endpoint includes everything; the notification center hides
  // unread spam (messages from unknown users when the spam filter is on), so subtract
  // those here too — otherwise the badge shows a red 1 while the center looks empty.
  const { data: notifList = [] } = useQuery<Notification[]>({
    queryKey: ["/api/notifications"],
    enabled: !!user,
    staleTime: 0,
    refetchInterval: 5000,
  });
  const { data: prefs } = useQuery<UserPreferences>({
    queryKey: ["/api/settings"],
    enabled: !!user,
  });

  // Counts behind the per-section badges. They poll alongside the notification
  // badge so every "you have something new" marker appears together.
  // staleTime has to be 0 here: the app's default is Infinity, and a badge that
  // only re-reads on mount is exactly the "nothing new" bug this replaces.
  const POLL = { staleTime: 0, retry: 1, refetchInterval: 5000 };
  const { data: dmConversations = [] } = useQuery<{ unreadCount?: number }[]>({
    queryKey: ["/api/messages/conversations"],
    enabled: !!user,
    ...POLL,
  });
  const { data: incomingFriendRequests = [] } = useQuery<unknown[]>({
    queryKey: ["/api/friend-requests"],
    enabled: !!user,
    ...POLL,
  });
  const { data: pendingJobInvitations = [] } = useQuery<unknown[]>({
    queryKey: ["/api/invitations/pending"],
    enabled: user?.role === "freelancer",
    ...POLL,
  });
  const { data: customerRecommendations = [] } = useQuery<unknown[]>({
    queryKey: ["/api/recommendations/customer"],
    enabled: user?.role === "customer",
    ...POLL,
  });
  const SPAM_TYPES = ["direct_message_unknown"];
  const spamFilterOn = prefs?.spamFilterEnabled ?? false;
  const unreadSpamCount = spamFilterOn
    ? notifList.filter((n) => !n.read && SPAM_TYPES.includes(n.type)).length
    : 0;
  const unreadCount = Math.max(0, (unreadData?.count ?? 0) - unreadSpamCount);

  // Master "Enable Notifications" OFF = "don't notify me": notifications still
  // arrive in the inbox, but the red badge must not grow. Freeze the displayed
  // count at the level seen when the switch was turned off (it can still drop
  // when the user reads notifications); turning it back on reveals the truth.
  const badgeBaselineRef = useRef<number | null>(null);
  const notificationsOff = prefs?.notificationsEnabled === false;
  if (notificationsOff) {
    if (badgeBaselineRef.current === null || unreadCount < badgeBaselineRef.current) {
      badgeBaselineRef.current = unreadCount;
    }
  } else {
    badgeBaselineRef.current = null;
  }
  const displaySidebarUnreadCount = notificationsOff ? (badgeBaselineRef.current ?? 0) : unreadCount;

  const unreadMessageCount = dmConversations.reduce((sum, conv) => sum + (conv.unreadCount || 0), 0);

  // A section badge has two possible sources: the record the tab will show
  // (a pending friend request, a pending invitation) and the unread
  // notification that announced it. Either one alone can be missing - a
  // recommendation has no record count for a freelancer, a cleared record
  // leaves its notification behind - so take whichever is higher.
  const unreadNotifications = (predicate: (n: Notification) => boolean) =>
    notifList.filter((n) => !n.read && predicate(n)).length;
  const friendsBadge = Math.max(
    Array.isArray(incomingFriendRequests) ? incomingFriendRequests.length : 0,
    unreadNotifications((n) => n.type === "friend_request")
  );
  const jobInvitationsBadge = Math.max(
    Array.isArray(pendingJobInvitations) ? pendingJobInvitations.length : 0,
    // Accepted/declined invitations reuse the same type, so only the incoming
    // "Team invitation" notice counts here.
    unreadNotifications((n) => n.type === "invitation" && n.title === "Team invitation")
  );
  const recommendationsBadge = Math.max(
    Array.isArray(customerRecommendations) ? customerRecommendations.length : 0,
    unreadNotifications((n) => n.type === "job_recommendation")
  );
  // Money arriving (a transfer or a paid money request) is what the wallet has
  // to announce; it clears as soon as the notification is read.
  const walletBadge = unreadNotifications((n) => n.type === "money_received");

  // Keyed by route rather than label so every role's wording ("My Wallet" vs
  // "Mod Wallet") picks up the same badge.
  const sectionBadgeCounts: Record<string, number> = {
    "/messages": unreadMessageCount,
    "/friends": friendsBadge,
    "/job-invitations": jobInvitationsBadge,
    "/incoming-recommendations": recommendationsBadge,
    "/wallet": walletBadge,
  };

  const freelancerItems = [
    { title: "Dashboard", url: "/dashboard", icon: Home },
    { title: "Messages", url: "/messages", icon: MessageSquare },
    { title: "Friends", url: "/friends", icon: UserPlus },
    { title: "Current Job", url: "/current-job", icon: Briefcase },
    { title: "My Applications", url: "/my-applications", icon: FileText },
    { title: "Job Invitations", url: "/job-invitations", icon: Mail },
    { title: "Browse Jobs", url: "/jobs", icon: Briefcase },
    { title: "My Wallet", url: "/wallet", icon: Wallet },
    { title: "My Profile", url: "/profile", icon: User },
    { title: "Notifications", url: "/notifications", icon: Bell },
    { title: "Role Upgrade", url: "/role-upgrade", icon: ArrowUpCircle },
    { title: "Settings", url: "/settings", icon: Settings },
  ];

  const customerItems = [
    { title: "Dashboard", url: "/dashboard", icon: Home },
    { title: "Messages", url: "/messages", icon: MessageSquare },
    { title: "Friends", url: "/friends", icon: UserPlus },
    { title: "Post New Job", url: "/jobs/create", icon: PlusCircle },
    { title: "My Jobs", url: "/my-jobs", icon: Briefcase },
    { title: "Recommendations", url: "/incoming-recommendations", icon: Mail },
    { title: "Browse Jobs", url: "/jobs", icon: Briefcase },
    { title: "My Wallet", url: "/wallet", icon: Wallet },
    { title: "My Profile", url: "/profile", icon: User },
    { title: "Notifications", url: "/notifications", icon: Bell },
    { title: "Role Upgrade", url: "/role-upgrade", icon: ArrowUpCircle },
    { title: "Settings", url: "/settings", icon: Settings },
  ];

  const staffItems = [
    { title: "Dashboard", url: "/dashboard", icon: Home },
    { title: "Messages", url: "/messages", icon: MessageSquare },
    { title: "Friends", url: "/friends", icon: UserPlus },
    { title: "Team Room", url: "/team-room", icon: MessageCircle },
    { title: "Moderation Queue", url: "/moderation", icon: Shield },
    { title: "Calendar", url: "/calendar", icon: Calendar },
    { title: "My Disputes", url: "/my-disputes", icon: Gavel },
    { title: "My Meetings", url: "/meetings", icon: CalendarDays },
    { title: "PTO Requests", url: "/pto", icon: Clock },
    { title: "All Jobs", url: "/jobs", icon: Briefcase },
    { title: "Mod Wallet", url: "/wallet", icon: Wallet },
    { title: "My Profile", url: "/profile", icon: User },
    { title: "Notifications", url: "/notifications", icon: Bell },
    { title: "Settings", url: "/settings", icon: Settings },
  ];

  const headOfModerationItems = [
    { title: "Dashboard", url: "/dashboard", icon: Home },
    { title: "Messages", url: "/messages", icon: MessageSquare },
    { title: "Friends", url: "/friends", icon: UserPlus },
    { title: "Team Room", url: "/team-room", icon: MessageCircle },
    { title: "Team Management", url: "/team-management", icon: Users },
    { title: "Team Vault", url: "/vault", icon: Vault },
    { title: "My Meetings", url: "/meetings", icon: CalendarDays },
    { title: "Calendar", url: "/calendar", icon: Calendar },
    { title: "PTO Requests", url: "/pto", icon: Clock },
    { title: "Moderation Queue", url: "/moderation", icon: Shield },
    { title: "Transaction History", url: "/transaction-history", icon: Receipt },
    { title: "My Disputes", url: "/my-disputes", icon: Gavel },
    { title: "Upgrade Requests", url: "/role-upgrade-review", icon: Users },
    { title: "All Jobs", url: "/jobs", icon: Briefcase },
    { title: "My Wallet", url: "/wallet", icon: Wallet },
    { title: "My Profile", url: "/profile", icon: User },
    { title: "Notifications", url: "/notifications", icon: Bell },
    { title: "Settings", url: "/settings", icon: Settings },
  ];

  const founderItems = [
    { title: "Dashboard", url: "/dashboard", icon: Home },
    { title: "Messages", url: "/messages", icon: MessageSquare },
    { title: "Friends", url: "/friends", icon: UserPlus },
    { title: "Team Room", url: "/team-room", icon: MessageCircle },
    { title: "Admin Panel", url: "/admin", icon: Crown },
    { title: "Transaction History", url: "/transaction-history", icon: Receipt },
    { title: "Team Management", url: "/team-management", icon: Users },
    { title: "Team Vault", url: "/vault", icon: Vault },
    { title: "Company Vault", url: "/company-vault", icon: Landmark },
    { title: "My Meetings", url: "/meetings", icon: CalendarDays },
    { title: "Calendar", url: "/calendar", icon: Calendar },
    { title: "Moderation Queue", url: "/moderation", icon: Shield },
    { title: "My Disputes", url: "/my-disputes", icon: Gavel },
    { title: "Upgrade Requests", url: "/role-upgrade-review", icon: Users },
    { title: "All Jobs", url: "/jobs", icon: Briefcase },
    { title: "My Wallet", url: "/wallet", icon: Wallet },
    { title: "My Profile", url: "/profile", icon: User },
    { title: "Notifications", url: "/notifications", icon: Bell },
    { title: "Settings", url: "/settings", icon: Settings },
  ];

  const getMenuItems = () => {
    if (user?.role === "founder") {
      return founderItems;
    }
    if (user?.role === "head_of_moderation") {
      return headOfModerationItems;
    }
    if (user?.role === "moderator" || user?.role === "staff") {
      return staffItems;
    }
    if (user?.role === "customer") {
      return customerItems;
    }
    return freelancerItems;
  };

  return (
    <Sidebar>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel className="flex items-center gap-2 px-2 py-4">
            <img 
              src={logoLight} 
              alt="Linxova" 
              className="w-6 h-6 dark:hidden"
            />
            <img 
              src={logoDark} 
              alt="Linxova" 
              className="w-6 h-6 hidden dark:block"
            />
            <span className="text-lg font-bold text-primary">Linxova</span>
            {user && (
              <Badge variant="secondary" className="ml-auto text-xs">
                {formatRoleLabel(user.role)}
              </Badge>
            )}
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {getMenuItems().map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild isActive={location === item.url} data-testid={`link-${item.title.toLowerCase().replace(/\s+/g, '-')}`}>
                    <Link href={item.url}>
                      <item.icon className="w-4 h-4" />
                      <span>{item.title}</span>
                      {item.title === "Notifications" && displaySidebarUnreadCount > 0 && (
                        <span
                          className={`ml-auto flex h-[18px] shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold leading-none tabular-nums ${
                            displaySidebarUnreadCount > 99 ? "min-w-[26px] px-1" : "w-[18px]"
                          }`}
                          data-testid="badge-unread-count"
                        >
                          {displaySidebarUnreadCount > 99 ? "99+" : displaySidebarUnreadCount}
                        </span>
                      )}
                      {item.title !== "Notifications" && (sectionBadgeCounts[item.url] ?? 0) > 0 && (
                        <span
                          className={`ml-auto flex h-[18px] shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-[10px] font-bold leading-none tabular-nums ${
                            (sectionBadgeCounts[item.url] ?? 0) > 99 ? "min-w-[26px] px-1" : "w-[18px]"
                          }`}
                          data-testid={`badge-${item.url.slice(1)}-count`}
                        >
                          {(sectionBadgeCounts[item.url] ?? 0) > 99 ? "99+" : sectionBadgeCounts[item.url]}
                        </span>
                      )}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Support</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={location === "/lino"} data-testid="link-ask-lino">
                  <Link href="/lino">
                    <Bot className="w-4 h-4" />
                    <span>Ask Lino</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={() => setBugReportOpen(true)} data-testid="link-report-bug">
                  <Flag className="w-4 h-4" />
                  <span>Submit a Report</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <ReportDialog
        open={bugReportOpen}
        onOpenChange={setBugReportOpen}
        targetId="platform"
        reportType="bug"
        targetName="Linxova Platform"
        allowTypeSelection
      />
    </Sidebar>
  );
}
