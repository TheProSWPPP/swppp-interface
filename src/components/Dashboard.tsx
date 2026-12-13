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
  onDeleteProject: (projectId: string) => void;
  onBulkDeleteProjects: (projectIds: string[]) => void;
}

export default function Dashboard({
  projects,
  isLoading,
  loadError,
  onRetry,
  onUpdateProject,
  onDeleteProject,
  onBulkDeleteProjects,
}: DashboardProps) {
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilterState] = useState<"all" | DocumentGroup>("all");
  const [shown, setShown] = useState(DOCUMENT_PAGE_SIZE);
  const queueScrollY = useRef<number | null>(null);

  const setStatusFilter = (value: "all" | DocumentGroup) => {
    setStatusFilterState(value);
    setShown(DOCUMENT_PAGE_SIZE);
  };

  // Restore selected project from URL hash on load / projects change
  useEffect(() => {
    const match = window.location.hash.match(/^#project-(.+)$/);
    if (match) {
      const found = projects.find((p) => p.id === match[1]);
      if (found) setSelectedProject(found);
    }
  }, [projects]);

  // Sync hash with browser back button
  useEffect(() => {
    const handlePop = () => {
      const match = window.location.hash.match(/^#project-(.+)$/);
      if (match) {
        const found = projects.find((p) => p.id === match[1]);
        setSelectedProject(found ?? null);
      } else {
        setSelectedProject(null);
      }
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, [projects]);

  // Restore queue scroll position after returning from an order
  useEffect(() => {
    if (!selectedProject && queueScrollY.current !== null) {
      const y = queueScrollY.current;
      queueScrollY.current = null;
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
  }, [selectedProject]);

  const openProject = (project: Project) => {
    queueScrollY.current = window.scrollY;
    setSelectedProject(project);
    window.location.hash = `project-${project.id}`;
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const closeProject = () => {
    setSelectedProject(null);
    history.replaceState(null, "", window.location.pathname + window.location.search);
  };

  if (isLoading && !selectedProject && projects.length === 0) {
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

  if (loadError && !selectedProject) {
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
      {selectedProject ? (
        <ProjectDetail
          key={selectedProject.id}
          project={selectedProject}
          onBack={closeProject}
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
