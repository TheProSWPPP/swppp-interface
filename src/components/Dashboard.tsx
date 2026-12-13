import type {ProjectSaver} from '../projectPersistence';
import { useState, useEffect, useRef } from "react";
import type { Project } from "../data";
import { DOCUMENT_PAGE_SIZE, type DocumentGroup } from "../documentQueue";
import ProjectList from "./ProjectList";
import ProjectDetail from "./ProjectDetail";
import { AlertCircle, RotateCcw } from "lucide-react";
import { StatCardsSkeleton, ListRowsSkeleton, Skeleton } from "./Skeleton";

interface DashboardProps {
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
  projects,
  isLoading,
  loadError,
  onRetry,
  onUpdateProject,
  onSyncProjectSummary,
  onDeleteProject,
  onBulkDeleteProjects,
}: DashboardProps) {
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilterState] = useState<"all" | DocumentGroup>("all");
  const [shown, setShown] = useState(DOCUMENT_PAGE_SIZE);
  const queueScrollY = useRef<number | null>(null);

  const setStatusFilter = (value: "all" | DocumentGroup) => {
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
        setSelectedProject(full.id === targetId ? full : null);
        setDetailLoading(false);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setSelectedProject(null);
        setDetailError(err instanceof Error ? err.message : "Could not load order details");
        setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selectedProjectId]);

  // Restore selected project from URL hash on initial load
  useEffect(() => {
    const match = window.location.hash.match(/^#project-(.+)$/);
    if (match && match[1] !== selectedProjectId) {
      setSelectedProjectId(match[1]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync hash with browser back button
  useEffect(() => {
    const handlePop = () => {
      const match = window.location.hash.match(/^#project-(.+)$/);
      setSelectedProjectId(match ? match[1] : null);
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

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
    setSelectedProject(null);
    setSelectedProjectId(project.id);
    window.location.hash = `project-${project.id}`;
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const closeProject = () => {
    setSelectedProjectId(null);
    setSelectedProject(null);
    setDetailError("");
    history.replaceState(null, "", window.location.pathname + window.location.search);
  };

  if (isLoading && !selectedProjectId && projects.length === 0) {
    return (
      <div className="space-y-8">
        <StatCardsSkeleton count={4} />
        <div className="space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-11 w-full rounded-xl" />
        <ListRowsSkeleton rows={4} />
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
        detailLoading || (selectedProject && selectedProject.id !== selectedProjectId) ? (
          <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-80" />
            <ListRowsSkeleton rows={5} />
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
                  const id = selectedProjectId;
                  setSelectedProjectId(null);
                  setTimeout(() => setSelectedProjectId(id), 0);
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
          shown={shown}
          onShownChange={setShown}
        />
      )}
    </div>
  );
}
