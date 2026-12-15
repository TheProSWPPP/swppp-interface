import { FileText, ExternalLink, RotateCcw } from 'lucide-react';
import type { ProjectDropboxFile } from '../lib/projectDocumentsApi';

export type FolderState = "none" | "loading" | "unsupported" | "disabled" | "missing" | "restricted" | "error" | "ready";

export function FolderMessage({ state, retry, count }: { state: FolderState; retry: () => void; count: number }) {
  if (state === 'none' || (state === 'ready' && count)) return null;
  const message = {
    loading: 'Checking Dropbox folder…',
    unsupported: 'This folder link opens in Dropbox. In-app preview is unavailable for this link.',
    disabled: 'In-app preview is unavailable. Check the original folder.',
    missing: 'Check the project folder with OPS before generating any files again.',
    restricted: 'This folder contains multiple orders. Only the matching Job Order is available here, in read-only mode.',
    error: 'Retry the folder check before generating files.',
    ready: 'No PDFs found in this Dropbox folder.',
  }[state];
  return <div role="status" className="text-sm text-slate-600">
    {message}
    {(state === 'error' || state === 'missing' || state === 'ready') && <button type="button" onClick={retry}
      className="inline-flex min-h-11 items-center gap-1 font-semibold text-brand-700 px-2"><RotateCcw size={14} />Retry</button>}
  </div>;
}

export function DropboxRows({ files, open }: {files: ProjectDropboxFile[]; open: (name:string) => void}) {
  const labels: Record<string,string> = { job_order: 'Job Order', site_notice: 'Site notice', cover_letter: 'Cover letter', swppp: 'SWPPP', noi: 'NOI', not: 'NOT' };
  return <div className="divide-y divide-slate-200">
    {files.map(file => {
      const multiple = files.some(other => other !== file && other.documentKey === file.documentKey);
      const modified = Date.parse(file.serverModified);
      return <div key={file.id || file.name} className="flex items-center justify-between gap-2 py-3">
        <div className="min-w-0">
          <p className="font-semibold text-sm text-slate-900 flex items-center gap-2"><FileText size={16} className="text-brand-600 shrink-0" />{labels[file.documentKey] || "PDF"}</p>
          <p title={file.name} className={`mt-1 text-xs text-slate-600 ${multiple || !labels[file.documentKey] ? 'break-all' : 'truncate'}`}>{file.name}</p>
          {Number.isFinite(modified) && <p className="mt-1 text-xs text-slate-500">Updated {new Date(modified).toLocaleString('en-US', {dateStyle:'medium', ...(multiple ? {timeStyle:'short'} : {})})}</p>}
        </div>
        <button type="button" onClick={() => open(file.name)} title={file.name}
          className={`min-h-11 shrink-0 inline-flex items-center justify-center gap-1 px-3 rounded-lg text-sm font-semibold ${file.editableCandidate ? 'bg-brand-600 hover:bg-brand-700 text-white' : 'border border-slate-300 text-brand-700 hover:bg-slate-50'}`}>
          {file.editableCandidate ? "Preview & Edit" : "Preview"}
        </button>
      </div>;
    })}
  </div>;
}

export function JobShortcut({ jobs, link, open, showFiles }: {
  jobs: ProjectDropboxFile[]; link?: string; open: (name:string) => void; showFiles: () => void;
}) {
  const cls = "mt-2 inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 hover:bg-brand-700 px-4 min-h-11 text-sm font-semibold text-white";
  if (jobs.length) return <button type="button" className={cls} onClick={() => jobs.length === 1 ? open(jobs[0].name) : showFiles()}>
    <FileText size={16} />{jobs.length === 1 ? 'Open Job Order' : 'Choose Job Order (' + jobs.length + ')'}</button>;
  if (link) return <a className={cls} href={link} target="_blank" rel="noopener noreferrer">Open Job Order <ExternalLink size={16} /></a>;
  return null;
}
