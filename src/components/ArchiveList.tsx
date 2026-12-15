import { SuiteBanner } from "./SuiteBanner";
import { useState, useEffect } from "react";
import { Calendar, RotateCcw, AlertCircle } from "lucide-react";
import { ListRowsSkeleton } from "./Skeleton";

interface ArchiveListProps {
  onRestore: () => void;
}

export default function ArchiveList({ onRestore }: ArchiveListProps) {
  const [archive, setArchive] = useState<{id:string;projectName?:string;email?:string;deletedAt?:string}[]>([]);
  const [restoring, setRestoring] = useState("");
  const [restoreError, setRestoreError] = useState("");
  const [restored, setRestored] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const fetchArchive = () => {
    setIsLoading(true);
    setLoadError(false);
    fetch("/api/archive")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        setArchive(Array.isArray(data) ? data : []);
        setIsLoading(false);
      })
      .catch((err) => {
        console.error("Failed to fetch archive:", err);
        setLoadError(true);
        setIsLoading(false);
      });
  };

  useEffect(() => {
    fetchArchive();
  }, []);

  const handleRestore = async (id: string, name: string) => {
    if (restoring || !confirm(`Restore “${name}” to the active queue?`)) return;
    setRestoring(id);
    setRestoreError("");
    setRestored("");
    try {
      const result = await fetch(`/api/archive/${encodeURIComponent(id)}/restore`, { method: "POST" });
      if (!result.ok || (await result.json()).id !== id) throw new Error();
      setArchive(prev => prev.filter(p => p.id !== id));
      setRestored(name);
      onRestore();
    } catch {
      setRestoreError(id);
    } finally {
      setRestoring("");
    }
  };

  return (
    <div className="space-y-6">
      <SuiteBanner title="Archived Projects">Projects are permanently deleted 30 days after archiving.</SuiteBanner>

      {restored && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 break-words">{restored} returned to the project queue.</p>}
      {isLoading ? <ListRowsSkeleton rows={3} /> : loadError ? (
        <div className="text-center py-12 bg-white rounded-xl border border-slate-200 border-dashed">
          <div className="mx-auto mb-3 h-10 w-10 rounded-full bg-red-50 flex items-center justify-center text-red-500">
            <AlertCircle className="h-5 w-5" />
          </div>
          <p className="text-slate-700 font-medium">Couldn't load the archive</p>
          <p className="mt-1 text-sm text-slate-500">
            Connection issue — nothing was lost.
          </p>
          <button
            onClick={fetchArchive}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : archive.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-xl border border-slate-200 border-dashed">
          <p className="text-slate-500">No archived projects found.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {archive.map(project => {
            const name = project.projectName || "Untitled project";
            const busy = restoring === project.id;
            const failed = restoreError === project.id;
            return (
              <li key={project.id} className="grid min-w-0 items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-5">
                <div className="flex min-w-0 items-start gap-3">
                  <div aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 font-bold text-brand-700">
                    {name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 text-sm text-slate-600 [overflow-wrap:anywhere]">
                    <p className="font-semibold text-slate-900">{name}</p>
                    {project.email && <p className="my-1">{project.email}</p>}
                    {project.deletedAt && <p className="flex items-center gap-1.5 text-xs">
                      <Calendar className="h-4 w-4 shrink-0" />
                      Archived {new Date(project.deletedAt).toLocaleDateString("en-US",{dateStyle:"medium"})}
                    </p>}
                  </div>
                </div>
                {failed && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-full sm:row-start-2">Couldn’t confirm the restore. Check the queue or try again.</p>}
                <button type="button" disabled={!!restoring} onClick={() => handleRestore(project.id, name)}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:opacity-50">
                  <RotateCcw className="h-4 w-4" />
                  {busy ? "Restoring…" : failed ? "Retry restore" : "Restore"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
