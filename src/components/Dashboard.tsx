import type { LeaveOrder } from "../orderNavigation";
import type {ProjectSaver} from '../projectPersistence';
import { useState, useEffect, useRef } from "react";
import type { Project } from "../data";
import { DOCUMENT_PAGE_SIZE, type QueueFilter, type QueueSort } from "../documentQueue";
import { SurveyPrint } from "./SurveyHeader";
import ProjectList from "./ProjectList";
import ProjectDetail from "./ProjectDetail";
import { AlertCircle, RotateCcw } from "lucide-react";
import { ListRowsSkeleton, Skeleton } from "./Skeleton";

interface DashboardProps {
  orderId: string | null;
  leaveOrder: LeaveOrder;
  openOrder: (id: string | null) => void;
  projects: Project[];
  isLoading?: boolean;
  loadError?: boolean;
  onRetry?: () => void;
  onUpdateProject: ProjectSaver;
  onSyncProjectSummary?: (updated: Project) => void;
  onDeleteProject: (projectId: string) => void;
  onBulkDeleteProjects: (projectIds: string[]) => void;
}

export default function Dashboard({
  projects, orderId: selectedProjectId, leaveOrder, openOrder,
  isLoading,
  loadError,
  onRetry,
  onUpdateProject,
  onSyncProjectSummary,
  onDeleteProject,
  onBulkDeleteProjects,
}: DashboardProps) {
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [retry, setRetry] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilterState] = useState<QueueFilter>("all");
  const [sort, setSort] = useState<QueueSort>("newest");
  const [shown, setShown] = useState(DOCUMENT_PAGE_SIZE);
  const queueScrollY = useRef<number | null>(null);

  const setStatusFilter = (value: QueueFilter) => {
    setStatusFilterState(value);
    setShown(DOCUMENT_PAGE_SIZE);
  };

  // Load full authoritative project record whenever an order is selected
  useEffect(() => {
    setSelectedProject(null);
    if (!selectedProjectId) {
      setDetailLoading(false);
      setDetailError("");
      return;
    }
    const controller = new AbortController();
    const targetId = selectedProjectId;
    setDetailLoading(true);
    setDetailError("");
    fetch(`/api/projects/${encodeURIComponent(targetId)}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as Project;
      })
      .then((full) => {
        if (controller.signal.aborted) return;
        if (full.id !== targetId) throw new Error("Order not found");
        setSelectedProject(full);
        setDetailLoading(false);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setSelectedProject(null);
        setDetailError(err instanceof Error ? err.message : "Could not load order details");
        setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selectedProjectId, retry]);

  // Restore queue scroll position after returning from an order
  useEffect(() => {
    if (!selectedProjectId && queueScrollY.current !== null) {
      const y = queueScrollY.current;
      queueScrollY.current = null;
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
  }, [selectedProjectId]);

  const openProject = (project: Project) => {
    queueScrollY.current = window.scrollY;
    openOrder(project.id);
  };

  const closeProject = () => openOrder(null);

  if (isLoading && !selectedProjectId && projects.length === 0) {
    return (
      <div className="space-y-5" role="status" aria-label="Loading project queue">
        <div className="survey-header queue-placeholder"><SurveyPrint/><h1>Project queue</h1></div>
        <div className="queue-sheet">
          <Skeleton className="h-14 w-full" />
          {Array.from({length:8},(_,i)=><div key={i} className="flex items-center justify-between p-4 border-b border-slate-100">
            <div className="space-y-2"><Skeleton className="h-4 w-36"/><Skeleton className="h-3 w-24"/></div>
            <Skeleton className="h-6 w-20"/>
          </div>)}
        </div>
      </div>
    );
  }

  if (loadError && !selectedProjectId) {
    return (
      <div className="flex flex-col items-center justify-center text-center py-20">
        <div className="h-12 w-12 rounded-full bg-red-50 flex items-center justify-center text-red-500 mb-4">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h3 className="text-lg font-bold text-slate-900">
          Couldn't load projects
        </h3>
        <p className="mt-1 max-w-sm text-sm text-slate-500">
          The project queue could not be loaded. Retry to check the connection.
        </p>
        {onRetry && (
          <button
            onClick={onRetry}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-1 transition-colors"
          >
            <RotateCcw className="h-4 w-4" />
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {selectedProjectId ? (
        detailLoading || (!detailError && !selectedProject) || (selectedProject && selectedProject.id !== selectedProjectId) ? (
          <div role="status" aria-label="Loading project" className="order-placeholder">
            <div className="survey-header">
              <SurveyPrint/>
              <Skeleton className="h-4 w-32 bg-white/25" />
              <Skeleton className="h-8 w-3/5 bg-white/30" />
              <Skeleton className="h-4 w-2/5 bg-white/25" />
            </div>
            <div className="order-detail-body">
              <ListRowsSkeleton rows={3} />
              <ListRowsSkeleton rows={2} />
            </div>
          </div>
        ) : detailError || !selectedProject ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-center shadow-sm">
            <AlertCircle className="mb-3 h-7 w-7 text-red-500" />
            <h3 className="text-base font-bold text-slate-900">Couldn't load order details</h3>
            <p className="mt-1 text-sm text-slate-500">{detailError || "Order not found"}</p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={closeProject}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to queue
              </button>
              <button
                type="button"
                onClick={() => {
                  setRetry(n => n + 1);
                }}
                className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
              >
                Retry
              </button>
            </div>
          </div>
        ) : (
          <ProjectDetail
            key={selectedProject.id}
            leaveOrder={leaveOrder}
            project={selectedProject}
            onBack={closeProject}
            onSyncExternalProject={(synced) => {
              if (synced?.id === selectedProjectId) {
                setSelectedProject(synced);
                onSyncProjectSummary?.(synced);
              }
            }}
            onUpdate={async (updated, expected) => {
              try {
                const authoritative = await onUpdateProject(updated, expected);
                if (authoritative) setSelectedProject(current => current?.id === updated.id ? authoritative : current);
                return authoritative;
              } catch (error) {
                const failure = error as Error & { project?: Project };
                const latest = failure.project;
                if (latest?.id === updated.id) setSelectedProject(current => current?.id === updated.id ? latest : current);
                throw error;
              }
            }}
            onDelete={() => {
              onDeleteProject(selectedProject.id);
              closeProject();
            }}
          />
        )
      ) : (
        <ProjectList
          projects={projects}
          onSelectProject={openProject}
          onDeleteProject={onDeleteProject}
          onBulkDeleteProjects={onBulkDeleteProjects}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          sort={sort}
          onSortChange={setSort}
          shown={shown}
          onShownChange={setShown}
        />
      )}
    </div>
  );
}
