// src/components/layout/AppShell.tsx
import { useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  BarChart3,
  Beaker,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  FolderKanban,
  KeyRound,
  LogIn,
  LogOut,
  Menu,
  Search,
  Settings,
  Sparkles,
  User,
  X,
} from "lucide-react";
import type {
  DbUserProfile,
  DocumentJobItem,
  ProjectRecord,
  WorkflowJobItem,
  WorkspaceScreenId,
} from "../../lib/workspaceTypes.ts";
import { Breadcrumbs, IconButton, StatusIndicator, toneForStatus, type BreadcrumbSegment } from "../ui/DesignSystem.tsx";

export interface NavItemDef {
  id: WorkspaceScreenId;
  label: string;
  group:
    | "Workspace"
    | "Research Intelligence"
    | "Hypothesis & Experimentation"
    | "Computational Engine"
    | "Research Output"
    | "System";
  requiresAuth: boolean;
  requiresProject: boolean;
}

export const SIDEBAR_GROUPS: ReadonlyArray<{
  group: NavItemDef["group"];
  items: ReadonlyArray<NavItemDef>;
}> = [
  {
    group: "Workspace",
    items: [
      { id: "dashboard", label: "Dashboard", group: "Workspace", requiresAuth: false, requiresProject: false },
      { id: "workspace", label: "Research Projects", group: "Workspace", requiresAuth: true, requiresProject: false },
    ],
  },
  {
    group: "Research Intelligence",
    items: [
      { id: "literature", label: "Literature Explorer", group: "Research Intelligence", requiresAuth: true, requiresProject: true },
      { id: "evidence", label: "Evidence Explorer", group: "Research Intelligence", requiresAuth: true, requiresProject: true },
      { id: "chemistry", label: "Chemical Intelligence", group: "Research Intelligence", requiresAuth: true, requiresProject: true },
    ],
  },
  {
    group: "Hypothesis & Experimentation",
    items: [
      { id: "hypotheses", label: "Hypothesis Lab", group: "Hypothesis & Experimentation", requiresAuth: true, requiresProject: true },
      { id: "designer", label: "Experiment Designer", group: "Hypothesis & Experimentation", requiresAuth: true, requiresProject: true },
      { id: "analysis", label: "Experiment Analysis", group: "Hypothesis & Experimentation", requiresAuth: true, requiresProject: true },
    ],
  },
  {
    group: "Computational Engine",
    items: [
      { id: "modeling", label: "Predictive Modelling", group: "Computational Engine", requiresAuth: true, requiresProject: true },
      { id: "optimization", label: "Optimization Laboratory", group: "Computational Engine", requiresAuth: true, requiresProject: true },
    ],
  },
  {
    group: "Research Output",
    items: [
      { id: "reports", label: "Research Reports", group: "Research Output", requiresAuth: true, requiresProject: true },
    ],
  },
  {
    group: "System",
    items: [
      { id: "settings", label: "Settings", group: "System", requiresAuth: false, requiresProject: false },
    ],
  },
];

export const ALL_NAV_ITEMS: ReadonlyArray<NavItemDef> = SIDEBAR_GROUPS.flatMap((g) => g.items);

export function getScreenLabel(id: WorkspaceScreenId): string {
  if (id === "auth") return "Account & Authentication";
  return ALL_NAV_ITEMS.find((i) => i.id === id)?.label ?? "Dashboard";
}

function SidebarIcon({ id, active }: { id: WorkspaceScreenId; active?: boolean }) {
  const cls = `h-4 w-4 shrink-0 ${active ? "text-[var(--lg-accent-sidebar-indicator)]" : ""}`;
  switch (id) {
    case "dashboard":
      return <Activity className={cls} aria-hidden="true" />;
    case "workspace":
      return <FolderKanban className={cls} aria-hidden="true" />;
    case "literature":
      return <BookOpen className={cls} aria-hidden="true" />;
    case "evidence":
      return <Database className={cls} aria-hidden="true" />;
    case "chemistry":
      return <Beaker className={cls} aria-hidden="true" />;
    case "hypotheses":
      return <Sparkles className={cls} aria-hidden="true" />;
    case "designer":
      return <Compass className={cls} aria-hidden="true" />;
    case "analysis":
      return <FlaskConical className={cls} aria-hidden="true" />;
    case "modeling":
      return <Cpu className={cls} aria-hidden="true" />;
    case "optimization":
      return <BarChart3 className={cls} aria-hidden="true" />;
    case "reports":
      return <FileText className={cls} aria-hidden="true" />;
    case "settings":
      return <Settings className={cls} aria-hidden="true" />;
    case "auth":
      return <KeyRound className={cls} aria-hidden="true" />;
  }
}

export function AppSidebar({
  activeScreen,
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
  onNavigate,
}: {
  activeScreen: WorkspaceScreenId;
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onNavigate: (id: WorkspaceScreenId) => void;
}) {
  const navContent = (isMobile: boolean) => {
    const isCompact = !isMobile && collapsed;
    return (
      <div className="flex h-full flex-col bg-[var(--lg-surface-sidebar)] border-r border-[var(--lg-border-sidebar)] text-[var(--lg-text-sidebar)]">
        {/* Brand Header (Existing Logo & Identity preserved) */}
        <div
          className={`flex items-center border-b border-[var(--lg-border-sidebar)] h-14 shrink-0 ${
            isCompact ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onNavigate("dashboard");
              if (isMobile) onCloseMobile();
            }}
            className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-accent-sidebar-indicator)] rounded-[var(--lg-radius-sm)]"
            title="LABGENIUS Dashboard"
          >
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--lg-radius-sm)] border border-slate-700 bg-[var(--lg-surface-sidebar-elevated)] font-mono text-xs font-semibold text-[var(--lg-text-inverse)]">
              LG
            </span>
            {!isCompact && (
              <div className="min-w-0">
                <div className="text-[15px] font-semibold tracking-[-0.015em] leading-tight text-[var(--lg-text-inverse)] truncate">
                  LABGENIUS
                </div>
                <div className="text-[11px] font-normal leading-tight text-[var(--lg-text-sidebar-muted)] truncate">
                  Research Workstation
                </div>
              </div>
            )}
          </button>

          {isMobile ? (
            <button
              type="button"
              aria-label="Close navigation menu"
              title="Close navigation menu"
              onClick={onCloseMobile}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--lg-radius-sm)] border border-slate-700 bg-[var(--lg-surface-sidebar-elevated)] text-[var(--lg-text-sidebar)] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-accent-sidebar-indicator)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            !isCompact && (
              <button
                type="button"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                onClick={onToggleCollapse}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--lg-radius-sm)] border border-slate-700 bg-[var(--lg-surface-sidebar-elevated)] text-[var(--lg-text-sidebar)] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-accent-sidebar-indicator)]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            )
          )}
        </div>

        {/* Navigation Groups */}
        <nav
          aria-label="Primary Workstation Navigation"
          className="flex-1 overflow-y-auto py-3 px-2.5 space-y-4"
        >
          {SIDEBAR_GROUPS.map((section) => (
            <div key={section.group} className="space-y-1">
              {!isCompact && (
                <div className="px-2.5 pb-1 lg-nav-group-label">
                  {section.group}
                </div>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const isActive = activeScreen === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => {
                        onNavigate(item.id);
                        if (isMobile) onCloseMobile();
                      }}
                      className={`w-full flex items-center rounded-[var(--lg-radius-sm)] text-[13px] leading-[1.35] tracking-[0.005em] transition-colors min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-accent-sidebar-indicator)] ${
                        isCompact ? "justify-center px-2" : "gap-2.5 px-2.5"
                      } ${
                        isActive
                          ? "bg-[var(--lg-surface-sidebar-elevated)] font-semibold text-[var(--lg-text-inverse)] border border-slate-700/80"
                          : "border border-transparent font-medium text-[var(--lg-text-sidebar)] hover:bg-[var(--lg-surface-sidebar-hover)] hover:text-white"
                      }`}
                    >
                      <SidebarIcon id={item.id} active={isActive} />
                      {!isCompact && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Expand Control */}
        {!isMobile && isCompact && (
          <div className="border-t border-[var(--lg-border-sidebar)] p-2 flex justify-center">
            <button
              type="button"
              aria-label="Expand sidebar"
              title="Expand sidebar"
              onClick={onToggleCollapse}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--lg-radius-sm)] border border-slate-700 bg-[var(--lg-surface-sidebar-elevated)] text-[var(--lg-text-sidebar)] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-accent-sidebar-indicator)]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Desktop / Tablet Persistent Sidebar */}
      <aside
        className={`hidden md:block shrink-0 transition-[width] duration-150 ${
          collapsed ? "w-[68px]" : "w-[252px]"
        }`}
      >
        <div className="sticky top-0 h-screen">{navContent(false)}</div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden bg-[var(--lg-surface-backdrop)]"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          onClick={onCloseMobile}
        >
          <div className="w-[264px] max-w-[85vw] h-full" onClick={(e) => e.stopPropagation()}>
            {navContent(true)}
          </div>
        </div>
      )}
    </>
  );
}

export function AppHeader({
  user,
  activeScreen,
  projects,
  selectedProject,
  workflowJobs,
  documentJobs,
  authBusy,
  onSelectProject,
  onNavigate,
  onOpenMobileMenu,
  onSignIn,
  onSignOut,
}: {
  user: DbUserProfile | null;
  activeScreen: WorkspaceScreenId;
  projects: ProjectRecord[];
  selectedProject: ProjectRecord | null;
  workflowJobs: WorkflowJobItem[];
  documentJobs: DocumentJobItem[];
  authBusy: boolean;
  onSelectProject: (id: string) => void;
  onNavigate: (id: WorkspaceScreenId) => void;
  onOpenMobileMenu: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const screenLabel = getScreenLabel(activeScreen);
  const breadcrumbs: BreadcrumbSegment[] = useMemo(() => {
    const segs: BreadcrumbSegment[] = [
      { label: "Workspace", onClick: () => onNavigate("dashboard") },
    ];
    if (user && selectedProject && activeScreen !== "dashboard" && activeScreen !== "settings" && activeScreen !== "auth") {
      segs.push({
        label: selectedProject.title,
        onClick: () => onNavigate("workspace"),
      });
    }
    segs.push({ label: screenLabel });
    return segs;
  }, [user, selectedProject, activeScreen, screenLabel, onNavigate]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { nav: [], projects: [] };
    const nav = ALL_NAV_ITEMS.filter((i) => i.label.toLowerCase().includes(q)).slice(0, 5);
    const matchingProjects = projects
      .filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.researchObjective.toLowerCase().includes(q)
      )
      .slice(0, 4);
    return { nav, projects: matchingProjects };
  }, [searchQuery, projects]);

  const notifications = useMemo(() => {
    const items: Array<{ id: string; title: string; detail: string; status: string; target: WorkspaceScreenId }> = [];
    for (const wf of workflowJobs) {
      for (const gate of wf.pendingApprovals ?? []) {
        items.push({
          id: `wf-${wf.id}-${gate.gate_id}`,
          title: `Workflow Gate: ${gate.node.replace(/_/g, " ")}`,
          detail: gate.prompt,
          status: "awaiting_approval",
          target: "designer",
        });
      }
    }
    for (const dj of documentJobs.slice(0, 3)) {
      if (dj.status === "failed" || dj.status === "running") {
        items.push({
          id: `doc-${dj.id}`,
          title: `Document: ${dj.filename}`,
          detail: dj.errorDetail?.message ?? `Processing ${dj.progressPct}%`,
          status: dj.status,
          target: "literature",
        });
      }
    }
    return items;
  }, [workflowJobs, documentJobs]);

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-[var(--lg-border-subtle)] bg-[var(--lg-surface-header)] px-4 sm:px-6 flex items-center justify-between gap-3">
      {/* Left: Mobile Drawer Trigger + Breadcrumbs */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="md:hidden">
          <IconButton label="Open navigation menu" onClick={onOpenMobileMenu}>
            <Menu className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>

        <div className="min-w-0">
          <Breadcrumbs items={breadcrumbs} />
        </div>
      </div>

      {/* Right: Search, Active Project Switcher, Notifications, Account */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Global Quick Search */}
        <div className="relative hidden lg:block w-56">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lg-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            aria-label="Jump to tool or project"
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Jump to tool or project..."
            className="lg-input w-full !bg-[var(--lg-surface-panel-subtle)] focus:!bg-[var(--lg-surface-card)] pl-8 pr-3 py-1.5"
          />
          {searchFocused && searchQuery.trim().length > 0 && (
            <div className="lg-popover absolute left-0 right-0 top-full mt-1.5 py-1.5 text-[13px] z-40">
              {searchMatches.nav.length === 0 && searchMatches.projects.length === 0 ? (
                <div className="px-3 py-2 text-[var(--lg-text-muted)]">No matching views or projects.</div>
              ) : (
                <>
                  {searchMatches.nav.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={() => {
                        onNavigate(item.id);
                        setSearchQuery("");
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[var(--lg-hover-surface)] flex items-center justify-between gap-2"
                    >
                      <span className="text-[var(--lg-text-primary)] font-medium">{item.label}</span>
                      <span className="lg-meta">View</span>
                    </button>
                  ))}
                  {searchMatches.projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={() => {
                        onSelectProject(p.id);
                        onNavigate("workspace");
                        setSearchQuery("");
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[var(--lg-hover-surface)] flex items-center justify-between gap-2"
                    >
                      <span className="text-[var(--lg-text-primary)] truncate">{p.title}</span>
                      <span className="text-[11px] text-[var(--lg-accent-primary)] font-medium">Project</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {/* Active Project Context Selector */}
        {user && projects.length > 0 && selectedProject && (
          <select
            aria-label="Active research project"
            value={selectedProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="lg-select hidden sm:block px-2.5 py-1.5 max-w-[190px] truncate"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        )}

        {/* Notifications (Pending Workflow Gates & Document Jobs) */}
        {user && (
          <div className="relative">
            <IconButton
              label={`Workspace notifications (${notifications.length})`}
              onClick={() => {
                setNotifOpen((o) => !o);
                setAccountOpen(false);
              }}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
            </IconButton>
            {notifications.length > 0 && (
              <span className="pointer-events-none -ml-2 -mt-5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--lg-accent-primary)] px-1 lg-num text-[10.5px] font-semibold text-white align-top">
                {notifications.length}
              </span>
            )}
            {notifOpen && (
              <div className="lg-popover absolute right-0 top-full mt-1.5 w-80 z-40 overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--lg-border-subtle)] bg-[var(--lg-surface-panel)] px-3.5 py-2.5 text-[13px] font-semibold text-[var(--lg-text-primary)]">
                  <span>Active Project Alerts</span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="text-[var(--lg-text-muted)] hover:text-[var(--lg-text-primary)]"
                    aria-label="Close alerts"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="divide-y divide-[var(--lg-border-subtle)] max-h-72 overflow-y-auto text-[13px]">
                  {notifications.length === 0 ? (
                    <div className="p-4 lg-secondary">
                      No pending approval gates or document errors in the active project.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          onNavigate(n.target);
                          setNotifOpen(false);
                        }}
                        className="w-full p-3 text-left hover:bg-[var(--lg-row-hover)] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--lg-text-primary)] truncate">{n.title}</span>
                          <StatusIndicator label={n.status} tone={toneForStatus(n.status)} />
                        </div>
                        <p className="lg-secondary line-clamp-2">{n.detail}</p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* User Profile & Account Menu */}
        {user ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setAccountOpen((o) => !o);
                setNotifOpen(false);
              }}
              className="inline-flex items-center gap-2 rounded-[var(--lg-radius-sm)] border border-[var(--lg-border-default)] bg-[var(--lg-surface-card)] px-2.5 py-1.5 text-[13px] font-medium text-[var(--lg-text-primary)] hover:bg-[var(--lg-hover-surface)] min-h-[34px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)]"
            >
              <User className="h-3.5 w-3.5 text-[var(--lg-text-muted)] shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline max-w-[130px] truncate">
                {user.fullName || user.email}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--lg-text-muted)]" aria-hidden="true" />
            </button>
            {accountOpen && (
              <div className="lg-popover absolute right-0 top-full mt-1.5 w-60 py-1 text-[13px] z-40">
                <div className="border-b border-[var(--lg-border-subtle)] px-3.5 py-2.5">
                  <div className="font-semibold text-[var(--lg-text-primary)] truncate">{user.fullName || "Researcher"}</div>
                  <div className="lg-secondary truncate">{user.email}</div>
                  <div className="mt-0.5 lg-code-id text-[var(--lg-text-muted)]">Role: {user.role}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate("auth");
                    setAccountOpen(false);
                  }}
                  className="w-full px-3.5 py-2 text-left text-[var(--lg-text-secondary)] hover:bg-[var(--lg-hover-surface)] hover:text-[var(--lg-text-primary)] flex items-center gap-2"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[var(--lg-text-muted)]" aria-hidden="true" />
                  Account &amp; Session
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate("settings");
                    setAccountOpen(false);
                  }}
                  className="w-full px-3.5 py-2 text-left text-[var(--lg-text-secondary)] hover:bg-[var(--lg-hover-surface)] hover:text-[var(--lg-text-primary)] flex items-center gap-2"
                >
                  <Settings className="h-3.5 w-3.5 text-[var(--lg-text-muted)]" aria-hidden="true" />
                  Workspace Settings
                </button>
                <div className="border-t border-[var(--lg-border-subtle)] mt-1 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      onSignOut();
                    }}
                    className="w-full px-3.5 py-2 text-left text-[var(--lg-error-text)] hover:bg-[var(--lg-error-bg)] flex items-center gap-2"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            disabled={authBusy}
            onClick={onSignIn}
            className="inline-flex items-center gap-1.5 rounded-[var(--lg-radius-sm)] bg-[var(--lg-accent-primary)] px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-[var(--lg-accent-primary-hover)] disabled:opacity-60 min-h-[34px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)]"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{authBusy ? "Signing in..." : "Sign in with Google"}</span>
          </button>
        )}
      </div>
    </header>
  );
}

export function AppShell({
  user,
  activeScreen,
  projects,
  selectedProject,
  workflowJobs,
  documentJobs,
  authBusy,
  onSelectProject,
  onNavigate,
  onSignIn,
  onSignOut,
  children,
}: {
  user: DbUserProfile | null;
  activeScreen: WorkspaceScreenId;
  projects: ProjectRecord[];
  selectedProject: ProjectRecord | null;
  workflowJobs: WorkflowJobItem[];
  documentJobs: DocumentJobItem[];
  authBusy: boolean;
  onSelectProject: (id: string) => void;
  onNavigate: (id: WorkspaceScreenId) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen text-[var(--lg-text-primary)] flex">
      <AppSidebar
        activeScreen={activeScreen}
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        onCloseMobile={() => setMobileOpen(false)}
        onNavigate={onNavigate}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <AppHeader
          user={user}
          activeScreen={activeScreen}
          projects={projects}
          selectedProject={selectedProject}
          workflowJobs={workflowJobs}
          documentJobs={documentJobs}
          authBusy={authBusy}
          onSelectProject={onSelectProject}
          onNavigate={onNavigate}
          onOpenMobileMenu={() => setMobileOpen(true)}
          onSignIn={onSignIn}
          onSignOut={onSignOut}
        />

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 py-6">
          {children}
        </main>
      </div>
    </div>
  );
}
